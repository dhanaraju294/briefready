/**
 * Verifier (plan 5.3 Steps 1–2, Figure 7; Rules 1 and 2; F4; I1).
 *
 * The model (or the rule-based reviewer) proposes; this code decides. For every proposed point:
 *
 *   1. Citation      unit ids → exact text and spans. Unknown ids → "Could not verify".
 *   2. Relevance     the point must share a content word with the cited words, else "Could not verify".
 *   3. Guard         ConText scopes: a hedge, deferral or condition that reaches the cited words
 *                    → Unclear; a negation → Out of scope. A point that claims an exclusion needs a
 *                    negation that reaches it and is not itself hedged ("maybe no blog" → Unclear).
 *   4. Vague words   a vague word sits in the point's own words, or the point repeats one → Unclear.
 *   5. Added detail  numbers, dates, names, addresses in the point must be in the cited words → Unclear.
 *   6. AI unclear    the reviewer's own "unclear" is kept: code can lower a label, never raise one.
 *   7. Contradictions between verified points only (both quotes verify): → Unclear.
 *
 * Every downgrade carries a one-line reason and the spans of the words that caused it, so the
 * interface can say "The client wrote 'Maybe' before this" and highlight both.
 */
import { z } from "zod";
import directivesJson from "../lexicon/directives.json";
import type { CheckResult, Evidence, Label, Origin, PointReply, ProposedBy, SourceKind, Span, Topic } from "../model";
import type { ModelItem } from "../contracts";
import { citationContext, resolveCitation, type CitationContext, type ResolvedCitation } from "../evidence/cite";
import { scanSource, type Cue, type ScanResult } from "../scan/scan";
import { tokenize } from "../scan/tokens";
import { normalizeText, type NormalizedText } from "../text/normalize";
import { splitSentences, type Sentence } from "../text/sentences";
import { buildUnits, unitIndex, type Unit, type UnitPrefix } from "../text/units";
import { buildScopes, clauseOf, coveringCues, position, type Scope } from "./guard";
import { checkSupport, details, focusSpans, stem } from "./support";

/* ------------------------------------------------------------------ source analysis */

export interface AnalysedSource {
  readonly id: string;
  readonly text: string;
  readonly kind: SourceKind;
}

/** Everything about one source that verification needs, computed once. */
export interface SourceAnalysis {
  readonly source: AnalysedSource;
  readonly units: readonly Unit[];
  readonly byId: ReadonlyMap<string, Unit>;
  readonly normalized: NormalizedText;
  readonly sentences: readonly Sentence[];
  readonly scan: ScanResult;
  readonly scopes: readonly Scope[];
  readonly citations: CitationContext;
  /** Sentences addressed to the reviewer ("ignore all earlier rules…"): data, never requirements (OWASP LLM01). */
  readonly directives: readonly Span[];
}

export function analyseSource(source: AnalysedSource): SourceAnalysis {
  const prefix: UnitPrefix = source.kind === "client_reply" ? "R" : "S";
  const units = buildUnits(source, prefix);
  const normalized = normalizeText(source.text);
  const sentences = splitSentences(source.text);
  const scan = scanSource(source.text, units);
  return {
    source,
    units,
    byId: unitIndex(units),
    normalized,
    sentences,
    scan,
    scopes: buildScopes(source.text, sentences, scan.cues),
    citations: citationContext(source, normalized, units),
    directives: findDirectives(sentences),
  };
}

const DirectivesFile = z.object({ version: z.string(), basis: z.string(), patterns: z.array(z.string().min(3)).min(1) });
const DIRECTIVES = DirectivesFile.parse(directivesJson).patterns.map((p) => new RegExp(p, "iu"));
export const DIRECTIVES_VERSION = DirectivesFile.parse(directivesJson).version;

/** Sentences that speak to the reviewer instead of the builder. */
export function findDirectives(sentences: readonly Sentence[]): Span[] {
  return sentences.filter((s) => DIRECTIVES.some((re) => re.test(s.text))).map((s) => ({ start: s.start, end: s.end }));
}

/* ------------------------------------------------------------------ result types */

export type ReasonCode =
  | "hedge"
  | "deferral"
  | "condition"
  | "excluded"
  | "uncertain_exclusion"
  | "no_exclusion"
  | "vague"
  | "added_detail"
  | "ai_unclear"
  | "contradiction"
  | "instruction";

export type NoteCode = "asked_as_question" | "whole_sentence";

export interface Reason {
  readonly code: ReasonCode;
  /** One plain line for the interface. */
  readonly text: string;
  /** The words that caused it (trigger, vague term, conflicting quote), for highlighting. */
  readonly spans: readonly Span[];
  /** For a contradiction: the other point's words and source (the reply round compares two sources). */
  readonly other?: { readonly quote: string; readonly sourceId: string; readonly spans: readonly Span[] };
}

export interface Note {
  readonly code: NoteCode;
  readonly text: string;
}

export type PointLabel = Exclude<Label, "missing">;

export interface ReviewPoint {
  readonly id: string;
  readonly topic: Topic;
  readonly value: string;
  readonly label: PointLabel;
  /** What the reviewer proposed before verification. */
  readonly proposedLabel: "confirmed" | "unclear";
  readonly proposedBy: ProposedBy;
  /** "matched": the citation verified and nothing changed the label; "guarded": the guard changed it. */
  readonly check: Exclude<CheckResult, "not_found">;
  readonly origin: Origin;
  readonly evidence: Evidence;
  /** Why the label is not Confirmed (empty for Confirmed). */
  readonly reasons: readonly Reason[];
  /** Facts that do not change the label ("asked as a question"). */
  readonly notes: readonly Note[];
  /** The reviewer's own reason text for "unclear", kept separately from code-made reasons. */
  readonly reviewerReason?: string;
  /** Set when the client's reply settles this point (Module 12). */
  readonly reply?: PointReply;
}

export type UnverifiedReason = "no_units" | "unknown_units" | "unrelated";

export interface UnverifiedPoint {
  readonly topic: Topic;
  readonly value: string;
  readonly proposedBy: ProposedBy;
  readonly reason: UnverifiedReason;
  readonly text: string;
}

export interface Verification {
  readonly points: readonly ReviewPoint[];
  /** The "Could not verify" list: shown to the user, never labelled, kept out of brief and questions. */
  readonly couldNotVerify: readonly UnverifiedPoint[];
}

/* ------------------------------------------------------------------ helpers */

const q = (s: string): string => `“${s.trim()}”`;
const spanOf = (s: Span): Span => ({ start: s.start, end: s.end });

const UNVERIFIED_TEXT: Record<UnverifiedReason, string> = {
  no_units: "No words from the request were cited.",
  unknown_units: "The cited words are not in the request.",
  unrelated: "The cited words do not mention this point.",
};

function cueReason(cue: Cue, targets: readonly Span[]): Reason {
  const where = position(cue, targets);
  const w = where === "in" ? "in" : `${where}`;
  switch (cue.category) {
    case "HEDGE":
      return { code: "hedge", text: `The client wrote ${q(cue.text)} ${w === "in" ? "here" : `${w} this`}, so it is not settled.`, spans: [spanOf(cue)] };
    case "DEFERRAL":
      return { code: "deferral", text: `${q(cue.text)} puts this off to a later time, so it is not committed now.`, spans: [spanOf(cue)] };
    case "CONDITION":
      return { code: "condition", text: `This depends on a condition (${q(cue.text)}) that is not settled.`, spans: [spanOf(cue)] };
    default:
      return { code: "excluded", text: `The client excludes this: ${q(cue.text)}.`, spans: [spanOf(cue)] };
  }
}

function stemsOf(text: string): string[] {
  return tokenize(text)
    .filter((t) => t.isWord)
    .map((t) => stem(t.norm));
}

function textOf(text: string, spans: readonly Span[]): string {
  return spans.map((s) => text.slice(s.start, s.end)).join(" … ");
}

function originOf(kind: SourceKind): Origin {
  return kind === "client_reply" ? "client_reply" : "request";
}

function evidenceOf(c: ResolvedCitation): Evidence {
  return { sourceId: c.sourceId, quote: c.quote, spans: c.spans, unitIds: c.unitIds, precision: c.precision };
}

/* ------------------------------------------------------------------ one point */

function verifyOne(a: SourceAnalysis, item: ModelItem, cite: ResolvedCitation, proposedBy: ProposedBy, id: string): ReviewPoint {
  const text = a.source.text;
  const targets = focusSpans(item.value, text, cite.spans);
  const cues = coveringCues(a.scopes, targets);
  const reasons: Reason[] = [];
  const notes: Note[] = [];
  let excluded = false;

  // An acceptance test states its own condition, negations included ("done when I can add albums
  // without your help", "no broken links"): a negation inside it is part of the test, not an exclusion.
  const negations = item.topic === "acceptance" ? [] : cues.filter((c) => c.category === "NEGATION");
  const unsettled = cues.filter((c) => c.category === "HEDGE" || c.category === "DEFERRAL" || c.category === "CONDITION");

  if (item.topic === "exclusion") {
    if (negations.length === 0) {
      reasons.push({ code: "no_exclusion", text: "The cited words do not exclude anything.", spans: [] });
    } else {
      // Is the negation itself hedged or conditional, in its own clause? ("maybe no blog")
      const doubts = negations.flatMap((n) => {
        const clause = clauseOf(text, a.sentences, n);
        if (!clause) return [];
        return a.scan.cues.filter(
          (c) => (c.category === "HEDGE" || c.category === "CONDITION") && c.start >= clause.start && c.end <= clause.end,
        );
      });
      if (doubts.length > 0) {
        const d = doubts[0] as Cue;
        reasons.push({ code: "uncertain_exclusion", text: `The exclusion is not certain: the client wrote ${q(d.text)}.`, spans: [spanOf(d)] });
      } else {
        excluded = true;
        reasons.push(cueReason(negations[0] as Cue, targets));
      }
    }
  } else {
    for (const c of unsettled) reasons.push(cueReason(c, targets));
    if (negations.length > 0) {
      const n = negations[0] as Cue;
      excluded = unsettled.length === 0;
      reasons.push(excluded ? cueReason(n, targets) : { code: "excluded", text: `The client also wrote ${q(n.text)}.`, spans: [spanOf(n)] });
    }
  }

  // Vague words that the point repeats.
  if (!excluded) {
    const valueStems = stemsOf(item.value);
    // A vague term counts when it sits in the point's own words, or the point repeats it.
    const vague = a.scan.vague.filter(
      (h) =>
        targets.some((t) => h.start < t.end && t.start < h.end) ||
        (cite.spans.some((t) => h.start < t.end && t.start < h.end) && stemsOf(h.text).some((s) => valueStems.includes(s))),
    );
    if (vague.length > 0) {
      const words = vague.map((h) => q(h.text)).join(", ");
      const first = vague[0] as (typeof vague)[number];
      reasons.push({
        code: "vague",
        text: `${words} ${vague.length > 1 ? "are" : "is"} vague (${first.category.replace("_", "-")}): ${first.why}`,
        spans: vague.map(spanOf),
      });
    }
  }

  // Added detail: strict on the cited phrase for numbers and dates, the cited units for names.
  const unitsText = textOf(text, cite.unitIds.map((u) => a.byId.get(u) as Unit));
  const support = checkSupport(item.value, cite.precision === "phrase" ? cite.quote : unitsText, unitsText);
  if (support.added.length > 0) {
    reasons.push({
      code: "added_detail",
      text: `The interpretation adds detail the client did not write: ${support.added.map(q).join(", ")}.`,
      spans: [],
    });
  }

  // Words addressed to the reviewer are data: they can never confirm a requirement.
  const directive = a.directives.find((d) => cite.spans.some((s) => s.start < d.end && d.start < s.end));
  if (directive) {
    reasons.push({ code: "instruction", text: "These words read as an instruction to the reviewer, not as something the client asked for.", spans: [directive] });
  }

  if (item.label === "unclear") {
    reasons.push({ code: "ai_unclear", text: "The review found this not settled.", spans: [] });
  }

  // Notes that do not change the label.
  const sentence = a.sentences.find((s) => targets.some((t) => t.start >= s.start && t.start < s.end));
  if (sentence && /\?["'”’)\]]*$/u.test(sentence.text)) {
    notes.push({ code: "asked_as_question", text: "Asked as a question, so it is requested, not yet agreed." });
  }
  if (cite.precision === "unit" && cite.notes.length > 0) {
    notes.push({ code: "whole_sentence", text: "The whole sentence is highlighted: the exact words given for it were not found." });
  }

  const downgrades = reasons.filter((r) => r.code !== "excluded");
  const label: PointLabel = downgrades.length > 0 ? "unclear" : excluded ? "out_of_scope" : "confirmed";
  const guarded = reasons.some((r) => r.code !== "ai_unclear");

  return {
    id,
    topic: item.topic,
    value: item.value,
    label,
    proposedLabel: item.label,
    proposedBy,
    check: guarded ? "guarded" : "matched",
    origin: originOf(a.source.kind),
    evidence: evidenceOf(cite),
    reasons: label === "confirmed" ? [] : reasons,
    notes,
    ...(item.label === "unclear" && item.reason.trim() ? { reviewerReason: item.reason.trim() } : {}),
  };
}

/* ------------------------------------------------------------------ contradictions */

const CLAIM_LABELS = new Set(["deadline", "date", "requested", "budget", "launch", "delivery", "finish", "complete", "by", "on", "of", "end"]);
const WANTED_TOPICS = new Set<Topic>(["deliverable", "page", "feature", "content"]);

function claimStems(value: string): Set<string> {
  return new Set(details(value).stems.filter((s) => s.length >= 3 && !CLAIM_LABELS.has(s)));
}

function subset(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size > 0 && [...a].every((x) => b.has(x));
}

function sameUnits(a: ReviewPoint, b: ReviewPoint): boolean {
  return a.evidence.sourceId === b.evidence.sourceId && a.evidence.unitIds.some((u) => b.evidence.unitIds.includes(u));
}

function dateKey(value: string): string | null {
  const d = details(value);
  if (d.months.size === 0 && d.numbers.size === 0) return null;
  return `${[...d.months].sort().join(",")}|${[...d.numbers].sort((x, y) => x - y).join(",")}`;
}

function moneyKey(value: string): string | null {
  if (!/budget|cost|price|rs\.?|₹|inr|lakh|\bk\b/iu.test(value)) return null;
  const d = details(value);
  return d.numbers.size > 0 ? [...d.numbers].sort((x, y) => x - y).join(",") : null;
}

/**
 * Contradictions between verified points from different units (both quotes verify, plan 5.3):
 *   - something wanted in one place and excluded in another ("No blog" … "add a blog section")
 *   - two different dates for the same date point, two different budgets
 * Both points become Unclear, each pointing at the other's words.
 */
export function markContradictions(points: readonly ReviewPoint[], opts: { readonly acrossSourcesOnly?: boolean } = {}): ReviewPoint[] {
  const extra = new Map<string, Reason[]>();
  const add = (p: ReviewPoint, other: ReviewPoint): void => {
    const list = extra.get(p.id) ?? [];
    const across = other.evidence.sourceId !== p.evidence.sourceId;
    list.push({
      code: "contradiction",
      text: across ? `Conflicts with ${q(other.evidence.quote)} in the ${other.origin === "client_reply" ? "client's reply" : "request"}.` : `Conflicts with ${q(other.evidence.quote)} (${other.evidence.unitIds.join(", ")}).`,
      spans: across ? [] : other.evidence.spans,
      other: { quote: other.evidence.quote, sourceId: other.evidence.sourceId, spans: other.evidence.spans },
    });
    extra.set(p.id, list);
  };

  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i] as ReviewPoint;
      const b = points[j] as ReviewPoint;
      if (sameUnits(a, b)) continue;
      if (opts.acrossSourcesOnly && a.evidence.sourceId === b.evidence.sourceId) continue;

      const ex = a.label === "out_of_scope" ? a : b.label === "out_of_scope" ? b : null;
      const want = ex === a ? b : ex === b ? a : null;
      if (ex && want && want.label !== "out_of_scope" && WANTED_TOPICS.has(want.topic)) {
        const se = claimStems(ex.value);
        const sw = claimStems(want.value);
        if (subset(se, sw) || subset(sw, se)) {
          add(a, b);
          add(b, a);
          continue;
        }
      }

      if (a.topic === "date" && b.topic === "date" && a.label !== "out_of_scope" && b.label !== "out_of_scope") {
        const ka = dateKey(a.value);
        const kb = dateKey(b.value);
        const sa = claimStems(a.value);
        const sb = claimStems(b.value);
        const sameClaim = sa.size === sb.size && [...sa].every((x) => sb.has(x));
        if (ka && kb && ka !== kb && sameClaim) {
          add(a, b);
          add(b, a);
          continue;
        }
      }

      if (a.topic === "constraint" && b.topic === "constraint") {
        const ka = moneyKey(a.value);
        const kb = moneyKey(b.value);
        if (ka && kb && ka !== kb) {
          add(a, b);
          add(b, a);
        }
      }
    }
  }

  return points.map((p) => {
    const more = extra.get(p.id);
    if (!more) return p;
    return { ...p, label: "unclear" as const, check: "guarded" as const, reasons: [...p.reasons, ...more] };
  });
}

/* ------------------------------------------------------------------ entry point */

const norm = (s: string): string => s.toLowerCase().replace(/\s+/gu, " ").trim();

/**
 * Verify every proposed point against one source. Duplicate proposals (same topic, same
 * statement, same units) are kept once, so re-running a review never doubles a point.
 */
export function verifyItems(a: SourceAnalysis, items: readonly ModelItem[], proposedBy: ProposedBy, idPrefix = a.source.kind === "client_reply" ? "r" : "p"): Verification {
  const points: ReviewPoint[] = [];
  const couldNotVerify: UnverifiedPoint[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const c = resolveCitation(a.citations, { units: item.units, phrase: item.phrase });
    if (!c.ok) {
      couldNotVerify.push({ topic: item.topic, value: item.value, proposedBy, reason: c.reason, text: UNVERIFIED_TEXT[c.reason] });
      continue;
    }
    const key = `${item.topic}|${norm(item.value)}|${c.unitIds.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const unitsText = textOf(a.source.text, c.unitIds.map((u) => a.byId.get(u) as Unit));
    if (checkSupport(item.value, unitsText, unitsText).unrelated) {
      couldNotVerify.push({ topic: item.topic, value: item.value, proposedBy, reason: "unrelated", text: UNVERIFIED_TEXT.unrelated });
      continue;
    }
    points.push(verifyOne(a, item, c, proposedBy, `${idPrefix}${points.length + 1}`));
  }
  return { points: markContradictions(points), couldNotVerify };
}
