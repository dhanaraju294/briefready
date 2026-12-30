/**
 * The contract between the browser and `/api/review`, shared by both sides.
 *
 * The browser sends only numbered, masked units: never the original text, never offsets.
 * The server answers with the model's review, already checked against the per-request schema;
 * the browser checks it again before using it (it trusts nothing it did not verify itself).
 */
import { z } from "zod";

export const REVIEW_API_PATH = "/api/review";

export const API_LIMITS = {
  /** A unit is at most 240 characters before masking; placeholders can make it a little longer. */
  maxUnitChars: 600,
  /** 8,000 characters of real text make far fewer units; a flood of one-word lines is not a request. */
  maxUnits: 1000,
  /** The request cap is 8,000 characters. A placeholder can be longer than the value it hides ("a@b.co" → "[EMAIL-1]"). */
  maxTotalChars: 16_000,
  /** Hard cap on the raw body, checked before parsing (UTF-8 and JSON escapes included). */
  maxBodyBytes: 128 * 1024,
} as const;

/** "S1".."S9999" for a request, "R1".. for a client reply (Module 12). */
export const UNIT_ID_RE = /^[SR][1-9]\d{0,3}$/u;

export const ApiUnit = z.strictObject({
  id: z.string().regex(UNIT_ID_RE),
  text: z.string().min(1).max(API_LIMITS.maxUnitChars),
});

export const ReviewApiRequest = z
  .strictObject({ units: z.array(ApiUnit).min(1).max(API_LIMITS.maxUnits) })
  .refine((r) => new Set(r.units.map((u) => u.id)).size === r.units.length, { message: "duplicate unit ids" })
  .refine((r) => r.units.reduce((n, u) => n + u.text.length, 0) <= API_LIMITS.maxTotalChars, { message: "too much text" });
export type ReviewApiRequest = z.infer<typeof ReviewApiRequest>;

/** The review itself is validated by the caller with `makeModelReview(unitIds)`. */
export const ReviewApiResponse = z.strictObject({
  review: z.unknown(),
  /** The model that answered (shown in the disclosure line). */
  model: z.string().max(200),
});
export type ReviewApiResponse = z.infer<typeof ReviewApiResponse>;

export const API_ERROR_CODES = [
  "bad_request",
  "method_not_allowed",
  "unsupported_media_type",
  "too_large",
  "forbidden_origin",
  "rate_limited",
  "ai_unconfigured",
  "upstream_unavailable",
  "upstream_rejected",
  "invalid_output",
  "timeout",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const ApiError = z.strictObject({ error: z.enum(API_ERROR_CODES) });
