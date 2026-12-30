/**
 * One review outcome for both paths (AI and rules), so the interface, brief and questions are
 * built the same way whichever path produced it.
 *
 * AI path (plan 5.3, F3–F5): the restored model review goes through the same verifier as the
 * rules (Rules 1–2), coverage computes Missing (Rules 3–4), and the model's vague terms are
 * kept only when found inside the unit they cite (F5, model half).
 *
 * "No project request found": hiding the whole review is the strongest thing a model could make
 * us do, so the model alone cannot do it. It needs the rules to agree. If the model says "not a
 * request" but the rules see one, the model's answer is not used: the rule review is shown.
 */
import { computeCoverage, type CoverageReport } from "../coverage/coverage";
import type { ModelReview, ProjectType } from "../contracts";
import { FALLBACK_NOTICE, LOCAL_ONLY_NOTICE, type RuleReview } from "../rules/review";
import { mergeModelVagueTerms, type ModelFlagMerge, type VagueFlag, type VagueHit } from "../scan/scan";
import { verifyItems, type SourceAnalysis, type Verification } from "../verify/verify";

export type ReviewMode = "ai" | "rules";

/** Why the rules produced the review. Shown to the user only as the one fallback notice. */
export type FallbackReason =
  | "local_only"
  | "not_configured"
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "invalid_output"
  | "disagreement";

export interface ReviewOutcome {
  readonly mode: ReviewMode;
  /** FALLBACK_NOTICE, LOCAL_ONLY_NOTICE, or null for an AI review. */
  readonly notice: string | null;
  readonly fallback: FallbackReason | null;
  /** The reviewer's proposed project type (coverage decides the type that is used). */
  readonly proposedType: ProjectType;
  readonly verification: Verification;
  readonly coverage: CoverageReport | null;
  /** True: show "No project request found" and nothing else. */
  readonly notARequest: boolean;
  /** Rule hits plus accepted model hits. */
  readonly vague: readonly VagueHit[];
  readonly flags: readonly VagueFlag[];
  /** Model vague terms that were accepted or rejected (AI path only; empty otherwise). */
  readonly modelFlags: Pick<ModelFlagMerge, "added" | "rejected">;
  /** The model that answered (AI path only). */
  readonly model: string | null;
}

export interface OutcomeOptions {
  readonly userType?: ProjectType;
  readonly dismissed?: readonly string[];
}

const NO_MODEL_FLAGS: ReviewOutcome["modelFlags"] = { added: [], rejected: [] };

function coverageFor(a: SourceAnalysis, v: Verification, opts: OutcomeOptions, modelType?: ProjectType): CoverageReport {
  return computeCoverage({
    points: v.points,
    analysis: a,
    ...(modelType && modelType !== "not_a_request" ? { modelType } : {}),
    ...(opts.userType ? { userType: opts.userType } : {}),
    ...(opts.dismissed ? { dismissed: opts.dismissed } : {}),
  });
}

/** The rule review as an outcome (local-only mode, or the fallback). */
export function outcomeFromRules(a: SourceAnalysis, rules: RuleReview, fallback: FallbackReason): ReviewOutcome {
  return {
    mode: "rules",
    notice: fallback === "local_only" ? LOCAL_ONLY_NOTICE : FALLBACK_NOTICE,
    fallback,
    proposedType: rules.extraction.review.projectType,
    verification: rules.verification,
    coverage: rules.coverage,
    notARequest: rules.notARequest,
    vague: a.scan.vague,
    flags: a.scan.flags,
    modelFlags: NO_MODEL_FLAGS,
    model: null,
  };
}

/**
 * Verify a model review (already Zod-checked and restored) and build the outcome. Returns the
 * rule outcome with reason "disagreement" when the model calls a real request "not a request".
 */
export function outcomeFromModel(
  a: SourceAnalysis,
  review: ModelReview,
  rules: RuleReview,
  model: string,
  opts: OutcomeOptions = {},
): ReviewOutcome {
  const modelSaysNone = review.projectType === "not_a_request";
  if (modelSaysNone && !rules.notARequest && opts.userType === undefined) return outcomeFromRules(a, rules, "disagreement");

  const verification = verifyItems(a, modelSaysNone ? [] : review.items, "ai");
  const merged = mergeModelVagueTerms({ text: a.source.text, normalized: a.normalized, byId: a.byId }, a.scan.vague, review.vagueTerms);
  const base = {
    mode: "ai" as const,
    notice: null,
    fallback: null,
    proposedType: review.projectType,
    verification,
    vague: merged.vague,
    flags: merged.flags,
    modelFlags: { added: merged.added, rejected: merged.rejected },
    model,
  };
  // Both readers found no request, or the rules found none and nothing the model said verified.
  const notARequest = opts.userType === undefined && rules.notARequest && (modelSaysNone || verification.points.length === 0);
  if (notARequest) return { ...base, coverage: null, notARequest: true };
  return { ...base, coverage: coverageFor(a, verification, opts, review.projectType), notARequest: false };
}
