/**
 * The saved draft (plan F11: "Draft saved in the browser, with a Clear all button").
 *
 * What is stored is only what cannot be recomputed:
 *   - the pasted text (with its fingerprint),
 *   - the model's review after placeholders were restored, or which fallback ran,
 *   - what was hidden from the AI (the one-line summary),
 *   - the user's edits (Module 9, plain data),
 *   - the client's reply, with the questions it answers as they were sent (Module 12).
 * Everything else (analysis, verification, coverage, questions, brief, checklist) is rebuilt by
 * the same deterministic code on load. A saved draft therefore never shows a stale label, and an
 * app update simply re-verifies the stored review: anything that no longer verifies goes to
 * "Could not verify", and edits that no longer match are listed, never applied blindly.
 *
 * Loading treats the stored value as untrusted: Zod-checked, version-checked, fingerprint-checked,
 * expired after DRAFT_TTL_DAYS without a save. Edits that fail validation are dropped on their own,
 * so a bad edit never costs the user their text.
 */
import { z } from "zod";
import { outcomeFromModel, outcomeFromRules, type FallbackReason, type ReviewOutcome } from "../core/ai/assemble";
import { reviseReview, ReviewEditsSchema, type ReviewEdits, type RevisedReview } from "../core/brief/revise";
import { GAP_RANKS, LIMITS, PROJECT_TYPES, TOPICS, VAGUE_CATEGORIES, type ModelReview } from "../core";
import { fingerprint, validateRequestText } from "../core/intake/intake";
import { reviewWithRules } from "../core/rules/review";
import { analyseSource, type SourceAnalysis } from "../core/verify/verify";
import { QUESTION_FRAMES } from "../core/questions/questions";
import type { SentQuestion } from "../core/reply/answers";
import type { ReplyRoundInput } from "../core/reply/merge";
import { prepareReply, validateReplyText } from "../core/reply/round";

export const DRAFT_VERSION = 1;
/** Drafts not saved for this long are removed on the next load (storage limitation). */
export const DRAFT_TTL_DAYS = 30;
const DAY_MS = 86_400_000;

const FALLBACKS = ["local_only", "not_configured", "rate_limited", "timeout", "unavailable", "invalid_output", "disagreement"] as const satisfies readonly FallbackReason[];

/**
 * The model review as stored: the same shape as the API contract, with roomier text limits
 * because restored placeholders (a real phone number for "[PHONE-1]") can be longer.
 */
const StoredModelReview = z.object({
  projectType: z.enum(PROJECT_TYPES),
  items: z
    .array(
      z.object({
        topic: z.enum(TOPICS),
        value: z.string().min(1).max(LIMITS.maxValueChars * 4),
        label: z.enum(["confirmed", "unclear"]),
        units: z.array(z.string().max(16)).min(1).max(LIMITS.maxUnitsPerCitation),
        phrase: z.string().max(LIMITS.maxQuoteChars * 4),
        reason: z.string().max(LIMITS.maxReasonChars * 4),
      }),
    )
    .max(LIMITS.maxItems),
  vagueTerms: z.array(z.object({ term: z.string().min(1).max(240), category: z.enum(VAGUE_CATEGORIES), unit: z.string().max(16) })).max(LIMITS.maxVagueTerms),
  featureGaps: z
    .array(
      z.object({
        label: z.string().min(3).max(160),
        unit: z.string().max(16),
        why: z.string().min(5).max(320),
        ask: z.string().min(10).max(440),
        rank: z.enum(GAP_RANKS),
      }),
    )
    .max(LIMITS.maxFeatureGaps)
    .optional(),
});

export const DraftSchema = z.object({
  app: z.literal("briefready"),
  version: z.literal(DRAFT_VERSION),
  savedAt: z.iso.datetime(),
  source: z.object({
    id: z.string().min(1).max(80),
    // UTF-16 length can be up to twice the character limit; the real check is validateRequestText.
    text: z.string().min(1).max(LIMITS.maxRequestChars * 2),
    createdAt: z.iso.datetime(),
    fingerprint: z.string().regex(/^[0-9a-f]{14}$/u),
  }),
  review: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("ai"), model: z.string().min(1).max(120), review: StoredModelReview }),
    z.object({ mode: z.literal("rules"), fallback: z.enum(FALLBACKS) }),
  ]),
  masking: z.object({ summary: z.string().max(300), count: z.number().int().min(0).max(1000) }).nullable(),
  /** Validated separately: a bad edit is dropped, the draft is kept. */
  edits: z.unknown(),
  /** Validated separately too: a bad reply is dropped, the request and edits are kept. Optional, so older drafts still load. */
  reply: z.unknown().optional(),
});

const Ids = z.array(z.string().min(1).max(80)).max(20);
export const StoredReplySchema = z.object({
  text: z.string().min(1).max(LIMITS.maxRequestChars * 2),
  receivedAt: z.iso.datetime(),
  fingerprint: z.string().regex(/^[0-9a-f]{14}$/u),
  sent: z
    .array(
      z.object({
        n: z.number().int().min(1).max(20),
        id: z.string().min(1).max(80),
        text: z.string().min(1).max(600),
        frame: z.enum(QUESTION_FRAMES),
        source: z.enum(["missing", "clarify", "vague", "user"]),
        covers: z.object({ missing: Ids, points: Ids, flags: Ids }),
      }),
    )
    .min(1)
    .max(10),
});
export type StoredReply = z.infer<typeof StoredReplySchema>;
export type Draft = Omit<z.infer<typeof DraftSchema>, "edits" | "reply"> & { readonly edits: ReviewEdits; readonly reply?: StoredReply };

/* ------------------------------------------------------------------ make */

export interface DraftInput {
  /** The pasted request as stored at intake (`createSource`). */
  readonly source: { readonly id: string; readonly text: string; readonly createdAt: string };
  readonly outcome: ReviewOutcome;
  /** `ReviewRun.modelReview`: required when the outcome came from the AI. */
  readonly modelReview: ModelReview | null;
  readonly masking: { readonly summary: string; readonly count: number } | null;
  readonly edits?: ReviewEdits;
  readonly now?: Date;
}

export function makeDraft(input: DraftInput): Draft {
  const { outcome } = input;
  let review: Draft["review"];
  if (outcome.mode === "ai") {
    if (!input.modelReview || !outcome.model) throw new Error("An AI outcome needs its model review to be saved.");
    review = { mode: "ai", model: outcome.model, review: input.modelReview };
  } else {
    review = { mode: "rules", fallback: outcome.fallback ?? "unavailable" };
  }
  return {
    app: "briefready",
    version: DRAFT_VERSION,
    savedAt: (input.now ?? new Date()).toISOString(),
    source: { id: input.source.id, text: input.source.text, createdAt: input.source.createdAt, fingerprint: fingerprint(input.source.text) },
    review,
    masking: input.masking,
    edits: ReviewEditsSchema.parse(input.edits ?? {}),
  };
}

/** The same draft with new edits and a new save time. */
export function withEdits(d: Draft, edits: ReviewEdits, now: Date = new Date()): Draft {
  return { ...d, edits: ReviewEditsSchema.parse(edits), savedAt: now.toISOString() };
}

/** The same draft with the client's reply (or without it, for `null`). */
export function withReply(d: Draft, reply: { readonly text: string; readonly sent: readonly SentQuestion[] } | null, now: Date = new Date()): Draft {
  const { reply: _old, ...rest } = d;
  if (!reply) return { ...rest, savedAt: now.toISOString() };
  const stored = StoredReplySchema.parse({ text: reply.text, receivedAt: now.toISOString(), fingerprint: fingerprint(reply.text), sent: reply.sent });
  return { ...rest, reply: stored, savedAt: now.toISOString() };
}

/* ------------------------------------------------------------------ read */

export type DraftProblem = "corrupt" | "version" | "expired" | "tampered" | "invalid_text";

export type ParsedDraft =
  | { readonly ok: true; readonly draft: Draft; readonly editsDropped: boolean; readonly replyDropped?: boolean }
  | { readonly ok: false; readonly problem: DraftProblem };

export function parseDraft(raw: string | null, now: Date = new Date()): ParsedDraft | null {
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, problem: "corrupt" };
  }
  if (json && typeof json === "object" && "version" in json && (json as { version: unknown }).version !== DRAFT_VERSION && (json as { app?: unknown }).app === "briefready") {
    return { ok: false, problem: "version" };
  }
  const r = DraftSchema.safeParse(json);
  if (!r.success) return { ok: false, problem: "corrupt" };
  const d = r.data;
  if (now.getTime() - Date.parse(d.savedAt) > DRAFT_TTL_DAYS * DAY_MS) return { ok: false, problem: "expired" };
  if (fingerprint(d.source.text) !== d.source.fingerprint) return { ok: false, problem: "tampered" };
  if (!validateRequestText(d.source.text).ok) return { ok: false, problem: "invalid_text" };
  const edits = ReviewEditsSchema.safeParse(d.edits ?? {});
  const { reply: rawReply, ...rest } = d;
  let reply: StoredReply | undefined;
  let replyDropped = false;
  if (rawReply !== undefined) {
    const r = StoredReplySchema.safeParse(rawReply);
    const ok = r.success && fingerprint(r.data.text) === r.data.fingerprint && validateReplyText(r.data.text).ok;
    if (ok) reply = r.data;
    else replyDropped = true;
  }
  return {
    ok: true,
    draft: { ...rest, edits: edits.success ? edits.data : {}, ...(reply ? { reply } : {}) },
    editsDropped: !edits.success,
    ...(replyDropped ? { replyDropped } : {}),
  };
}

export function serializeDraft(d: Draft): string {
  return JSON.stringify(d);
}

/* ------------------------------------------------------------------ rebuild */

export interface RebuiltDraft {
  readonly analysis: SourceAnalysis;
  readonly outcome: ReviewOutcome;
  readonly revised: RevisedReview;
  readonly masking: Draft["masking"];
  readonly reply: ReplyRoundInput | null;
}

/** Re-derive the whole review from what was saved. No network: the model is not called again. */
export function rebuildDraft(d: Draft): RebuiltDraft {
  const analysis = analyseSource({ id: d.source.id, text: d.source.text, kind: "request" });
  // The same options runReview used: a type the user chose keeps a "not a request" answer from
  // the model from overriding it.
  const opts = d.edits.userType ? { userType: d.edits.userType } : {};
  let outcome: ReviewOutcome;
  if (d.review.mode === "ai") {
    outcome = outcomeFromModel(analysis, d.review.review, reviewWithRules(analysis, { reason: "ai_failed", ...opts }), d.review.model, opts);
  } else {
    const fallback = d.review.fallback;
    outcome = outcomeFromRules(analysis, reviewWithRules(analysis, { reason: fallback === "local_only" ? "local_only" : "ai_failed", ...opts }), fallback);
  }
  const reply = d.reply ? prepareReply(d.reply.text, d.reply.sent) : undefined;
  return { analysis, outcome, revised: reviseReview({ analysis, outcome, ...(reply ? { reply } : {}) }, d.edits), masking: d.masking, reply: reply ?? null };
}
