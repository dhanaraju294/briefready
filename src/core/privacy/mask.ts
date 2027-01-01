/**
 * Masking for the AI call (plan section 6: "Emails, phone numbers, token URLs and password-like
 * strings become [PHONE-1]-style placeholders before the call, restored on screen after").
 *
 * Design, as in Presidio's anonymize/deanonymize and LLM Guard's Anonymize + Vault:
 *   - Units are built on the original text. Only the *rendered* unit text sent to the model is
 *     masked, so a citation by unit id needs no translation at all.
 *   - The same value gets the same placeholder everywhere ("98480 22338" and "+91 98480 22338"
 *     are both [PHONE-1]), so the model can still tell one number from two.
 *   - A placeholder that already appears in the client's own text is never issued, so restoring
 *     cannot turn the client's literal "[PHONE-1]" into someone's number.
 *   - Restoring runs on the model's strings before verification: a phrase copied from the masked
 *     text ("call me on [PHONE-1]") becomes the client's real words again and matches exactly.
 *   - The vault lives only in the browser, for one review. It is never sent or stored.
 */
import type { ModelReview } from "../contracts";
import type { Span } from "../model";
import { renderUnits, type Unit } from "../text/units";
import { detectSensitive, SENSITIVE_KINDS, type Finding, type SensitiveKind } from "./detect";

export interface MaskedFinding extends Finding {
  readonly placeholder: string;
}

export interface Masking {
  /** Placeholder → original text (the first spelling seen for that value). */
  readonly vault: ReadonlyMap<string, string>;
  readonly findings: readonly MaskedFinding[];
  /** The whole source with every finding replaced. */
  readonly masked: string;
}

const PLACEHOLDER = new RegExp(`\\[\\s*(${SENSITIVE_KINDS.join("|")})[-_ ]?(\\d{1,4})\\s*\\]`, "gu");

export function maskText(text: string, findings: readonly Finding[] = detectSensitive(text)): Masking {
  const taken = new Set([...text.matchAll(PLACEHOLDER)].map((m) => `[${m[1]}-${Number(m[2])}]`));
  const next = new Map<SensitiveKind, number>();
  const byValue = new Map<string, string>();
  const vault = new Map<string, string>();
  const out: MaskedFinding[] = [];

  for (const f of findings) {
    const key = `${f.kind}\u0000${f.canonical}`;
    let placeholder = byValue.get(key);
    if (!placeholder) {
      let n = next.get(f.kind) ?? 1;
      while (taken.has(`[${f.kind}-${n}]`)) n++;
      placeholder = `[${f.kind}-${n}]`;
      next.set(f.kind, n + 1);
      byValue.set(key, placeholder);
      vault.set(placeholder, f.text);
    }
    out.push({ ...f, placeholder });
  }
  return { vault, findings: out, masked: replaceSpans(text, 0, text.length, out) };
}

/** The text of [start, end) with findings replaced. A finding cut by the window is masked whole on its first side. */
function replaceSpans(text: string, start: number, end: number, findings: readonly MaskedFinding[]): string {
  let out = "";
  let at = start;
  for (const f of findings) {
    if (f.end <= start || f.start >= end) continue;
    if (f.start >= at) out += text.slice(at, f.start);
    if (f.start >= start) out += f.placeholder;
    at = Math.max(at, Math.min(f.end, end));
  }
  return out + text.slice(at, end);
}

/** Units with masked text: what the model is given. Ids, offsets and order are unchanged. */
export function maskUnits(units: readonly Unit[], source: string, m: Masking): Unit[] {
  return units.map((u) => ({ ...u, text: replaceSpans(source, u.start, u.end, m.findings) }));
}

/** The numbered, masked unit list for the prompt ("[S1] Call me on [PHONE-1]."). */
export function renderMaskedUnits(units: readonly Unit[], source: string, m: Masking): string {
  return renderUnits(maskUnits(units, source, m));
}

/** Put the original values back into a string from the model. Unknown placeholders stay as they are. */
export function restore(s: string, vault: ReadonlyMap<string, string>): string {
  if (vault.size === 0) return s;
  return s.replace(PLACEHOLDER, (whole, kind: string, n: string) => vault.get(`[${kind}-${Number(n)}]`) ?? whole);
}

/**
 * The vault as seen from some units: one placeholder can stand for several spellings of the same
 * value ("98480 22338", "+91 98480 22338"), so a phrase is restored with the spelling that sits
 * in the units it cites. Placeholders not in those units fall back to the first spelling.
 */
function localVault(m: Masking, units: readonly Unit[], ids: readonly string[]): ReadonlyMap<string, string> {
  const cited = units.filter((u) => ids.includes(u.id));
  if (cited.length === 0) return m.vault;
  const local = new Map(m.vault);
  const seen = new Set<string>();
  for (const f of m.findings) {
    if (seen.has(f.placeholder) || !cited.some((u) => f.start >= u.start && f.start < u.end)) continue;
    seen.add(f.placeholder);
    local.set(f.placeholder, f.text);
  }
  return local;
}

/** Restore every string in a validated model review. Run after Zod, before the verifier. */
export function restoreReview(review: ModelReview, m: Masking, units: readonly Unit[]): ModelReview {
  return {
    projectType: review.projectType,
    items: review.items.map((i) => {
      const v = localVault(m, units, i.units);
      return { ...i, value: restore(i.value, v), phrase: restore(i.phrase, v), reason: restore(i.reason, v) };
    }),
    vagueTerms: review.vagueTerms.map((t) => ({ ...t, term: restore(t.term, localVault(m, units, [t.unit])) })),
    ...(review.featureGaps
      ? {
          featureGaps: review.featureGaps.map((g) => {
            const v = localVault(m, units, [g.unit]);
            return { ...g, label: restore(g.label, v), why: restore(g.why, v), ask: restore(g.ask, v) };
          }),
        }
      : {}),
  };
}

const NAMES: Record<SensitiveKind, [string, string]> = {
  SECRET: ["password or key", "passwords or keys"],
  LINK: ["private link", "private links"],
  EMAIL: ["email address", "email addresses"],
  PHONE: ["phone number", "phone numbers"],
  CARD: ["card number", "card numbers"],
  AADHAAR: ["Aadhaar number", "Aadhaar numbers"],
  PAN: ["PAN", "PANs"],
  GSTIN: ["GSTIN", "GSTINs"],
  UPI: ["UPI ID", "UPI IDs"],
  ACCOUNT: ["account number", "account numbers"],
};

/** "2 phone numbers and 1 email address hidden from the AI": distinct values, in a fixed order. */
export function maskSummary(m: Masking): string {
  const counts = new Map<SensitiveKind, number>();
  for (const p of m.vault.keys()) {
    const kind = p.slice(1, p.lastIndexOf("-")) as SensitiveKind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = SENSITIVE_KINDS.filter((k) => counts.has(k)).map((k) => {
    const n = counts.get(k) as number;
    return `${n} ${NAMES[k][n === 1 ? 0 : 1]}`;
  });
  if (parts.length === 0) return "Nothing to hide was found";
  const list = parts.length === 1 ? (parts[0] as string) : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list} hidden from the AI`;
}

/** Spans of the original text that were masked (for an on-screen marker beside the original). */
export function maskedSpans(m: Masking): Span[] {
  return m.findings.map((f) => ({ start: f.start, end: f.end }));
}
