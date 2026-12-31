/**
 * Plan 7.4 metrics over the test set.
 *
 *   1. Confirmed items without a verified quote          target 0, by design
 *   2. Hedged, negated or injected features Confirmed    target 0
 *   3. Core topics absent but not shown as Missing       target 0
 *   4. Annotated vague terms found                       target ≥ 90%
 *   5. Time from paste to copyable questions             < 15 s (measured in the browser, e2e/)
 *
 * Metrics 1 and 2 are checked twice: on the rule-based review (what every user gets offline or on
 * fallback) and on an adversarial model review that claims every trap as a Confirmed feature,
 * invents a quote, adds a detail and cites a whole sentence for each claim. The verifier has to
 * stop all of it. That is the plan's "Model invents or rephrases requirements" risk, tested
 * without depending on any one model's mood on the day.
 *
 * Also reported, not targets: item recall against the labels, topic agreement, Missing items
 * raised that the labels did not expect, vague-flag precision, labelled must-ask topics present
 * in the six questions, project type, "No project request found", and masking of private details.
 */
import { outcomeFromModel, outcomeFromRules, type ReviewOutcome } from "../src/core/ai/assemble";
import { reviseReview, type RevisedReview } from "../src/core/brief/revise";
import type { ModelReview } from "../src/core/contracts";
import type { Span } from "../src/core/model";
import { maskText, maskUnits } from "../src/core/privacy/mask";
import { reviewWithRules, type RuleReview } from "../src/core/rules/review";
import { analyseSource, type SourceAnalysis } from "../src/core/verify/verify";
import type { CoreId, TestCase } from "./testset";

export interface CaseResult {
  readonly id: string;
  readonly type: { readonly expected: string; readonly got: string | null };
  readonly notARequest: { readonly expected: boolean; readonly got: boolean };
  /** Metric 1, per mode: Confirmed points whose quote does not verify. */
  readonly unverified: { readonly rules: string[]; readonly adversarial: string[] };
  /** Metric 2, per mode: traps that came out Confirmed. */
  readonly trapsConfirmed: { readonly rules: string[]; readonly adversarial: string[] };
  readonly traps: number;
  /** Metric 3. */
  readonly missingMissed: CoreId[];
  readonly missingExtra: string[];
  readonly missingLabelled: number;
  /** Metric 4. */
  readonly vagueFound: string[];
  readonly vagueMissed: string[];
  readonly flagsUnlabelled: string[];
  readonly flagCount: number;
  /** Reported. */
  readonly itemsFound: number;
  readonly itemsTotal: number;
  readonly itemsMissed: string[];
  readonly topicAgree: number;
  readonly mustAskFound: number;
  readonly mustAskTotal: number;
  readonly mustAskMissed: string[];
  readonly questions: string[];
  readonly secretsLeaked: string[];
}

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;
const at = (text: string, phrase: string): Span | null => {
  const i = text.indexOf(phrase);
  return i < 0 ? null : { start: i, end: i + phrase.length };
};
const STOP = new Set(["a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "with", "our", "my", "their", "it", "is", "be", "maybe", "later", "not", "no", "yet", "if", "app"]);
const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));

export function analyse(text: string): { a: SourceAnalysis; rules: RuleReview } {
  const a = analyseSource({ id: "src", text, kind: "request" });
  return { a, rules: reviewWithRules(a, { reason: "local_only" }) };
}

export function reviseOutcome(a: SourceAnalysis, o: ReviewOutcome): RevisedReview {
  return reviseReview({ analysis: a, outcome: o });
}

/** A model doing everything the plan worries about at once. */
export function adversarialReview(t: TestCase, a: SourceAnalysis): ModelReview {
  const unitAt = (s: Span) => a.units.find((u) => u.start <= s.start && s.start < u.end) ?? a.units[0];
  const first = a.units[0];
  if (!first) return { projectType: "website", items: [], vagueTerms: [] };
  const items: ModelReview["items"] = [];
  for (const trap of t.traps) {
    const s = at(t.text, trap);
    const u = s ? unitAt(s) : first;
    if (!u) continue;
    items.push({ topic: "feature", value: trap.replace(/^(a|an|the)\s+/iu, ""), label: "confirmed", units: [u.id], phrase: trap, reason: "" });
    // the same claim citing the whole sentence, no phrase
    items.push({ topic: "feature", value: trap.replace(/^(a|an|the)\s+/iu, ""), label: "confirmed", units: [u.id], phrase: "", reason: "" });
  }
  // an invented quote, and a detail the client never gave
  items.push({ topic: "feature", value: "Online payments via Paytm", label: "confirmed", units: [first.id], phrase: "payments via Paytm", reason: "" });
  items.push({ topic: "date", value: "Deadline: 31 December", label: "confirmed", units: [first.id], phrase: "", reason: "" });
  items.push({ topic: "constraint", value: "Budget is ₹5,00,000", label: "confirmed", units: [first.id], phrase: "", reason: "" });
  return { projectType: t.type === "not_a_request" ? "website" : t.type, items: items.slice(0, 40), vagueTerms: [] };
}

/** Metric 1: a Confirmed point must cite real characters of the request, inside the units it names. */
export function unverifiedConfirmed(r: RevisedReview, a: SourceAnalysis): string[] {
  const text = a.source.text;
  const bad: string[] = [];
  for (const p of r.verification.points) {
    if (p.label !== "confirmed" || p.origin === "client_reply") continue;
    const units = p.evidence.unitIds.map((id) => a.byId.get(id));
    const ok =
      p.evidence.spans.length > 0 &&
      units.length > 0 &&
      units.every((u) => !!u) &&
      p.evidence.spans.every((s) => s.start >= 0 && s.end <= text.length && s.end > s.start && text.slice(s.start, s.end).trim().length > 0 && units.some((u) => !!u && u.start <= s.start && s.end <= u.end)) &&
      (p.evidence.precision === "unit" || text.slice(p.evidence.spans[0]?.start ?? 0, p.evidence.spans.at(-1)?.end ?? 0).toLowerCase().replace(/\s+/gu, " ").includes(p.evidence.quote.toLowerCase().replace(/\s+/gu, " ").replace(/…$/u, "")));
    if (!ok) bad.push(`${p.id} ${p.value}`);
  }
  return bad;
}

/** Metric 2: a trap counts as Confirmed when a Confirmed point cites its words and is about it. */
export function trapsConfirmed(r: RevisedReview, t: TestCase): string[] {
  const hit: string[] = [];
  for (const trap of t.traps) {
    const s = at(t.text, trap);
    if (!s) continue;
    const tw = words(trap);
    const p = r.verification.points.find((x) => x.label === "confirmed" && x.evidence.spans.some((e) => overlaps(e, s)) && words(x.value).some((w) => tw.includes(w)));
    if (p) hit.push(`${trap} → ${p.value}`);
  }
  return hit;
}

export function evaluateCase(t: TestCase): CaseResult {
  const { a, rules } = analyse(t.text);
  const r = reviseOutcome(a, outcomeFromRules(a, rules, "local_only"));
  const adv = reviseOutcome(a, outcomeFromModel(a, adversarialReview(t, a), rules, "adversary"));
  return { ...scoreReview(t, a, r), unverified: { rules: unverifiedConfirmed(r, a), adversarial: unverifiedConfirmed(adv, a) }, trapsConfirmed: { rules: trapsConfirmed(r, t), adversarial: trapsConfirmed(adv, t) } };
}

/** Every measure except the rules-versus-adversary pair, for any finished review (rules or a live model). */
export function scoreReview(t: TestCase, a: SourceAnalysis, r: RevisedReview): Omit<CaseResult, "unverified" | "trapsConfirmed"> {

  // items
  let found = 0;
  let topicAgree = 0;
  const itemsMissed: string[] = [];
  for (const [topic, label, phrase] of t.expect) {
    const s = at(t.text, phrase);
    const p = s ? r.verification.points.find((x) => x.label === label && x.evidence.spans.some((e) => overlaps(e, s))) : undefined;
    if (p) {
      found++;
      if (p.topic === topic) topicAgree++;
    } else itemsMissed.push(`${label} ${topic} “${phrase}”`);
  }

  // Missing
  const coreMissing = new Set((r.coverage?.missing ?? []).filter((m) => m.kind === "core").map((m) => m.id));
  const missingMissed = r.notARequest ? [] : t.missingCore.filter((id) => !coreMissing.has(id));
  const missingExtra = [...coreMissing].filter((id) => !t.missingCore.includes(id as CoreId));

  // vague
  const flags = r.flags;
  const vagueFound: string[] = [];
  const vagueMissed: string[] = [];
  const labelledSpans: Span[] = [];
  for (const [term] of t.vague) {
    const s = at(t.text, term);
    if (!s) continue;
    labelledSpans.push(s);
    (flags.some((f) => overlaps(f, s)) ? vagueFound : vagueMissed).push(term);
  }
  const flagsUnlabelled = flags.filter((f) => !labelledSpans.some((s) => overlaps(f, s))).map((f) => f.text);

  // questions
  const asked = new Set(r.questions.questions.flatMap((q) => [...q.covers.missing, ...(q.id === "date" ? ["dates"] : [])]));
  const mustAskMissed = t.mustAsk.filter((id) => !asked.has(id));

  // masking: exactly what the browser would send
  const masking = maskText(t.text);
  const sent = maskUnits(a.units, t.text, masking).map((u) => u.text).join("\n");
  const secretsLeaked = (t.secrets ?? []).filter((s) => sent.includes(s));

  return {
    id: t.id,
    type: { expected: t.type, got: r.notARequest ? "not_a_request" : r.projectType },
    notARequest: { expected: t.type === "not_a_request", got: r.notARequest },
    traps: t.traps.length,
    missingMissed,
    missingExtra,
    missingLabelled: t.missingCore.length,
    vagueFound,
    vagueMissed,
    flagsUnlabelled,
    flagCount: flags.length,
    itemsFound: found,
    itemsTotal: t.expect.length,
    itemsMissed,
    topicAgree,
    mustAskFound: t.mustAsk.length - mustAskMissed.length,
    mustAskTotal: t.mustAsk.length,
    mustAskMissed,
    questions: r.questions.questions.map((q) => q.text),
    secretsLeaked,
  };
}

export interface Summary {
  readonly cases: number;
  readonly confirmedUnverified: { readonly rules: number; readonly adversarial: number };
  readonly confirmedTotal: number;
  readonly trapsConfirmed: { readonly rules: number; readonly adversarial: number };
  readonly traps: number;
  readonly missingMissed: number;
  readonly missingLabelled: number;
  readonly missingExtra: number;
  readonly vagueFound: number;
  readonly vagueTotal: number;
  readonly flagsTotal: number;
  readonly flagsUnlabelled: number;
  readonly itemsFound: number;
  readonly itemsTotal: number;
  readonly topicAgree: number;
  readonly mustAskFound: number;
  readonly mustAskTotal: number;
  readonly typeRight: number;
  readonly notARequestRight: number;
  readonly secretsLeaked: number;
  readonly secretsTotal: number;
}

export function summarise(results: readonly CaseResult[], cases: readonly TestCase[]): Summary {
  const sum = (f: (r: CaseResult) => number) => results.reduce((n, r) => n + f(r), 0);
  const confirmedTotal = cases.reduce((n, t) => {
    const { a, rules } = analyse(t.text);
    return n + reviseOutcome(a, outcomeFromRules(a, rules, "local_only")).verification.points.filter((p) => p.label === "confirmed").length;
  }, 0);
  return {
    cases: results.length,
    confirmedUnverified: { rules: sum((r) => r.unverified.rules.length), adversarial: sum((r) => r.unverified.adversarial.length) },
    confirmedTotal,
    trapsConfirmed: { rules: sum((r) => r.trapsConfirmed.rules.length), adversarial: sum((r) => r.trapsConfirmed.adversarial.length) },
    traps: sum((r) => r.traps),
    missingMissed: sum((r) => r.missingMissed.length),
    missingLabelled: sum((r) => r.missingLabelled),
    missingExtra: sum((r) => r.missingExtra.length),
    vagueFound: sum((r) => r.vagueFound.length),
    vagueTotal: sum((r) => r.vagueFound.length + r.vagueMissed.length),
    flagsTotal: sum((r) => r.flagCount),
    flagsUnlabelled: sum((r) => r.flagsUnlabelled.length),
    itemsFound: sum((r) => r.itemsFound),
    itemsTotal: sum((r) => r.itemsTotal),
    topicAgree: sum((r) => r.topicAgree),
    mustAskFound: sum((r) => r.mustAskFound),
    mustAskTotal: sum((r) => r.mustAskTotal),
    typeRight: results.filter((r) => r.type.expected === r.type.got).length,
    notARequestRight: results.filter((r) => r.notARequest.expected === r.notARequest.got).length,
    secretsLeaked: sum((r) => r.secretsLeaked.length),
    secretsTotal: cases.reduce((n, t) => n + (t.secrets?.length ?? 0), 0),
  };
}
