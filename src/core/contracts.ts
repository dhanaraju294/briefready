/**
 * The output shape the model must follow (plan 5.5, redesigned around unit citations).
 *
 * The model can only propose "confirmed" or "unclear". It has no way to say "missing":
 * Missing is computed by code from core-topic coverage (Rule 3).
 *
 * Evidence is cited by unit id ("S3"), not by copied quotes. The schema is built per request
 * with the real ids as an enum, so a provider with constrained decoding cannot emit an id
 * that does not exist; Zod validation re-checks everything on our side regardless.
 * Spans, check results and origin are added by our code after verification, never by the model.
 */
import { z } from "zod";
import { TOPICS } from "./model.js";

export const LIMITS = {
  /** Maximum request length in characters (plan 4.3, 6). */
  maxRequestChars: 8000,
  maxItems: 40,
  maxValueChars: 160,
  minQuoteChars: 2,
  maxQuoteChars: 300,
  maxReasonChars: 200,
  /** A point cites one to four units. More than that is not a specific citation. */
  maxUnitsPerCitation: 4,
  maxVagueTerms: 30,
  maxFeatureGaps: 12,
} as const;

export const GAP_RANKS = ["what", "who", "done", "constraints", "style"] as const;
export type GapRank = (typeof GAP_RANKS)[number];

/** Vague-language categories from ISO/IEC/IEEE 29148:2018 (plan 5.4). */
export const VAGUE_CATEGORIES = [
  "subjective",
  "time",
  "quantity",
  "open_ended",
  "loophole",
  "comparative",
  "totality",
] as const;
export type VagueCategory = (typeof VAGUE_CATEGORIES)[number];

export const PROJECT_TYPES = ["website", "ecommerce", "mobile_app", "other", "not_a_request"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

/** Unit ids look like S1 / R12. Used when the id list is not known (e.g. replaying stored output). */
const UNIT_ID = z.string().regex(/^[SR][1-9]\d{0,3}$/u);

function unitIdSchema(unitIds?: readonly string[]) {
  return unitIds && unitIds.length > 0 ? z.enum(unitIds as [string, ...string[]]) : UNIT_ID;
}

/**
 * Build the review schema. Pass the request's unit ids to get the strict, per-request version.
 * Every field is required (strict structured-output modes require that); "no phrase" and
 * "no reason" are empty strings.
 */
export function makeModelReview(unitIds?: readonly string[]) {
  const unit = unitIdSchema(unitIds);
  const item = z.object({
    topic: z.enum(TOPICS).describe("What kind of point this is."),
    value: z.string().min(1).max(LIMITS.maxValueChars).describe("Short statement in plain words. Add no detail the client did not give."),
    label: z.enum(["confirmed", "unclear"]).describe("confirmed only if the client clearly states it; otherwise unclear."),
    units: z.array(unit).min(1).max(LIMITS.maxUnitsPerCitation).describe("Ids of the units that state this point."),
    phrase: z.string().max(LIMITS.maxQuoteChars).describe("The exact words inside those units that carry the point, copied as written. Empty if the whole unit is needed."),
    reason: z.string().max(LIMITS.maxReasonChars).describe("For unclear: what is not settled. Empty for confirmed."),
  });
  const vague = z.object({
    term: z.string().min(1).max(60).describe("The vague word or phrase, copied exactly."),
    category: z.enum(VAGUE_CATEGORIES),
    unit,
  });
  const featureGap = z.object({
    label: z.string().min(2).max(140).describe("Short name for an open technical, workflow, or data decision implied by a confirmed feature."),
    unit,
    why: z.string().min(3).max(260).describe("One short line on why settling this affects effort, cost, or rework."),
    ask: z.string().min(5).max(320).describe("One polite plain-English question for the client ending in ?, with concrete options where helpful."),
    rank: z.enum(GAP_RANKS).describe("what (behaviour/data/integrations), who (data/content/approvals), done (acceptance), constraints (hosting/security/auth), style (look)."),
  });
  return z.object({
    projectType: z.enum(PROJECT_TYPES),
    items: z.array(item).max(LIMITS.maxItems),
    vagueTerms: z.array(vague).max(LIMITS.maxVagueTerms).describe("Vague terms you notice. Our own scanner also checks; add what it may miss."),
    featureGaps: z
      .array(featureGap)
      .max(LIMITS.maxFeatureGaps)
      .optional()
      .describe("Up to 5 concise, high-value questions about unstated technical, data, role, or edge-case details tied to confirmed points in the request. Leave empty for not_a_request."),
  });
}

export const ModelReview = makeModelReview();
export type ModelReview = z.infer<typeof ModelReview>;
export type ModelItem = ModelReview["items"][number];
export type ModelVagueTerm = ModelReview["vagueTerms"][number];
export type ModelFeatureGap = NonNullable<ModelReview["featureGaps"]>[number];

/** Keywords some strict structured-output providers reject. Zod still enforces them after parsing. */
const NON_PORTABLE = new Set(["$schema", "minLength", "maxLength", "minItems", "maxItems", "pattern"]);

function portable(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(portable);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!NON_PORTABLE.has(k)) out[k] = portable(v);
  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    out.required = Object.keys(out.properties as Record<string, unknown>);
  }
  return out;
}

/**
 * JSON Schema for a structured-output request (used by the AI service, Module 7).
 * Every object has all properties required and additionalProperties: false.
 */
export function modelReviewJsonSchema(unitIds?: readonly string[]): Record<string, unknown> {
  return portable(z.toJSONSchema(makeModelReview(unitIds))) as Record<string, unknown>;
}
