/**
 * Coverage knowledge base (plan Rules 3–4, F6, I2; strategy 5.6): versioned JSON, validated
 * with Zod when it loads, compiled once into phrase matchers.
 *
 *   core      the fixed core topics, checked for every request whatever its type
 *   features  feature → key details (Rule 4: a confirmed feature does not confirm its details)
 *   packs     website / e-commerce / mobile app decisions (I2), discovery prompts only
 *   typeSignals  words that point to a project type
 *
 * Terms are whole-token phrases (the Module 2 matcher), compared by word stem on both sides:
 * "photo" matches "photos", "publish under" matches "publishes under".
 * "$feature" in a detail's terms stands for the parent feature's own terms.
 */
import { z } from "zod";
import { PROJECT_TYPES, type ProjectType } from "../contracts";
import { TOPICS, type Topic } from "../model";
import { PhraseMatcher } from "../scan/matcher";
import { tokenize, type Token } from "../scan/tokens";
import { stem } from "../verify/support";
import coverageJson from "../lexicon/coverage.json";

export const RANKS = ["what", "when", "who", "done", "constraints", "style"] as const;
export type Rank = (typeof RANKS)[number];

const Id = z.string().regex(/^[a-z][a-z0-9_]*$/u);
const Term = z.string().trim().min(1).max(60);
/** A term, or an exception written "!phrase". */
const Ask = z.string().min(5).max(220).regex(/\?$/u, "an ask must be a question");

const Rule = z.object({
  topics: z.array(z.enum(TOPICS)).min(1).optional(),
  terms: z.array(Term).min(1).optional(),
  /** Extra words that must also appear in the same point ("email" counts only with "order"). */
  with: z.array(Term).min(1).optional(),
});

const Decision = z.object({
  id: Id,
  label: z.string().min(1),
  rank: z.enum(RANKS),
  why: z.string().min(1),
  ask: Ask,
  note: z.string().min(1).optional(),
  satisfiedBy: z.array(Rule).min(1),
  notRelevantIf: z.array(Term).optional(),
});
const Ref = z.object({ ref: Id });

const Part = z.object({
  id: Id,
  label: z.string().min(1),
  why: z.string().min(1),
  ask: Ask,
  askByType: z.partialRecord(z.enum(PROJECT_TYPES), Ask).optional(),
  topics: z.array(z.enum(TOPICS)).min(1),
  terms: z.array(Term).min(1),
});

const CoreTopic = z.object({
  id: Id,
  label: z.string().min(1),
  rank: z.enum(RANKS),
  why: z.string().min(1),
  ask: Ask,
  /** Wording for one project type ("screens" for an app); `ask` otherwise. */
  askByType: z.partialRecord(z.enum(PROJECT_TYPES), Ask).optional(),
  field: z.string().min(1),
  satisfiedBy: z.array(Rule).min(1),
  parts: z.array(Part).optional(),
  /**
   * "missing" (default): an uncovered part makes the topic partial and is listed as Missing
   * (constraints: budget, hosting). "detail": parts only say which pieces are still open on the
   * brief and checklist; the topic counts as covered once anything settles it (content).
   */
  partsCount: z.enum(["missing", "detail"]).optional(),
});

export const CoverageKnowledgeSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string().min(1),
  nouns: z.record(z.enum(PROJECT_TYPES), z.string().min(1)),
  core: z.array(CoreTopic).min(1),
  features: z.array(z.object({ id: Id, label: z.string().min(1), terms: z.array(Term).min(1), details: z.array(z.union([Decision, Ref])).min(1) })),
  packs: z.object({
    website: z.object({ label: z.string(), items: z.array(z.union([Decision, Ref])).min(1) }),
    ecommerce: z.object({ label: z.string(), items: z.array(z.union([Decision, Ref])).min(1) }),
    mobile_app: z.object({ label: z.string(), items: z.array(z.union([Decision, Ref])).min(1) }),
  }),
  typeSignals: z.object({ website: z.array(Term).min(1), ecommerce: z.array(Term).min(1), mobile_app: z.array(Term).min(1) }),
});
export type CoverageKnowledge = z.infer<typeof CoverageKnowledgeSchema>;
export type PackType = keyof CoverageKnowledge["packs"];
export const PACK_TYPES = ["website", "ecommerce", "mobile_app"] as const satisfies readonly PackType[];

/* ------------------------------------------------------------------ term sets */

/**
 * Phrase matching on word stems, both sides stemmed by the same light stemmer the verifier
 * uses: "publishes it under" = "publish it under", "photos" = "photo", "categories" = "category",
 * "book classes" = "book class". Whole tokens only; a phrase never crosses punctuation.
 */
function stemPattern(pattern: string): string {
  return pattern
    .trim()
    .split(/\s+/u)
    .map((w) => (/^\p{L}[\p{L}']*$/u.test(w) ? stem(w) : w))
    .join(" ");
}

function stemTokens(tokens: readonly Token[]): Token[] {
  return tokens.map((t) => (t.isWord && !t.isNumber ? { ...t, norm: stem(t.norm) } : t));
}

/** A phrase matcher whose patterns and input are compared by stem. */
export class StemMatcher<T> {
  private readonly matcher: PhraseMatcher<T>;

  constructor(isException?: (payload: T) => boolean) {
    this.matcher = new PhraseMatcher<T>(isException ? { isException } : {});
  }

  add(pattern: string, payload: T): void {
    this.matcher.add(stemPattern(pattern), payload);
  }

  match(text: string): { start: number; end: number; payload: T }[] {
    return this.matcher.match(stemTokens(tokenize(text))).map((m) => ({ start: m.start, end: m.end, payload: m.payload }));
  }
}

/**
 * A compiled list of phrases: "does this text mention any of them, and where?"
 * A term written "!phrase" is an exception: it takes part in the longest-match contest and is
 * then dropped, so "!sign up form" stops "sign up" from meaning user accounts there.
 */
export class TermSet {
  private readonly matcher = new StemMatcher<string>((t) => t.startsWith("!"));
  readonly terms: readonly string[];

  constructor(terms: readonly string[]) {
    this.terms = [...new Set(terms)];
    for (const t of this.terms) this.matcher.add(t.startsWith("!") ? t.slice(1) : t, t);
  }

  find(text: string): { start: number; end: number; term: string }[] {
    return this.matcher.match(text).map((m) => ({ start: m.start, end: m.end, term: m.payload }));
  }

  test(text: string): boolean {
    return this.find(text).length > 0;
  }
}

/* ------------------------------------------------------------------ compiled form */

export interface CompiledRule {
  readonly topics?: ReadonlySet<Topic>;
  readonly terms?: TermSet;
  readonly with?: TermSet;
}

export interface CompiledDecision {
  readonly id: string;
  readonly label: string;
  readonly rank: Rank;
  readonly why: string;
  readonly ask: string;
  readonly note?: string;
  readonly rules: readonly CompiledRule[];
  readonly notRelevantIf?: TermSet;
}

export interface CompiledPart {
  readonly id: string;
  readonly label: string;
  readonly why: string;
  readonly ask: string;
  readonly askByType: Partial<Record<ProjectType, string>>;
  readonly topics: ReadonlySet<Topic>;
  readonly terms: TermSet;
}

export interface CompiledCore {
  readonly id: string;
  readonly label: string;
  readonly rank: Rank;
  readonly why: string;
  readonly ask: string;
  readonly askByType: Partial<Record<ProjectType, string>>;
  readonly field: string;
  readonly rules: readonly CompiledRule[];
  readonly parts: readonly CompiledPart[];
  readonly partsCount: "missing" | "detail";
}

export interface CompiledFeature {
  readonly id: string;
  readonly label: string;
  readonly terms: TermSet;
  readonly details: readonly CompiledDecision[];
}

export interface CompiledKnowledge {
  readonly version: string;
  readonly nouns: Readonly<Record<ProjectType, string>>;
  readonly core: readonly CompiledCore[];
  readonly features: readonly CompiledFeature[];
  readonly packs: Readonly<Record<PackType, { readonly label: string; readonly items: readonly CompiledDecision[] }>>;
  readonly typeSignals: StemMatcher<PackType>;
}

type RawRule = z.infer<typeof Rule>;
type RawDecision = z.infer<typeof Decision>;

function compileRule(r: RawRule, featureTerms: readonly string[] = []): CompiledRule {
  const terms = r.terms?.flatMap((t) => (t === "$feature" ? featureTerms : [t]));
  return {
    ...(r.topics ? { topics: new Set(r.topics) } : {}),
    ...(terms && terms.length > 0 ? { terms: new TermSet(terms) } : {}),
    ...(r.with ? { with: new TermSet(r.with) } : {}),
  };
}

function compileDecision(d: RawDecision, featureTerms: readonly string[] = []): CompiledDecision {
  return {
    id: d.id,
    label: d.label,
    rank: d.rank,
    why: d.why,
    ask: d.ask,
    ...(d.note ? { note: d.note } : {}),
    rules: d.satisfiedBy.map((r) => compileRule(r, featureTerms)),
    ...(d.notRelevantIf ? { notRelevantIf: new TermSet(d.notRelevantIf) } : {}),
  };
}

/** Validate references and ids; compile terms. Throws on a broken knowledge base. */
export function compileKnowledge(raw: unknown): CompiledKnowledge {
  const kb = CoverageKnowledgeSchema.parse(raw);
  const decisions = new Map<string, CompiledDecision>();
  const seen = new Set<string>();
  const claim = (id: string, where: string): void => {
    if (seen.has(id)) throw new Error(`coverage.json: duplicate id "${id}" (${where})`);
    seen.add(id);
  };
  for (const c of kb.core) {
    claim(c.id, "core");
    for (const p of c.parts ?? []) claim(`${c.id}.${p.id}`, "core part");
  }

  const features: CompiledFeature[] = kb.features.map((f) => {
    claim(`feature:${f.id}`, "feature");
    return { id: f.id, label: f.label, terms: new TermSet(f.terms), details: [] };
  });
  // First pass: every inline decision, so refs can point forward or backward.
  kb.features.forEach((f) => {
    for (const d of f.details) {
      if ("ref" in d) continue;
      claim(d.id, `feature ${f.id}`);
      decisions.set(d.id, compileDecision(d, f.terms));
    }
  });
  for (const t of PACK_TYPES) {
    for (const d of kb.packs[t].items) {
      if ("ref" in d) continue;
      claim(d.id, `pack ${t}`);
      decisions.set(d.id, compileDecision(d));
    }
  }
  const resolve = (d: RawDecision | { ref: string }, where: string): CompiledDecision => {
    if (!("ref" in d)) return decisions.get(d.id) as CompiledDecision;
    const found = decisions.get(d.ref);
    if (!found) throw new Error(`coverage.json: unknown ref "${d.ref}" (${where})`);
    return found;
  };
  const compiledFeatures = features.map((f, i) => ({ ...f, details: (kb.features[i]?.details ?? []).map((d) => resolve(d, `feature ${f.id}`)) }));

  const typeSignals = new StemMatcher<PackType>();
  for (const t of PACK_TYPES) for (const s of kb.typeSignals[t]) typeSignals.add(s, t);

  return {
    version: kb.version,
    nouns: kb.nouns,
    core: kb.core.map((c) => ({
      id: c.id,
      label: c.label,
      rank: c.rank,
      why: c.why,
      ask: c.ask,
      askByType: c.askByType ?? {},
      field: c.field,
      rules: c.satisfiedBy.map((r) => compileRule(r)),
      parts: (c.parts ?? []).map((p) => ({
        id: p.id,
        label: p.label,
        why: p.why,
        ask: p.ask,
        askByType: p.askByType ?? {},
        topics: new Set(p.topics),
        terms: new TermSet(p.terms),
      })),
      partsCount: c.partsCount ?? "missing",
    })),
    features: compiledFeatures,
    packs: {
      website: { label: kb.packs.website.label, items: kb.packs.website.items.map((d) => resolve(d, "pack website")) },
      ecommerce: { label: kb.packs.ecommerce.label, items: kb.packs.ecommerce.items.map((d) => resolve(d, "pack ecommerce")) },
      mobile_app: { label: kb.packs.mobile_app.label, items: kb.packs.mobile_app.items.map((d) => resolve(d, "pack mobile_app")) },
    },
    typeSignals,
  };
}

let cached: CompiledKnowledge | undefined;
/** The shipped knowledge base, compiled once. */
export function coverageKnowledge(): CompiledKnowledge {
  cached ??= compileKnowledge(coverageJson);
  return cached;
}
export const COVERAGE_KNOWLEDGE_RAW: unknown = coverageJson;
