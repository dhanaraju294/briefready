/**
 * Run a review in the browser (plan 5.3, F3, F12, Step 4).
 *
 *   analyse → local-only? → mask → POST masked units → Zod (again) → restore → verify → coverage
 *
 * Every failure (no key, rate limit, timeout, network, invalid output after the server's one
 * retry, or a "not a request" the rules disagree with) gives the rule-based review with the
 * notice "AI review unavailable, showing rule-based review". Nothing is thrown except when the
 * caller cancels.
 */
import { outcomeFromModel, outcomeFromRules, type FallbackReason, type OutcomeOptions, type ReviewOutcome } from "../core/ai/assemble";
import { parseModelReview } from "../core/ai/parse";
import type { ModelReview, ProjectType } from "../core/contracts";
import { maskSummary, maskText, maskUnits, restoreReview } from "../core/privacy/mask";
import { reviewWithRules, type RuleReview } from "../core/rules/review";
import { analyseSource, type AnalysedSource, type SourceAnalysis } from "../core/verify/verify";
import { REVIEW_API_PATH, ReviewApiRequest, ReviewApiResponse } from "./contract";

/**
 * A little longer than the server's deadline (11 s), so the server's own timeout answer arrives
 * first. Worst case to copyable questions: this, plus the local review (well under a second),
 * stays under the plan's 15 s target. A test keeps the three numbers in order.
 */
export const CLIENT_TIMEOUT_MS = 12_500;
/** Plan 7.4: time from paste to copyable questions. */
export const PASTE_TO_QUESTIONS_TARGET_MS = 15_000;

export interface RunReviewOptions {
  /** Local-only mode: the AI call is off and nothing leaves the device. */
  readonly localOnly?: boolean;
  readonly userType?: ProjectType;
  readonly dismissed?: readonly string[];
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /** Cancels the run (e.g. the user edited the text). Cancelling rejects with the signal's reason. */
  readonly signal?: AbortSignal;
}

export interface ReviewRun {
  readonly analysis: SourceAnalysis;
  readonly outcome: ReviewOutcome;
  /** What was hidden before the call ("1 phone number hidden from the AI"); null when nothing was sent. */
  readonly masking: { readonly summary: string; readonly count: number } | null;
  /**
   * The model's review after placeholders were restored (null when the rules ran). Kept so a
   * saved draft can be rebuilt without a second AI call (Module 10): everything else is derived.
   */
  readonly modelReview: ModelReview | null;
}

/** HTTP status and error code → why the rules ran. */
export function fallbackFor(status: number, code: unknown): FallbackReason {
  if (code === "ai_unconfigured") return "not_configured";
  if (status === 429 || code === "rate_limited") return "rate_limited";
  if (status === 504 || code === "timeout") return "timeout";
  if (code === "invalid_output") return "invalid_output";
  return "unavailable";
}

async function errorCode(res: Response): Promise<unknown> {
  try {
    return ((await res.json()) as { error?: unknown }).error;
  } catch {
    return undefined;
  }
}

export async function runReview(source: AnalysedSource, opts: RunReviewOptions = {}): Promise<ReviewRun> {
  const analysis = analyseSource(source);
  const outcomeOpts: OutcomeOptions = {
    ...(opts.userType ? { userType: opts.userType } : {}),
    ...(opts.dismissed ? { dismissed: opts.dismissed } : {}),
  };
  let rulesCache: RuleReview | undefined;
  const rules = (reason: "local_only" | "ai_failed"): RuleReview =>
    (rulesCache ??= reviewWithRules(analysis, { reason, ...outcomeOpts }));

  if (opts.localOnly) return { analysis, outcome: outcomeFromRules(analysis, rules("local_only"), "local_only"), masking: null, modelReview: null };

  const masking = maskText(source.text);
  const sent = { summary: maskSummary(masking), count: masking.vault.size };
  const fallback = (reason: FallbackReason): ReviewRun => ({ analysis, outcome: outcomeFromRules(analysis, rules("ai_failed"), reason), masking: sent, modelReview: null });

  const body = ReviewApiRequest.safeParse({ units: maskUnits(analysis.units, source.text, masking).map((u) => ({ id: u.id, text: u.text })) });
  if (!body.success) return fallback("unavailable");
  const ids = body.data.units.map((u) => u.id);

  const timeout = AbortSignal.timeout(opts.timeoutMs ?? CLIENT_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const doFetch = opts.fetch ?? fetch;

  let res: Response;
  let payload: unknown;
  try {
    res = await doFetch(REVIEW_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.data),
      signal,
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) return fallback(fallbackFor(res.status, await errorCode(res)));
    payload = await res.json();
  } catch {
    if (opts.signal?.aborted) throw opts.signal.reason;
    return fallback(timeout.aborted ? "timeout" : "unavailable");
  }

  const envelope = ReviewApiResponse.safeParse(payload);
  if (!envelope.success) return fallback("invalid_output");
  const parsed = parseModelReview(envelope.data.review, ids);
  if (!parsed.ok) return fallback("invalid_output");

  const restored = restoreReview(parsed.review, masking, analysis.units);
  const outcome = outcomeFromModel(analysis, restored, rules("ai_failed"), envelope.data.model, outcomeOpts);
  // A disagreement falls back to the rules: the model's answer was not used, so it is not kept.
  return { analysis, outcome, masking: sent, modelReview: outcome.mode === "ai" ? restored : null };
}
