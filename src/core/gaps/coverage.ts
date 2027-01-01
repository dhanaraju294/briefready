/**
 * Coverage: what the request leaves out (plan Rules 3 and 4, F6, I2; Figure 7 Step 3).
 *
 * Missing is computed, never generated. This is a pure function over *verified* points only
 * (the "Could not verify" list never fills a topic). It is the checklist method used in
 * requirement reviews, with conditional relevance:
 *
 *   1. Core topics        the fixed list, checked for every request whatever its type.
 *                         Constraints are checked part by part (hosting and domain, budget).
 *   2. Key details        for every Confirmed feature, its key details (Rule 4). A Confirmed
 *                         "online payments" leaves the payment provider Missing. Unclear or
 *                         excluded features get no detail questions: the feature itself is open.
 *   3. Context pack       the decisions that matter for the project type (I2), each dismissible
 *                         as "Not needed", some only relevant in context (no delivery question
 *                         for e-books).
 *
 * A topic is covered by a Confirmed or Unclear point. A topic touched only by an Out-of-scope
 * point is "excluded", not Missing. The project type comes from the user, else from the
 * request's own words (hedged or negated mentions ignored: "maybe an app later" is not an app
 * request), else from the AI's guess, else "other".
 */
import type { ProjectType } from "../contracts";
import type { Span, Topic } from "../model";
import { coverageKnowledge, RANKS, type CompiledDecision, type CompiledKnowledge, type CompiledRule, type PackType, type Rank } from "./knowledge";
import { coveringCues } from "../verify/guard";
import { stem } from "../verify/support";
import type { SourceAnalysis } from "../verify/verify";

/* ------------------------------------------------------------------ inputs */

/** What coverage needs from a point. Review points from the verifier satisfy it. */
export interface CoveragePoint {
  readonly id: string;
  readonly topic: Topic;
  readonly value: string;
  /** Out-of-scope points never cover a topic; they mark it "excluded". */
  readonly label: "confirmed" | "unclear" | "out_of_scope";
  readonly evidence?: { readonly quote: string; readonly precision: "phrase" | "unit" };
  /** An answer to one sent question (Module 12): it covers only what `answers` assigns to it. */
  readonly answerOnly?: boolean;
}

export interface AiFeatureGap {
  readonly id: string;
  readonly label: string;
  readonly why: string;
  readonly ask: string;
  readonly rank: Rank;
  readonly parentPointIds: readonly string[];
}

export interface CoverageInput {
  readonly points: readonly CoveragePoint[];
  /** The analysed request: used to detect the project type and to judge relevance. */
  readonly analysis?: SourceAnalysis;
  /** The AI's guess at the project type (used only when the words give no signal). */
  readonly modelType?: ProjectType;
  /** The user's choice: always wins (plan 8: "user can change it"). */
  readonly userType?: ProjectType;
  /** Ids of details and pack items the user marked "Not needed". Core topics cannot be dismissed. */
  readonly dismissed?: Iterable<string>;
  /**
   * Client-reply answers (Module 12): entry id, or `core.part` for a part, → the answer points that
   * settle it. The question told the client what was asked, so the answer covers exactly that
   * entry, whatever words it uses (“Phone and map” answers “What should the Contact page show?”).
   */
  readonly answers?: ReadonlyMap<string, readonly string[]>;
  /** Grounded feature/domain gaps proposed by the AI (Module 7+), anchored to confirmed units. */
  readonly aiGaps?: readonly AiFeatureGap[];
}

/* ------------------------------------------------------------------ outputs */

export type CoverageStatus =
  | "confirmed" // a Confirmed point covers it
  | "unclear" // only Unclear points cover it
  | "partial" // covered, but some parts are missing (constraints)
  | "missing"
  | "excluded" // the client excluded it
  | "not_needed" // the user dismissed it
  | "not_relevant"; // context makes it irrelevant (delivery for e-books)

export type CoverageKind = "core" | "detail" | "pack";

export interface PartStatus {
  readonly id: string;
  readonly label: string;
  readonly status: CoverageStatus;
  readonly pointIds: readonly string[];
}

export interface CoverageEntry {
  readonly id: string;
  readonly kind: CoverageKind;
  readonly label: string;
  readonly rank: Rank;
  readonly status: CoverageStatus;
  /** Points that cover (or exclude) it. */
  readonly pointIds: readonly string[];
  /** For details: the Confirmed feature points that raised it. */
  readonly parentPointIds: readonly string[];
  readonly parts: readonly PartStatus[];
  /** Pack that raised it, when it came from a context pack. */
  readonly pack?: PackType;
}

export interface MissingPart {
  readonly id: string;
  readonly label: string;
  readonly why: string;
  readonly ask: string;
}

/** A ○ Missing item: never proposed by the model; created here, with a To be confirmed field. */
export interface MissingItem {
  readonly id: string;
  readonly kind: CoverageKind;
  readonly label: string;
  /** One line: why this matters ("Not mentioned. Decides scope and price."). */
  readonly why: string;
  /** A client-ready question seed for Module 8. */
  readonly ask: string;
  /** Grey ranking note shown to the user, never copied to the client. */
  readonly note?: string;
  readonly rank: Rank;
  readonly parentPointIds: readonly string[];
  /** The uncovered parts (constraints). */
  readonly parts: readonly MissingPart[];
  /** Details and pack items can be dismissed as "Not needed"; core topics cannot. */
  readonly dismissible: boolean;
  /** Brief field that shows "To be confirmed" (Module 9). */
  readonly field: string;
  readonly pack?: PackType;
}

export type TypeSource = "user" | "rules" | "model" | "default";

export interface TypeSignal extends Span {
  readonly type: PackType;
  readonly text: string;
}

export interface ProjectTypeResult {
  readonly type: ProjectType;
  readonly source: TypeSource;
  /** The words that decided it (rules). */
  readonly evidence: readonly TypeSignal[];
  /** Mentions that were ignored because a hedge, deferral, condition or negation covers them. */
  readonly ignored: readonly TypeSignal[];
}

export interface CoverageReport {
  readonly projectType: ProjectTypeResult;
  readonly entries: readonly CoverageEntry[];
  readonly missing: readonly MissingItem[];
  /** Knowledge-base version used (strategy 5.6: record it with every analysis). */
  readonly version: string;
}

/* ------------------------------------------------------------------ project type */

/** Priority when several types have signals: the artefact (an app) beats the business (a shop), which beats a plain site. */
const TYPE_PRIORITY: readonly PackType[] = ["mobile_app", "ecommerce", "website"];

export function detectProjectType(
  analysis: SourceAnalysis | undefined,
  options: { readonly modelType?: ProjectType; readonly userType?: ProjectType } = {},
  kb: CompiledKnowledge = coverageKnowledge(),
): ProjectTypeResult {
  const evidence: TypeSignal[] = [];
  const ignored: TypeSignal[] = [];
  if (analysis) {
    const text = analysis.source.text;
    for (const m of kb.typeSignals.match(text)) {
      const signal: TypeSignal = { start: m.start, end: m.end, type: m.payload, text: text.slice(m.start, m.end) };
      const guarded = coveringCues(analysis.scopes, [signal]).length > 0;
      (guarded ? ignored : evidence).push(signal);
    }
  }
  if (options.userType) return { type: options.userType, source: "user", evidence, ignored };
  const found = TYPE_PRIORITY.find((t) => evidence.some((e) => e.type === t));
  if (found) return { type: found, source: "rules", evidence: evidence.filter((e) => e.type === found), ignored };
  if (options.modelType) return { type: options.modelType, source: "model", evidence: [], ignored };
  return { type: "other", source: "default", evidence: [], ignored };
}

/* ------------------------------------------------------------------ matching */

/** Text of a point that may be matched: its statement, plus its exact phrase when it has one. */
function pointText(p: CoveragePoint): string {
  return p.evidence?.precision === "phrase" ? `${p.value}\n${p.evidence.quote}` : p.value;
}

function ruleMatches(rule: CompiledRule, p: CoveragePoint, text: string): boolean {
  if (rule.topics && !rule.topics.has(p.topic)) return false;
  if (rule.terms && !rule.terms.test(text)) return false;
  if (rule.with && !rule.with.test(text)) return false;
  return true;
}

interface Judged {
  readonly status: CoverageStatus;
  readonly pointIds: string[];
}

/** Status from the points that satisfy any of the rules, plus the reply answers given for it. */
function judge(rules: readonly CompiledRule[], points: readonly CoveragePoint[], texts: ReadonlyMap<string, string>, answered: readonly string[] = []): Judged {
  const hits = points.filter((p) => answered.includes(p.id) || (!p.answerOnly && rules.some((r) => ruleMatches(r, p, texts.get(p.id) ?? p.value))));
  const open = hits.filter((p) => p.label !== "out_of_scope");
  if (open.some((p) => p.label === "confirmed")) return { status: "confirmed", pointIds: open.map((p) => p.id) };
  if (open.length > 0) return { status: "unclear", pointIds: open.map((p) => p.id) };
  if (hits.length > 0) return { status: "excluded", pointIds: hits.map((p) => p.id) };
  return { status: "missing", pointIds: [] };
}

const COVERED = new Set<CoverageStatus>(["confirmed", "unclear"]);
const FEATURE_TOPICS = new Set<Topic>(["page", "feature", "deliverable", "content"]);
const WEB_APP_RE = /\b(?:web\s+app(?:lication)?|portal|dashboard|inventory|saas|crm|erp|internal\s+(?:tool|system|app|portal|dashboard|software))\b/iu;
const GAP_STOP = new Set(["and", "the", "for", "with", "how", "who", "what", "when", "which", "your", "their", "into", "from", "details", "detail", "setup", "system", "support", "rules", "range", "overall", "general"]);

function gapStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/u)) {
    if (w.length < 3 || GAP_STOP.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

function overlapsExistingGap(gap: AiFeatureGap, entries: readonly CoverageEntry[]): boolean {
  const gs = gapStems(gap.label);
  if (gs.size === 0) return false;
  if (gap.rank === "constraints" && [...gs].every((s) => ["budget", "host", "domain", "server", "cost", "price"].includes(s))) return true;
  if (gap.rank === "style" && [...gs].every((s) => ["logo", "brand", "colour", "color", "theme"].includes(s))) return true;
  if (gap.rank === "done" && [...gs].every((s) => ["approv", "finish", "sign", "done", "accept"].includes(s))) return true;
  for (const e of entries) {
    if (e.kind === "core") continue;
    const es = gapStems(e.label);
    if (es.size === 0) continue;
    const shared = [...gs].filter((s) => es.has(s)).length;
    if (shared >= 2 || (shared >= 1 && shared === Math.min(gs.size, es.size))) return true;
  }
  return false;
}

function fill(template: string, noun: string): string {
  return template.replaceAll("{thing}", noun);
}

/* ------------------------------------------------------------------ entry point */

export function computeCoverage(input: CoverageInput, kb: CompiledKnowledge = coverageKnowledge()): CoverageReport {
  const projectType = detectProjectType(input.analysis, input, kb);
  const dismissed = new Set(input.dismissed ?? []);
  const answers = input.answers ?? new Map<string, readonly string[]>();
  const points = input.points;
  const texts = new Map(points.map((p) => [p.id, pointText(p)]));
  const relevanceText = [input.analysis?.source.text ?? "", ...points.filter((p) => !p.answerOnly).map((p) => p.value)].join("\n");
  const isWebApp = projectType.type === "website" && WEB_APP_RE.test(relevanceText);
  const noun = isWebApp ? "web app" : kb.nouns[projectType.type];

  const entries: CoverageEntry[] = [];
  const missing: MissingItem[] = [];

  /* 1. core topics */
  for (const c of kb.core) {
    const base = judge(c.rules, points, texts, answers.get(c.id));
    const parts: PartStatus[] = c.parts.map((part) => {
      const j = judge([{ topics: part.topics, terms: part.terms }], points, texts, answers.get(`${c.id}.${part.id}`));
      return { id: part.id, label: part.label, status: j.status, pointIds: j.pointIds };
    });
    const anyPartCovered = parts.some((p) => COVERED.has(p.status));
    const uncovered =
      c.partsCount === "detail" ? [] : c.parts.filter((_, i) => !COVERED.has((parts[i] as PartStatus).status) && (parts[i] as PartStatus).status !== "excluded");
    let status: CoverageStatus = base.status;
    if (!COVERED.has(status) && anyPartCovered && c.partsCount === "missing") status = parts.some((p) => p.status === "confirmed") ? "confirmed" : "unclear";
    if (COVERED.has(status) && uncovered.length > 0) status = "partial";
    const pointIds = [...new Set([...base.pointIds, ...parts.flatMap((p) => p.pointIds)])];
    entries.push({ id: c.id, kind: "core", label: c.label, rank: c.rank, status, pointIds, parentPointIds: [], parts });

    if (status === "missing" || status === "partial") {
      const missingParts: MissingPart[] = uncovered.map((p) => {
        let ask = fill(p.askByType[projectType.type] ?? p.ask, noun);
        if (isWebApp && c.id === "constraints" && p.id === "hosting") {
          ask = "Do you already have hosting or a cloud server, or should we arrange it?";
        }
        return { id: p.id, label: p.label, why: p.why, ask };
      });
      const onePart = status === "partial" && missingParts.length === 1 ? missingParts[0] : undefined;
      let coreAsk = onePart ? onePart.ask : fill(c.askByType[projectType.type] ?? c.ask, noun);
      if (isWebApp && !onePart) {
        if (c.id === "content") coreAsk = "Who will provide any existing data, text or assets, and when can we have them?";
        else if (c.id === "constraints") coreAsk = "Do you have a budget range in mind, and do you already have hosting or a cloud server?";
      }
      missing.push({
        id: c.id,
        kind: "core",
        label: status === "partial" ? `${c.label}: ${missingParts.map((p) => p.label.toLowerCase()).join(", ")}` : c.label,
        why: onePart ? onePart.why : status === "partial" ? missingParts.map((p) => p.why).join(" ") : c.why,
        ask: coreAsk,
        rank: c.rank,
        parentPointIds: [],
        parts: missingParts,
        dismissible: false,
        field: c.field,
      });
    }
  }

  /* 2 and 3. key details of Confirmed features, then the context pack */
  const raised = new Map<string, { decision: CompiledDecision; kind: CoverageKind; parents: Set<string>; pack?: PackType }>();
  for (const p of points) {
    // An answer settles what it was asked about; it does not open new decisions.
    if (p.label !== "confirmed" || !FEATURE_TOPICS.has(p.topic) || p.answerOnly) continue;
    const text = texts.get(p.id) ?? p.value;
    for (const f of kb.features) {
      if (!f.terms.test(text)) continue;
      for (const d of f.details) {
        const r = raised.get(d.id) ?? { decision: d, kind: "detail" as const, parents: new Set<string>() };
        r.parents.add(p.id);
        raised.set(d.id, r);
      }
    }
  }
  const packType = projectType.type === "website" || projectType.type === "ecommerce" || projectType.type === "mobile_app" ? projectType.type : undefined;
  if (packType) {
    for (const d of kb.packs[packType].items) {
      const r = raised.get(d.id);
      if (r) r.pack ??= packType;
      else raised.set(d.id, { decision: d, kind: "pack", parents: new Set(), pack: packType });
    }
  }

  for (const { decision: d, kind, parents, pack } of raised.values()) {
    let status: CoverageStatus;
    let pointIds: string[] = [];
    if (dismissed.has(d.id)) status = "not_needed";
    else if (d.notRelevantIf?.test(relevanceText)) status = "not_relevant";
    else ({ status, pointIds } = judge(d.rules, points, texts, answers.get(d.id)));
    const parentPointIds = [...parents];
    entries.push({ id: d.id, kind, label: d.label, rank: d.rank, status, pointIds, parentPointIds, parts: [], ...(pack ? { pack } : {}) });
    if (status === "missing") {
      missing.push({
        id: d.id,
        kind,
        label: d.label,
        why: d.why,
        ask: fill(d.ask, noun),
        ...(d.note ? { note: d.note } : {}),
        rank: d.rank,
        parentPointIds,
        parts: [],
        dismissible: true,
        field: d.label,
        ...(pack ? { pack } : {}),
      });
    }
  }

  /* 4. AI-reasoned feature/domain gaps, grounded in confirmed units and deduplicated */
  for (const gap of input.aiGaps ?? []) {
    if (overlapsExistingGap(gap, entries)) continue;
    let status: CoverageStatus;
    let pointIds: string[] = [];
    if (dismissed.has(gap.id)) status = "not_needed";
    else ({ status, pointIds } = judge([], points, texts, answers.get(gap.id)));
    entries.push({ id: gap.id, kind: "detail", label: gap.label, rank: gap.rank, status, pointIds, parentPointIds: gap.parentPointIds, parts: [] });
    if (status === "missing") {
      missing.push({
        id: gap.id,
        kind: "detail",
        label: gap.label,
        why: gap.why,
        ask: gap.ask,
        rank: gap.rank,
        parentPointIds: gap.parentPointIds,
        parts: [],
        dismissible: true,
        field: gap.label,
      });
    }
  }

  const kindOrder: Record<CoverageKind, number> = { core: 0, detail: 1, pack: 2 };
  const order = new Map(missing.map((m, i) => [m.id, i]));
  missing.sort(
    (a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank) || kindOrder[a.kind] - kindOrder[b.kind] || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );

  return { projectType, entries, missing, version: kb.version };
}
