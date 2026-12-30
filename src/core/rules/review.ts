/**
 * The rule-based review path (plan F12, Step 4): local-only mode, and the safe fallback when the
 * AI call fails, times out or returns invalid JSON after one retry.
 *
 * It runs the same pipeline as the AI path: rules propose items, the verifier checks every one
 * against the source (Rules 1–2), and coverage computes what is Missing (Rules 3–4). The brief,
 * checklist and questions are built from this result by the same templates.
 */
import { computeCoverage, type CoverageReport } from "../coverage/coverage";
import type { ProjectType } from "../contracts";
import { verifyItems, type SourceAnalysis, type Verification } from "../verify/verify";
import { extractWithRules, type RuleExtraction } from "./extract";

/** Plan test set, "Not a request": say no project request was found; invent nothing. */
export const NO_REQUEST_TEXT = "No project request found";
/** Plan Step 4: shown when the AI review failed and the rules ran instead. */
export const FALLBACK_NOTICE = "AI review unavailable, showing rule-based review";
/** Shown in local-only mode: one switch turns the AI call off and nothing leaves the device. */
export const LOCAL_ONLY_NOTICE = "Local-only mode: nothing leaves your device";

/** Why the rules produced this review. */
export type RuleReviewReason = "local_only" | "ai_failed";

export interface RuleReviewOptions {
  readonly reason: RuleReviewReason;
  readonly userType?: ProjectType;
  readonly dismissed?: readonly string[];
}

export interface RuleReview {
  readonly extraction: RuleExtraction;
  readonly verification: Verification;
  readonly coverage: CoverageReport | null;
  /** True when the text holds no project request: show NO_REQUEST_TEXT and nothing else. */
  readonly notARequest: boolean;
  readonly notice: string;
}

export function reviewWithRules(a: SourceAnalysis, opts: RuleReviewOptions): RuleReview {
  const extraction = extractWithRules(a);
  const verification = verifyItems(a, extraction.review.items, "rules");
  const notice = opts.reason === "local_only" ? LOCAL_ONLY_NOTICE : FALLBACK_NOTICE;
  if (extraction.notARequest && opts.userType === undefined) {
    // Nothing to cover: a list of Missing topics for a greeting would itself be invented.
    return { extraction, verification, coverage: null, notARequest: true, notice };
  }
  const coverage = computeCoverage({
    points: verification.points,
    analysis: a,
    ...(opts.userType ? { userType: opts.userType } : {}),
    ...(opts.dismissed ? { dismissed: opts.dismissed } : {}),
  });
  return { extraction, verification, coverage, notARequest: false, notice };
}
