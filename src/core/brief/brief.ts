/**
 * Draft brief and deliverables checklist (plan Rules 5–6, F7, Step 3, Step 4).
 *
 * A fixed template filled from Confirmed points only:
 *   - every field of the template is a core topic, a topic, or a Missing detail or pack item;
 *   - a Confirmed point becomes a line, in the reviewer's wording only when every word of it is
 *     the client's own (extractive check), otherwise the client's quote;
 *   - an Unclear point never fills a field: it shows as "To be confirmed · client wrote “…”";
 *   - every Missing item has a To be confirmed field; a missing part (hosting) is listed;
 *   - Out of scope points are listed under "Not included", with their quote;
 *   - "Could not verify" items never appear.
 * The brief opens "Draft, not yet confirmed by client". No model text, no confidence numbers.
 */
import { z } from "zod";
import type { ProjectType } from "../contracts";
import type { Span, Topic } from "../model";
import { TOPICS } from "../model";
import { RANKS, type Rank } from "../gaps/knowledge";
import type { CoverageEntry, CoverageReport, MissingItem } from "../gaps/coverage";
import RAW from "../lexicon/brief.json";
import { clauseSpan, UNCLEAR_CODES } from "../evidence/clause";
import { clientWordsOnly } from "../verify/support";
import type { ReviewPoint, SourceAnalysis, Verification } from "../verify/verify";

/* ------------------------------------------------------------------ template */

const TYPES = ["website", "ecommerce", "mobile_app", "other", "not_a_request"] as const;
const ByType = z.partialRecord(z.enum(TYPES), z.string().min(1));

const FieldId = z.string().regex(/^[a-z_]+$/u);
const Field = z.union([
  /** A core topic: shows the points coverage counts for it (coverage decides, so brief and Missing agree). */
  z.object({
    id: FieldId,
    label: z.string().min(1),
    labelByType: ByType.optional(),
    core: z.string(),
    /** Pages and features share one core topic: each shows its own topic only. */
    onlyTopics: z.array(z.enum(TOPICS)).optional(),
    list: z.boolean().optional(),
    show: z.enum(["always", "points_or_missing"]).optional(),
  }),
  /** A topic with no core topic (style). */
  z.object({ id: FieldId, label: z.string().min(1), topics: z.array(z.enum(TOPICS)).min(1), show: z.literal("points") }),
  /** Detail and pack items of one rank. */
  z.object({ id: FieldId, items: z.enum(RANKS) }),
  /** Confirmed points no other field shows: nothing the client confirmed can vanish. */
  z.object({ id: FieldId, label: z.string().min(1), rest: z.literal(true) }),
  z.object({ id: FieldId, label: z.string().min(1), excluded: z.literal(true) }),
]);

const Row = z.union([
  z.object({ id: z.string(), from: z.string(), each: z.literal(true), empty: z.string(), emptyByType: ByType.optional() }),
  z.object({ id: z.string(), from: z.string(), label: z.string(), labelByType: ByType.optional() }),
  z.object({ id: z.string(), items: z.enum(RANKS) }),
]);

const BriefTemplateSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string(),
  title: z.string(),
  status: z.string(),
  subtitle: z.string(),
  checklistTitle: z.string(),
  tbc: z.string(),
  clientWrote: z.string(),
  requested: z.string(),
  alsoUnder: z.string().includes("{field}"),
  maxHintChars: z.number().int().min(20),
  templateWords: z.array(z.string()),
  fields: z.array(Field).min(1),
  checklist: z.array(Row).min(1),
});
export type BriefTemplate = z.infer<typeof BriefTemplateSchema>;

export const BRIEF_TEMPLATE: BriefTemplate = BriefTemplateSchema.parse(RAW);
export const BRIEF_STATUS = BRIEF_TEMPLATE.status;
export const TO_BE_CONFIRMED = BRIEF_TEMPLATE.tbc;

/* ------------------------------------------------------------------ output */

/**
 * Where a line's words come from: the client's request (verified), the client's reply (verified,
 * "✓ Confirmed · client reply"), or the user (Rule 6: ✎ Edited by you / ✎ Added by you).
 */
export type Provenance = "client" | "reply" | "edited" | "added";

/** The reply words behind a line (Module 12). Offsets are in the reply. */
export interface ReplyEvidence {
  readonly quote: string;
  readonly spans: readonly Span[];
}

export interface BriefLine {
  /** Stable: `${fieldId}:${pointId}` for client lines, the user's id for added lines. */
  readonly id: string;
  readonly text: string;
  readonly provenance: Provenance;
  /** The points behind the line (several when they say the same thing). */
  readonly pointIds: readonly string[];
  /** The client's words in the request, for highlighting (empty for added lines and for lines only the reply states). */
  readonly spans: readonly Span[];
  readonly quote: string;
  /** Set when the client's reply confirms the line. */
  readonly reply?: ReplyEvidence;
  /** "quote" when the reviewer's wording held words the client did not write (Rule 5). */
  readonly wording: "reviewer" | "quote" | "user";
  /** "requested, not yet agreed" for a date the client asked about. */
  readonly note?: string;
  /** The user's reason, for a relabelled point (F10). */
  readonly reason?: string;
}

export interface BriefHint {
  readonly pointId: string;
  /** “modern”: the client's words, quoted and shortened. */
  readonly quote: string;
  /** Offsets in the request, or in the reply when `inReply` is set. */
  readonly spans: readonly Span[];
  readonly inReply?: boolean;
}

export type FieldKind = "core" | "topic" | "detail" | "pack" | "excluded";
export type FieldState = "filled" | "tbc" | "excluded";

export interface BriefField {
  /** Template id, or `item:<coverage id>` for a detail or pack field. */
  readonly id: string;
  readonly label: string;
  readonly kind: FieldKind;
  readonly state: FieldState;
  readonly lines: readonly BriefLine[];
  /** Unclear points: shown as "client wrote …" next to To be confirmed. */
  readonly hints: readonly BriefHint[];
  /** Parts still to confirm when a field is partly filled (constraints: hosting). */
  readonly missingParts: readonly { readonly id: string; readonly label: string }[];
  /** Pages: shown as one comma list. */
  readonly list: boolean;
  /** The coverage entry behind the field. */
  readonly coverageId?: string;
  readonly rank?: Rank;
}

export interface Brief {
  readonly title: string;
  readonly status: string;
  readonly subtitle: string;
  readonly fields: readonly BriefField[];
  readonly version: string;
}

export interface ChecklistRow {
  readonly id: string;
  readonly label: string;
  readonly state: "confirmed" | "tbc";
  /** Row value: the brief lines it is built from (empty for a To be confirmed row). */
  readonly lines: readonly BriefLine[];
  readonly hints: readonly BriefHint[];
  readonly provenance: Provenance;
  /** The brief field the row comes from. */
  readonly fieldId: string;
  /** Pieces of a confirmed row that are still open ("Text: To be confirmed"). */
  readonly missingParts?: readonly { readonly id: string; readonly label: string }[];
}

export interface Checklist {
  readonly title: string;
  readonly rows: readonly ChecklistRow[];
}

export interface BriefInput {
  readonly analysis: SourceAnalysis;
  readonly verification: Verification;
  readonly coverage: CoverageReport;
  /** Reasons for relabelled points, by point id (F10). */
  readonly relabelReasons?: ReadonlyMap<string, string>;
  /** The client's reply (Module 12): its points cite reply units. */
  readonly reply?: SourceAnalysis;
}

/* ------------------------------------------------------------------ text helpers */

const ws = (s: string): string => s.replace(/\s+/gu, " ").trim();
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "Deadline: by 15 January." → "By 15 January"; "Visual style: modern" → "Modern". */
export function lineText(value: string): string {
  let t = ws(value);
  const prefix = /^([\p{L}'’]+(?:\s[\p{L}'’]+){0,2}):\s+(?=\S)/u.exec(t);
  if (prefix) t = t.slice(prefix[0].length);
  t = t.replace(/[\s.,;:!]+$/u, "");
  return capital(t);
}

function quoteOf(s: string, max: number): string {
  const t = ws(s).replace(/[.,;:!?]+$/u, "");
  if (t.length <= max) return `“${t}”`;
  const cut = t.lastIndexOf(" ", max - 1);
  return `“${t.slice(0, cut > max / 2 ? cut : max - 1)}…”`;
}

export const LIST_SUFFIX = /\s+(?:page|screen|section)s?$/iu;

/** How a field reads on screen and in copied text. */
export function fieldText(field: BriefField, t: BriefTemplate = BRIEF_TEMPLATE): string {
  if (field.state === "excluded") return "Not included";
  if (field.state === "tbc") {
    const hint = field.hints.length > 0 ? ` · ${t.clientWrote} ${field.hints.map((h) => h.quote).join(", ")}` : "";
    return `${t.tbc}${hint}`;
  }
  const items = field.lines.map((l) => (l.note ? `${l.text} (${l.note})` : l.text));
  const body = field.list ? items.map((s) => s.replace(LIST_SUFFIX, "")).join(", ") : items.join("; ");
  const parts = field.missingParts.map((p) => `${p.label}: ${t.tbc}`);
  return [body, ...parts].join("; ");
}

/* ------------------------------------------------------------------ build */

/** Build the draft brief. Pure: the same review always gives the same brief. */
export function buildBrief(input: BriefInput, t: BriefTemplate = BRIEF_TEMPLATE): Brief {
  const { analysis: a, verification: v, coverage } = input;
  const type: ProjectType = coverage.projectType.type;
  const unitText = new Map([...a.units, ...(input.reply?.units ?? [])].map((u) => [u.id, u.text]));
  const analysisOf = (p: ReviewPoint): SourceAnalysis => (input.reply && p.evidence.sourceId === input.reply.source.id ? input.reply : a);
  // A request point the reply replaced or answered with more detail gives way to the reply's point.
  const shown = v.points.filter((p) => p.reply?.effect !== "replaced" && p.reply?.effect !== "clarified");
  const byId = new Map(shown.map((p) => [p.id, p]));
  const entry = new Map(coverage.entries.map((e) => [e.id, e]));
  const missingById = new Map(coverage.missing.map((m) => [m.id, m]));
  const order = new Map(v.points.map((p, i) => [p.id, i]));
  // Request words first, in reading order; then the reply's.
  const startOf = (p: ReviewPoint): number => (analysisOf(p) === a ? 0 : 1e9) + Math.min(...p.evidence.spans.map((s) => s.start));
  const sorted = (ps: readonly ReviewPoint[]): ReviewPoint[] =>
    [...ps].sort((x, y) => startOf(x) - startOf(y) || (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));

  const lineFor = (fieldId: string, p: ReviewPoint): BriefLine => {
    const context = p.evidence.unitIds.map((id) => unitText.get(id) ?? "").join(" ");
    const own = clientWordsOnly(p.value, context, t.templateWords).ok;
    const text = own ? lineText(p.value) : lineText(p.evidence.quote);
    const reason = input.relabelReasons?.get(p.id);
    const asked = p.topic === "date" && p.notes.some((n) => n.code === "asked_as_question");
    const fromReply = analysisOf(p) !== a;
    const reply: ReplyEvidence | undefined = fromReply ? { quote: p.evidence.quote, spans: p.evidence.spans } : p.reply ? { quote: p.reply.quote, spans: p.reply.spans } : undefined;
    const settled = fromReply || p.reply?.effect === "confirmed" || p.reply?.effect === "excluded";
    return {
      id: `${fieldId}:${p.id}`,
      text,
      provenance: reason !== undefined ? "edited" : settled ? "reply" : "client",
      pointIds: [p.id],
      spans: fromReply ? [] : p.evidence.spans,
      quote: p.evidence.quote,
      ...(reply ? { reply } : {}),
      wording: own ? "reviewer" : "quote",
      ...(asked ? { note: t.requested } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  };

  /** Same words, one line: "Contact page" cited twice is listed once. */
  const linesOf = (fieldId: string, ps: readonly ReviewPoint[]): BriefLine[] => {
    const out: BriefLine[] = [];
    for (const p of sorted(ps)) {
      const l = lineFor(fieldId, p);
      const same = out.findIndex((x) => x.text.toLowerCase() === l.text.toLowerCase() && x.note === l.note);
      const prev = out[same];
      if (same < 0 || !prev) out.push(l);
      else
        out[same] = {
          ...prev,
          pointIds: [...prev.pointIds, p.id],
          spans: [...prev.spans, ...l.spans],
          ...(prev.provenance === "client" && l.provenance === "edited" ? { provenance: "edited" as const, ...(l.reason !== undefined ? { reason: l.reason } : {}) } : {}),
        };
    }
    // A line whose words sit inside another line's words adds nothing ("₹30,000" inside
    // "Budget is ₹30,000 and we already have a domain on GoDaddy").
    const within = (x: BriefLine, y: BriefLine): boolean =>
      x !== y && x.provenance === y.provenance && x.note === y.note && x.spans.length > 0 && x.spans.every((s) => y.spans.some((o) => s.start >= o.start && s.end <= o.end));
    return out
      .filter((x) => !out.some((y) => within(x, y) && !(within(y, x) && out.indexOf(y) > out.indexOf(x))))
      .map((y) => {
        const inner = out.filter((x) => within(x, y) && !(within(y, x) && out.indexOf(y) > out.indexOf(x)));
        return inner.length === 0 ? y : { ...y, pointIds: [...y.pointIds, ...inner.flatMap((x) => x.pointIds)] };
      });
  };
  const hintsOf = (ps: readonly ReviewPoint[]): BriefHint[] => {
    const out: BriefHint[] = [];
    for (const p of sorted(ps)) {
      const src = analysisOf(p);
      const span = clauseSpan(p, src.units, UNCLEAR_CODES);
      const quote = quoteOf(src.source.text.slice(span.start, span.end), t.maxHintChars);
      if (!out.some((h) => h.quote === quote)) out.push({ pointId: p.id, quote, spans: [span], ...(src !== a ? { inReply: true } : {}) });
    }
    return out;
  };

  const fields: BriefField[] = [];
  const pointsOf = (ids: readonly string[]): ReviewPoint[] => ids.map((id) => byId.get(id)).filter((p): p is ReviewPoint => !!p && p.label !== "out_of_scope");
  const itemField = (e: CoverageEntry): BriefField | null => {
    if (e.kind === "core" || !["confirmed", "missing", "unclear", "partial"].includes(e.status)) return null;
    const m: MissingItem | undefined = missingById.get(e.id);
    const ps = pointsOf(e.pointIds);
    const lines = e.status === "confirmed" ? linesOf(`item:${e.id}`, ps.filter((p) => p.label === "confirmed")) : [];
    return {
      id: `item:${e.id}`,
      label: m?.field ?? e.label,
      kind: e.kind,
      state: lines.length > 0 ? "filled" : "tbc",
      lines,
      hints: lines.length > 0 ? [] : hintsOf(ps.filter((p) => p.label === "unclear")),
      missingParts: [],
      list: false,
      coverageId: e.id,
      rank: e.rank,
    };
  };

  for (const f of t.fields) {
    if ("items" in f) {
      for (const e of coverage.entries) if (e.rank === f.items) {
        const field = itemField(e);
        if (field) fields.push(field);
      }
      continue;
    }
    if ("excluded" in f) {
      const ps = shown.filter((p) => p.label === "out_of_scope");
      if (ps.length > 0) fields.push({ id: f.id, label: f.label, kind: "excluded", state: "filled", lines: linesOf(f.id, ps), hints: [], missingParts: [], list: false });
      continue;
    }
    if ("rest" in f) {
      const listed = new Set(fields.flatMap((x) => x.lines.flatMap((l) => l.pointIds)));
      const ps = shown.filter((p) => p.label === "confirmed" && !listed.has(p.id));
      if (ps.length > 0) fields.push({ id: f.id, label: f.label, kind: "topic", state: "filled", lines: linesOf(f.id, ps), hints: [], missingParts: [], list: false });
      continue;
    }
    if ("topics" in f) {
      const ps = shown.filter((p) => p.label !== "out_of_scope" && (f.topics as readonly Topic[]).includes(p.topic));
      const lines = linesOf(f.id, ps.filter((p) => p.label === "confirmed"));
      const hints = hintsOf(ps.filter((p) => p.label === "unclear"));
      if (lines.length > 0 || hints.length > 0) fields.push({ id: f.id, label: f.label, kind: "topic", state: lines.length > 0 ? "filled" : "tbc", lines, hints, missingParts: [], list: false });
      continue;
    }

    const e = entry.get(f.core);
    const ps = pointsOf(e?.pointIds ?? []).filter((p) => !f.onlyTopics || (f.onlyTopics as readonly Topic[]).includes(p.topic));
    const lines = linesOf(f.id, ps.filter((p) => p.label === "confirmed"));
    const hints = hintsOf(ps.filter((p) => p.label === "unclear"));
    const show = f.show ?? "always";
    if (show !== "always" && lines.length === 0 && hints.length === 0 && e?.status !== "missing") continue;
    const missingParts = lines.length > 0 && e ? e.parts.filter((p) => p.status === "missing").map((p) => ({ id: p.id, label: p.label })) : [];
    const state: FieldState = lines.length > 0 ? "filled" : e?.status === "excluded" ? "excluded" : "tbc";
    fields.push({
      id: f.id,
      label: f.labelByType?.[type] ?? f.label,
      kind: "core",
      state,
      lines,
      hints,
      missingParts,
      list: f.list === true,
      coverageId: f.core,
      ...(e ? { rank: e.rank } : {}),
    });
  }
  return { title: t.title, status: t.status, subtitle: t.subtitle, fields: markRepeats(fields, t), version: t.version };
}

/**
 * One statement can settle two fields ("My nephew will send the photos" says who supplies the
 * content and who does what). It stays in both, so neither field reads To be confirmed, and the
 * second showing says where else it is.
 */
function markRepeats(fields: readonly BriefField[], t: BriefTemplate): BriefField[] {
  const firstField = new Map<string, string>();
  return fields.map((f) => {
    if (f.kind !== "core") return f;
    const lines = f.lines.map((l) => {
      const earlier = l.pointIds.map((id) => firstField.get(id)).find((x) => x !== undefined && x !== f.label);
      return earlier !== undefined && l.note === undefined ? { ...l, note: t.alsoUnder.replace("{field}", earlier) } : l;
    });
    for (const l of f.lines) for (const id of l.pointIds) if (!firstField.has(id)) firstField.set(id, f.label);
    return { ...f, lines };
  });
}

/** The deliverables checklist, built from the brief so the two always agree. */
export function buildChecklist(brief: Brief, type: ProjectType, t: BriefTemplate = BRIEF_TEMPLATE): Checklist {
  const byId = new Map(brief.fields.map((f) => [f.id, f]));
  const rows: ChecklistRow[] = [];
  const tbcRow = (id: string, label: string, f: BriefField): ChecklistRow => ({ id, label, state: "tbc", lines: [], hints: f.hints, provenance: "client", fieldId: f.id });
  const provenanceOf = (lines: readonly BriefLine[]): Provenance =>
    lines.some((l) => l.provenance === "added") ? "added" : lines.some((l) => l.provenance === "edited") ? "edited" : lines.some((l) => l.provenance === "reply") ? "reply" : "client";

  for (const r of t.checklist) {
    if ("items" in r) {
      for (const f of brief.fields) {
        if ((f.kind !== "detail" && f.kind !== "pack") || f.rank !== r.items) continue;
        rows.push(f.state === "filled" ? { id: f.id, label: f.label, state: "confirmed", lines: f.lines, hints: [], provenance: provenanceOf(f.lines), fieldId: f.id } : tbcRow(f.id, f.label, f));
      }
      continue;
    }
    const f = byId.get(r.from);
    if (!f || f.state === "excluded") continue;
    if ("each" in r) {
      if (f.state === "tbc") rows.push(tbcRow(r.id, r.emptyByType?.[type] ?? r.empty, f));
      else for (const l of f.lines) rows.push({ id: `${r.id}:${l.id}`, label: l.note ? `${l.text} (${l.note})` : l.text, state: "confirmed", lines: [l], hints: [], provenance: l.provenance, fieldId: f.id });
      continue;
    }
    const label = r.labelByType?.[type] ?? r.label;
    if (f.state === "tbc") rows.push(tbcRow(r.id, label, f));
    else rows.push({ id: r.id, label, state: "confirmed", lines: f.lines, hints: [], provenance: provenanceOf(f.lines), fieldId: f.id, ...(f.missingParts.length > 0 ? { missingParts: f.missingParts } : {}) });
  }
  return { title: t.checklistTitle, rows };
}

/** How a checklist row reads: "Website", "Live date: By 15 January (requested, not yet agreed)", "Page list: To be confirmed". */
export function rowText(row: ChecklistRow, t: BriefTemplate = BRIEF_TEMPLATE): string {
  if (row.state === "tbc") return `${row.label}: ${t.tbc}`;
  const single = row.lines.length === 1 && row.label === (row.lines[0]?.note ? `${row.lines[0].text} (${row.lines[0].note})` : row.lines[0]?.text);
  const parts = (row.missingParts ?? []).map((p) => `${p.label}: ${t.tbc}`);
  if ((single || row.lines.length === 0) && parts.length === 0) return row.label;
  return `${row.label}: ${[...row.lines.map((l) => (l.note ? `${l.text} (${l.note})` : l.text)), ...parts].join("; ")}`;
}
