/**
 * Interpretation guard: which triggers reach which words (plan 5.3 Step 2, Rule 2).
 *
 * Method: ConText (Harkema et al. 2009; medspaCy), adapted to client messages.
 *   - FORWARD triggers reach from the trigger to the end of the sentence, stopping early at a
 *     terminating term ("but", "except", "and also"), a semicolon or contrast clause, or the next
 *     trigger of the same category (medspaCy: a same-category modifier limits scope).
 *     Sentence-wide reach is the safe default: "Maybe a blog, gallery and shop" hedges all three.
 *   - BACKWARD triggers reach back within their own clause ("A blog is not needed"). The plan
 *     reads hedges "in the same clause", and backward reach is where a sentence-wide scope
 *     would over-reach ("We need a menu page, maybe a blog" must not hedge the menu).
 *     Two extensions keep it safe:
 *       · a trigger that stands alone in its clause reaches into the previous clause
 *         ("online ordering later, not now"; "add a blog, if possible")
 *       · reach continues through short list fragments ("Blog, gallery and shop are not needed")
 *   - BIDIRECTIONAL triggers ("maybe", "later", "if") reach both ways under those rules.
 * Pseudo-triggers ("no later than") were already removed by the scanner (Module 2).
 */
import type { Span } from "../model";
import type { Cue } from "../scan/scan";
import { tokenize, type Token } from "../scan/tokens";
import { splitClauses, type Clause } from "../text/segment";
import type { Sentence } from "../text/sentences";

export interface Scope {
  readonly cue: Cue;
  /** The text the trigger reaches, excluding the trigger itself. */
  readonly ranges: readonly Span[];
}

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "at", "by", "with", "from", "it", "is", "are", "be", "this",
  "that", "as", "so", "do", "just", "too", "also", "please", "pls", "we", "i", "you", "our", "my", "your", "its", "now", "then",
]);
/** Words that make a clause a statement rather than a list fragment. */
const VERBISH = new Set([
  "we", "i", "you", "they", "he", "she", "it", "need", "needs", "want", "wants", "is", "are", "was", "were", "will", "would",
  "should", "must", "can", "could", "have", "has", "add", "make", "build", "create", "send", "provide", "include", "do", "does",
  "let", "keep", "use", "get", "give", "like", "love", "prefer",
]);

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

interface SentenceView {
  readonly sentence: Sentence;
  readonly clauses: readonly Clause[];
  readonly tokens: readonly Token[];
  readonly cues: readonly Cue[];
  /** Offsets where a scope must stop: terminating cues and semicolon/contrast clause starts. */
  readonly stops: readonly Span[];
}

function contentWords(view: SentenceView, from: number, to: number): Token[] {
  return view.tokens.filter(
    (t) => t.isWord && t.start >= from && t.end <= to && !STOPWORDS.has(t.norm) && !view.cues.some((c) => overlaps(c, t)),
  );
}

function isListFragment(view: SentenceView, c: Clause): boolean {
  const words = view.tokens.filter((t) => t.isWord && t.start >= c.start && t.end <= c.end);
  return words.length > 0 && words.length <= 4 && !words.some((w) => VERBISH.has(w.norm)) && !view.cues.some((q) => overlaps(q, c));
}

/**
 * Bare negators ("no", "not", "never", "without") negate the noun phrase after them, not the rest
 * of the sentence (medspaCy's max_scope idea): "no broken link on the gallery" says nothing
 * against the gallery. Their reach stops at the first preposition after a content word.
 */
const BARE_NEGATORS = new Set(["no", "not", "never", "without", "nor", "neither", "none"]);
const PREPOSITIONS = new Set([
  "on", "in", "at", "for", "with", "from", "of", "to", "by", "about", "across", "inside", "under", "over", "during", "within",
  "into", "onto", "near", "through", "after", "before",
]);

function forwardRange(view: SentenceView, cue: Cue): Span {
  let end = view.sentence.end;
  // A terminator right after the trigger modifies it ("might also want", "maybe also"), it does not end it.
  const adjacent = (s: Span): boolean => view.tokens.every((t) => !t.isWord || t.start < cue.end || t.start >= s.start);
  for (const s of view.stops) if (s.start >= cue.end && s.start < end && !(s.end > s.start && adjacent(s))) end = s.start;
  for (const c of view.cues) if (c.category === cue.category && c.start >= cue.end && c.start < end) end = c.start;
  if (cue.category === "NEGATION" && BARE_NEGATORS.has(cue.text.toLowerCase())) {
    let seenContent = false;
    for (const t of view.tokens) {
      if (t.start < cue.end || t.start >= end || !t.isWord) continue;
      if (seenContent && PREPOSITIONS.has(t.norm)) {
        end = t.start;
        break;
      }
      if (!STOPWORDS.has(t.norm)) seenContent = true;
    }
  }
  return { start: cue.end, end };
}

function backwardRange(view: SentenceView, cue: Cue, bidirectional: boolean): Span {
  const { clauses } = view;
  let idx = clauses.findIndex((c) => cue.start >= c.start && cue.start < c.end);
  if (idx < 0) idx = clauses.findIndex((c) => c.start >= cue.start);
  if (idx < 0) return { start: cue.start, end: cue.start };
  let start = (clauses[idx] as Clause).start;

  const clause = clauses[idx] as Clause;
  const aloneBefore = contentWords(view, clause.start, cue.start).length === 0;
  const aloneAfter = contentWords(view, cue.end, clause.end).length === 0;
  const canCross = (c: Clause): boolean => c.boundary === "comma" || c.boundary === "dash" || c.boundary === "paren";
  if (aloneBefore && (!bidirectional || aloneAfter) && idx > 0 && canCross(clause)) {
    idx--;
    start = (clauses[idx] as Clause).start;
  }
  while (idx > 0 && canCross(clauses[idx] as Clause) && isListFragment(view, clauses[idx - 1] as Clause)) {
    idx--;
    start = (clauses[idx] as Clause).start;
  }

  // Never reach back past a terminator or an earlier trigger of the same category.
  for (const s of view.stops) if (s.end <= cue.start && s.end > start) start = s.end;
  for (const c of view.cues) if (c !== cue && c.category === cue.category && c.end <= cue.start && c.end > start) start = c.end;
  return { start, end: cue.start };
}

/** Compute the reach of every trigger in a source. */
export function buildScopes(text: string, sentences: readonly Sentence[], cues: readonly Cue[]): Scope[] {
  const tokens = tokenize(text);
  const scopes: Scope[] = [];
  for (const sentence of sentences) {
    const inSentence = cues.filter((c) => c.start >= sentence.start && c.end <= sentence.end);
    if (inSentence.length === 0) continue;
    const clauses = splitClauses(text, sentence);
    const stops: Span[] = [
      ...inSentence.filter((c) => c.terminates).map((c) => ({ start: c.start, end: c.end })),
      ...clauses.filter((c) => c.boundary === "semicolon" || c.boundary === "marker").map((c) => ({ start: c.start, end: c.start })),
    ];
    const view: SentenceView = {
      sentence,
      clauses,
      tokens: tokens.filter((t) => t.start >= sentence.start && t.end <= sentence.end),
      cues: inSentence,
      stops,
    };
    // A sentence that is only a hedge ("Maybe." "Not sure yet." "Up to you.") answers the
    // sentence before it in the same paragraph: "A shop? Maybe."
    const prev = sentences[sentences.indexOf(sentence) - 1];
    const hedgeOnly =
      prev !== undefined &&
      prev.paragraph === sentence.paragraph &&
      contentWords(view, sentence.start, sentence.end).length === 0 &&
      inSentence.every((c) => c.category === "HEDGE" || c.category === "DEFERRAL" || c.category === "CONDITION");
    for (const cue of inSentence) {
      if (cue.category === "TERMINATE") continue;
      const ranges: Span[] = [];
      if (cue.direction === "FORWARD" || cue.direction === "BIDIRECTIONAL") ranges.push(forwardRange(view, cue));
      if (cue.direction === "BACKWARD" || cue.direction === "BIDIRECTIONAL") ranges.push(backwardRange(view, cue, cue.direction === "BIDIRECTIONAL"));
      if (hedgeOnly && prev) ranges.push({ start: prev.start, end: prev.end });
      scopes.push({ cue, ranges: ranges.filter((r) => r.end > r.start) });
    }
  }
  return scopes;
}

/** Triggers whose reach (or own words) overlap any of the target spans. */
export function coveringCues(scopes: readonly Scope[], targets: readonly Span[]): Cue[] {
  return scopes
    .filter((s) => targets.some((t) => overlaps(s.cue, t) || s.ranges.some((r) => overlaps(r, t))))
    .map((s) => s.cue);
}

/** Is the trigger before or after the target? Used in the one-line reason. */
export function position(cue: Span, targets: readonly Span[]): "before" | "after" | "in" {
  const first = Math.min(...targets.map((t) => t.start));
  const last = Math.max(...targets.map((t) => t.end));
  if (cue.end <= first) return "before";
  if (cue.start >= last) return "after";
  return "in";
}

/** Clause containing a span (for "is this negation itself hedged?"). */
export function clauseOf(text: string, sentences: readonly Sentence[], span: Span): Span | undefined {
  const s = sentences.find((x) => span.start >= x.start && span.start < x.end);
  if (!s) return undefined;
  return splitClauses(text, s).find((c) => span.start >= c.start && span.start < c.end);
}
