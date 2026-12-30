/**
 * The output shape the model must follow (plan 5.5).
 *
 * The model can only propose "confirmed" or "unclear". It has no way to say "missing":
 * Missing is computed by code from core-topic coverage (Rule 3).
 * Spans, check results and origin are added by our code after verification, never by the model.
 */
import { z } from "zod";
import { TOPICS } from "./model";

export const LIMITS = {
  /** Maximum request length in characters (plan 4.3, 6). */
  maxRequestChars: 8000,
  maxItems: 40,
  maxValueChars: 160,
  minQuoteChars: 2,
  maxQuoteChars: 300,
  maxReasonChars: 200,
} as const;

export const ModelItem = z.object({
  topic: z.enum(TOPICS),
  /** Short statement, no new details. */
  value: z.string().min(1).max(LIMITS.maxValueChars),
  /** The model cannot output "missing". */
  label: z.enum(["confirmed", "unclear"]),
  /** Copied word for word from the request. */
  quote: z.string().min(LIMITS.minQuoteChars).max(LIMITS.maxQuoteChars),
  /** Why the point is unclear. */
  reason: z.string().max(LIMITS.maxReasonChars).optional(),
});
export type ModelItem = z.infer<typeof ModelItem>;

export const ModelVagueTerm = z.object({
  term: z.string().min(1).max(60),
  category: z.string().min(1).max(40),
  quote: z.string().min(1).max(LIMITS.maxQuoteChars),
});
export type ModelVagueTerm = z.infer<typeof ModelVagueTerm>;

export const PROJECT_TYPES = ["website", "ecommerce", "mobile_app", "other", "not_a_request"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const ModelReview = z.object({
  projectType: z.enum(PROJECT_TYPES),
  items: z.array(ModelItem).max(LIMITS.maxItems),
  vagueTerms: z.array(ModelVagueTerm).max(LIMITS.maxItems),
});
export type ModelReview = z.infer<typeof ModelReview>;

/** JSON Schema for structured-output requests to the LLM (used by the AI service, Module 7). */
export function modelReviewJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ModelReview) as Record<string, unknown>;
}
