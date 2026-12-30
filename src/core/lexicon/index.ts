/**
 * Loads and validates the two versioned lexicons (plan 6: "Versioned JSON in the repository").
 *
 *   vague-terms.json       ISO/IEC/IEEE 29148 vague-language categories, terms and exceptions
 *   context-triggers.json  ConText-style triggers: hedge, deferral, condition, negation,
 *                          pseudo-triggers and terminating terms, each with a direction
 *
 * Both files are checked with Zod when the module loads, so a malformed edit fails the
 * build and the tests instead of silently weakening the review.
 */
import { z } from "zod";
import { VAGUE_CATEGORIES } from "../contracts";
import vagueJson from "./vague-terms.json";
import triggersJson from "./context-triggers.json";

const Term = z.string().trim().min(1).max(60);

const CategoryInfo = z.object({ label: z.string().min(1), why: z.string().min(1), ask: z.string().min(1) });

export const VagueLexiconSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string().min(1),
  categories: z.record(z.enum(VAGUE_CATEGORIES), CategoryInfo),
  entries: z
    .array(z.object({ category: z.enum(VAGUE_CATEGORIES), why: z.string().min(1).optional(), terms: z.array(Term).min(1) }))
    .min(1),
  exceptions: z.array(Term),
  /** Degree words ("very", "too"): before a word they mark it as gradable, which is vague by nature. */
  intensifiers: z.array(Term),
  /** Words after a degree word that do not make a vague term ("very much", "really need"). */
  degreeStops: z.array(Term),
  degreeWhy: z.string().min(1),
  /** Also match the -ly adverb of single-word terms in these categories ("smooth" → "smoothly"). */
  deriveAdverbs: z.object({ categories: z.array(z.enum(VAGUE_CATEGORIES)), except: z.array(Term) }),
});
export type VagueLexicon = z.infer<typeof VagueLexiconSchema>;

export const CUE_CATEGORIES = ["HEDGE", "DEFERRAL", "CONDITION", "NEGATION", "PSEUDO", "TERMINATE"] as const;
export type CueCategory = (typeof CUE_CATEGORIES)[number];
export const DIRECTIONS = ["FORWARD", "BACKWARD", "BIDIRECTIONAL", "PSEUDO", "TERMINATE"] as const;
export type Direction = (typeof DIRECTIONS)[number];
/** What a trigger does to a point it covers (the guard in Module 3 applies it). */
export type CueEffect = "unclear" | "out_of_scope" | "none";

export const TriggerLexiconSchema = z
  .object({
    version: z.string().regex(/^\d+\.\d+\.\d+$/u),
    basis: z.string().min(1),
    categories: z.record(z.enum(CUE_CATEGORIES), z.object({ effect: z.enum(["unclear", "out_of_scope", "none"]), why: z.string().min(1) })),
    rules: z
      .array(
        z.object({
          category: z.enum(CUE_CATEGORIES),
          direction: z.enum(DIRECTIONS),
          terminates: z.boolean().optional(),
          terms: z.array(Term).min(1),
        }),
      )
      .min(1),
  })
  .superRefine((lex, ctx) => {
    lex.rules.forEach((r, i) => {
      const special = r.category === "PSEUDO" || r.category === "TERMINATE";
      const ok = special ? r.direction === r.category : r.direction !== "PSEUDO" && r.direction !== "TERMINATE";
      if (!ok) ctx.addIssue({ code: "custom", path: ["rules", i, "direction"], message: `${r.category} cannot use ${r.direction}` });
    });
  });
export type TriggerLexicon = z.infer<typeof TriggerLexiconSchema>;

/** The -ly adverb of an adjective, by the regular English spelling rules. */
export function adverbOf(adjective: string): string | null {
  const w = adjective.toLowerCase();
  if (!/^[a-z]{4,}$/u.test(w) || w.endsWith("ly")) return null;
  if (/[^aeiou]y$/u.test(w)) return `${w.slice(0, -1)}ily`;
  if (/[^aeiou]le$/u.test(w)) return `${w.slice(0, -1)}y`;
  if (w.endsWith("ic")) return `${w}ally`;
  if (w.endsWith("ll")) return `${w}y`;
  return `${w}ly`;
}

export const VAGUE_LEXICON: VagueLexicon = VagueLexiconSchema.parse(vagueJson);
export const TRIGGER_LEXICON: TriggerLexicon = TriggerLexiconSchema.parse(triggersJson);
