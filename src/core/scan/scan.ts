/**
 * Rule scanner (plan F5, rule half; Module 2).
 *
 * Two deterministic passes over the request, both with exact spans:
 *   - vague terms: ISO/IEC/IEEE 29148 categories, each hit with a reason and what to ask for
 *   - context cues: ConText triggers (hedge, deferral, condition, negation, terminate) that
 *     the interpretation guard (Module 3) uses to decide whether a cited point is settled
 *
 * Word lists alone over-flag (Femmer et al. 2017: 59% precision), so the scanner cuts
 * false alarms in three ways: exception phrases that win by length ("all the best",
 * "best before", "let me know if"), a proper-name check ("Modern Bakery" is a name, not a
 * style), and pseudo-triggers ("no later than" is a firm deadline, not a negation).
 * Every flag can still be dismissed by the user (Module 9).
 */
import type { Span } from "../model";
import { VAGUE_CATEGORIES, type ModelVagueTerm, type VagueCategory } from "../contracts";
import { TRIGGER_LEXICON, VAGUE_LEXICON, adverbOf, type CueCategory, type CueEffect, type Direction } from "../lexicon";
import { locateQuote } from "../text/locate";
import type { NormalizedText } from "../text/normalize";
import { splitSentences } from "../text/sentences";
import type { Unit } from "../text/units";
import { PhraseMatcher, compilePattern, type Match } from "./matcher";
import { tokenize, type Token } from "./tokens";

/* ------------------------------------------------------------------ types */

export type FlagOrigin = "rule" | "model";

export interface VagueHit extends Span {
  readonly id: string;
  /** The words as the client wrote them. */
  readonly text: string;
  /** The lexicon pattern that matched (for the model: the term it named). */
  readonly key: string;
  readonly category: VagueCategory;
  readonly why: string;
  readonly ask: string;
  readonly origin: FlagOrigin;
  readonly unitId?: string;
}

/** One flag for the user: a single hit, or coordinated hits of one category ("clean and modern"). */
export interface VagueFlag extends Span {
  readonly id: string;
  readonly text: string;
  readonly category: VagueCategory;
  readonly label: string;
  readonly why: string;
  readonly ask: string;
  readonly hits: readonly VagueHit[];
  readonly unitId?: string;
}

export interface Cue extends Span {
  readonly id: string;
  readonly text: string;
  readonly key: string;
  readonly category: Exclude<CueCategory, "PSEUDO">;
  readonly direction: Exclude<Direction, "PSEUDO">;
  readonly effect: CueEffect;
  /** Also ends the scope of earlier triggers ("except", "other than"). */
  readonly terminates: boolean;
  readonly unitId?: string;
}

export interface ScanResult {
  readonly vague: readonly VagueHit[];
  readonly flags: readonly VagueFlag[];
  readonly cues: readonly Cue[];
}

/* ------------------------------------------------------------------ compiled lexicons */

interface VaguePayload {
  readonly key: string;
  readonly category: VagueCategory | null; // null = exception
  readonly why: string;
}

interface CuePayload {
  readonly key: string;
  readonly category: CueCategory;
  readonly direction: Direction;
  readonly terminates: boolean;
}

let vagueMatcher: PhraseMatcher<VaguePayload> | undefined;
let cueMatcher: PhraseMatcher<CuePayload> | undefined;

function getVagueMatcher(): PhraseMatcher<VaguePayload> {
  if (vagueMatcher) return vagueMatcher;
  const m = new PhraseMatcher<VaguePayload>({
    isException: (p) => p.category === null,
    priority: (p) => (p.category === null ? 1 : 0),
  });
  const seen = new Set<string>();
  const add = (t: string, payload: VaguePayload): void => {
    const k = JSON.stringify(compilePattern(t));
    if (seen.has(k)) return;
    seen.add(k);
    m.add(t, payload);
  };
  for (const e of VAGUE_LEXICON.entries) {
    const why = e.why ?? VAGUE_LEXICON.categories[e.category].why;
    for (const t of e.terms) add(t, { key: t, category: e.category, why });
  }
  for (const t of VAGUE_LEXICON.exceptions) add(t, { key: t, category: null, why: "" });
  // Derived adverbs last, so a listed term or exception always takes precedence.
  const derive = VAGUE_LEXICON.deriveAdverbs;
  const skip = new Set(derive.except);
  for (const e of VAGUE_LEXICON.entries) {
    if (!derive.categories.includes(e.category)) continue;
    const why = e.why ?? VAGUE_LEXICON.categories[e.category].why;
    for (const t of e.terms) {
      const adv = adverbOf(t);
      if (adv && !skip.has(adv)) add(adv, { key: adv, category: e.category, why });
    }
  }
  vagueMatcher = m;
  return m;
}

let degreeMatcher: PhraseMatcher<string> | undefined;
function getDegreeMatcher(): PhraseMatcher<string> {
  if (degreeMatcher) return degreeMatcher;
  const m = new PhraseMatcher<string>();
  for (const t of VAGUE_LEXICON.intensifiers) m.add(t, t);
  degreeMatcher = m;
  return m;
}

/**
 * Degree words. In linguistics, vagueness lives in gradable words ("fast", "cheap", "warm"),
 * and a degree word such as "very" or "too" only fits a gradable word. So:
 *   - a degree word before a known term widens that term ("very simple")
 *   - a degree word before an unknown word flags it ("really youthful"), unless the word is a
 *     verb or function word that the stop list names ("really need", "very much")
 */
function applyDegreeWords(tokens: readonly Token[], matches: Match<VaguePayload>[]): Match<VaguePayload>[] {
  const stops = new Set(VAGUE_LEXICON.degreeStops.map((s) => s.toLowerCase()));
  const byFirst = new Map(matches.map((m) => [m.first, m]));
  const covered = new Uint8Array(tokens.length);
  for (const m of matches) for (let k = m.first; k < m.last; k++) covered[k] = 1;
  const out = new Map(matches.map((m) => [m, m]));
  for (const d of getDegreeMatcher().match(tokens)) {
    let free = true;
    for (let k = d.first; k < d.last; k++) if (covered[k]) free = false;
    const next = tokens[d.last];
    if (!free || !next || !next.isWord || next.newlineBefore || next.isNumber) continue;
    const target = byFirst.get(d.last);
    if (target) {
      out.set(target, { ...target, first: d.first, start: d.start });
      continue;
    }
    if (covered[d.last] || stops.has(next.norm)) continue;
    out.set(d as unknown as Match<VaguePayload>, {
      first: d.first,
      last: d.last + 1,
      start: d.start,
      end: next.end,
      payload: { key: `${d.payload} {any}`, category: "subjective", why: VAGUE_LEXICON.degreeWhy },
    });
  }
  return [...out.values()].sort((a, b) => a.first - b.first);
}

function getCueMatcher(): PhraseMatcher<CuePayload> {
  if (cueMatcher) return cueMatcher;
  const m = new PhraseMatcher<CuePayload>({
    isException: (p) => p.category === "PSEUDO",
    priority: (p) => (p.category === "PSEUDO" ? 1 : 0),
  });
  for (const r of TRIGGER_LEXICON.rules) {
    for (const t of r.terms) m.add(t, { key: t, category: r.category, direction: r.direction, terminates: r.terminates === true || r.category === "TERMINATE" });
  }
  cueMatcher = m;
  return m;
}

/* ------------------------------------------------------------------ helpers */

function unitFor(units: readonly Unit[] | undefined, span: Span): string | undefined {
  return units?.find((u) => u.start <= span.start && span.start < u.end)?.id;
}

function withUnit<T extends object>(obj: T, unitId: string | undefined): T & { unitId?: string } {
  return unitId === undefined ? obj : { ...obj, unitId };
}

/** Offsets where a sentence (or unit) starts: a capital there says nothing about names. */
function sentenceStarts(text: string, units?: readonly Unit[]): Set<number> {
  return new Set((units ?? splitSentences(text)).map((s) => s.start));
}

const isCapitalised = (t: Token | undefined): boolean => !!t && t.isWord && /^\p{Lu}/u.test(t.text) && !/^\p{Lu}+$/u.test(t.text);

/**
 * "Modern Bakery", "Clean Cakes Pvt": a capitalised hit next to another capitalised word,
 * neither at a sentence start, is part of a name, not a description.
 */
function looksLikeName(tokens: readonly Token[], m: Match<unknown>, starts: Set<number>, lineStarts: Set<number>): boolean {
  const first = tokens[m.first];
  if (!isCapitalised(first)) return false;
  const atStart = (t: Token): boolean => starts.has(t.start) || lineStarts.has(t.start);
  const prev = tokens[m.first - 1];
  const next = tokens[m.last];
  const prevName = !!prev && isCapitalised(prev) && !atStart(prev) && !(first as Token).newlineBefore;
  const nextName = !!next && isCapitalised(next) && !next.newlineBefore;
  if (atStart(first as Token)) return nextName && !!next && !STOP_CAPS.has(next.norm);
  return prevName || nextName;
}

/** Capitalised words that follow a sentence-initial term without making it a name ("Simple Is Better"). */
const STOP_CAPS = new Set(["and", "or", "but", "is", "are", "the", "a", "an", "to", "for", "with", "please", "pls"]);

function lineStartOffsets(tokens: readonly Token[]): Set<number> {
  const s = new Set<number>();
  tokens.forEach((t, i) => {
    if (i === 0 || t.newlineBefore) s.add(t.start);
  });
  return s;
}

/* ------------------------------------------------------------------ vague terms */

export function scanVague(text: string, units?: readonly Unit[], tokens: readonly Token[] = tokenize(text)): VagueHit[] {
  const starts = sentenceStarts(text, units);
  const lineStarts = lineStartOffsets(tokens);
  const hits: VagueHit[] = [];
  for (const m of applyDegreeWords(tokens, getVagueMatcher().match(tokens))) {
    const cat = m.payload.category;
    if (cat === null) continue;
    if (looksLikeName(tokens, m, starts, lineStarts)) continue;
    const span = { start: m.start, end: m.end };
    hits.push(
      withUnit(
        {
          id: `v${hits.length + 1}`,
          ...span,
          text: text.slice(m.start, m.end),
          key: m.payload.key,
          category: cat,
          why: m.payload.why,
          ask: VAGUE_LEXICON.categories[cat].ask,
          origin: "rule" as const,
        },
        unitFor(units, span),
      ),
    );
  }
  return hits;
}

/** Text between two hits that coordinates them: ", " / " and " / " or " / ", and " / " & " / "/". */
const COORDINATION = /^\s*(?:,\s*(?:and|or)?|and|or|&|\/)\s*$/iu;

/** Group coordinated hits of the same category in the same unit into one flag. */
export function buildFlags(text: string, hits: readonly VagueHit[]): VagueFlag[] {
  const sorted = [...hits].sort((a, b) => a.start - b.start);
  const groups: VagueHit[][] = [];
  for (const h of sorted) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    if (g && last && last.category === h.category && last.unitId === h.unitId && h.start >= last.end && COORDINATION.test(text.slice(last.end, h.start))) {
      g.push(h);
    } else {
      groups.push([h]);
    }
  }
  return groups.map((g, i) => {
    const first = g[0] as VagueHit;
    const last = g[g.length - 1] as VagueHit;
    const info = VAGUE_LEXICON.categories[first.category];
    return withUnit(
      {
        id: `f${i + 1}`,
        start: first.start,
        end: last.end,
        text: text.slice(first.start, last.end),
        category: first.category,
        label: info.label,
        why: g.length === 1 ? first.why : info.why,
        ask: info.ask,
        hits: g,
      },
      first.unitId,
    );
  });
}

/* ------------------------------------------------------------------ context cues */

export function scanCues(text: string, units?: readonly Unit[], tokens: readonly Token[] = tokenize(text)): Cue[] {
  const cues: Cue[] = [];
  for (const m of getCueMatcher().match(tokens)) {
    const { category, direction } = m.payload;
    if (category === "PSEUDO" || direction === "PSEUDO") continue;
    const span = { start: m.start, end: m.end };
    cues.push(
      withUnit(
        {
          id: `c${cues.length + 1}`,
          ...span,
          text: text.slice(m.start, m.end),
          key: m.payload.key,
          category,
          direction,
          effect: TRIGGER_LEXICON.categories[category].effect,
          terminates: m.payload.terminates,
        },
        unitFor(units, span),
      ),
    );
  }
  return cues;
}

/** Both passes over one source, sharing one tokenisation. */
export function scanSource(text: string, units?: readonly Unit[]): ScanResult {
  const tokens = tokenize(text);
  const vague = scanVague(text, units, tokens);
  return { vague, flags: buildFlags(text, vague), cues: scanCues(text, units, tokens) };
}

/* ------------------------------------------------------------------ model flags (F5, model half) */

export type ModelFlagRejection = "unknown_unit" | "not_in_unit" | "already_flagged";

export interface ModelFlagMerge {
  /** Rule hits plus accepted model hits, in text order, ids renumbered. */
  readonly vague: readonly VagueHit[];
  readonly flags: readonly VagueFlag[];
  readonly added: readonly VagueHit[];
  readonly rejected: ReadonlyArray<{ readonly term: ModelVagueTerm; readonly reason: ModelFlagRejection }>;
}

/**
 * Add the model's vague terms to the rule hits. A model term is kept only if its words are
 * found, exactly, inside the unit it cites, and no rule hit already covers them. The rule
 * hit wins any overlap, because its category and reason are tested.
 */
export function mergeModelVagueTerms(
  ctx: { readonly text: string; readonly normalized: NormalizedText; readonly byId: ReadonlyMap<string, Unit> },
  ruleHits: readonly VagueHit[],
  terms: readonly ModelVagueTerm[],
): ModelFlagMerge {
  const all: VagueHit[] = [...ruleHits];
  const added: VagueHit[] = [];
  const rejected: Array<{ term: ModelVagueTerm; reason: ModelFlagRejection }> = [];
  for (const term of terms) {
    const unit = ctx.byId.get(term.unit.trim().toUpperCase());
    if (!unit) {
      rejected.push({ term, reason: "unknown_unit" });
      continue;
    }
    const m = locateQuote(ctx.normalized, term.term);
    const at = m.status === "matched" && m.fragments.length === 1 ? m.occurrences.find((s) => s.start >= unit.start && s.end <= unit.end) : undefined;
    if (!at) {
      rejected.push({ term, reason: "not_in_unit" });
      continue;
    }
    if (all.some((h) => h.start < at.end && at.start < h.end)) {
      rejected.push({ term, reason: "already_flagged" });
      continue;
    }
    const category = VAGUE_CATEGORIES.includes(term.category) ? term.category : "subjective";
    const info = VAGUE_LEXICON.categories[category];
    const hit: VagueHit = {
      id: "",
      start: at.start,
      end: at.end,
      text: ctx.text.slice(at.start, at.end),
      key: term.term,
      category,
      why: info.why,
      ask: info.ask,
      origin: "model",
      unitId: unit.id,
    };
    all.push(hit);
    added.push(hit);
  }
  all.sort((a, b) => a.start - b.start);
  const vague = all.map((h, i) => ({ ...h, id: `v${i + 1}` }));
  return { vague, flags: buildFlags(ctx.text, vague), added: vague.filter((h) => h.origin === "model"), rejected };
}
