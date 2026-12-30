/**
 * Quote locator (plan Rule 1 and 5.3 Step 1).
 *
 * A quote counts as found only if, after both sides are normalised the same way,
 * it appears character for character in the request, on whole-word boundaries.
 * There is no fuzzy matching: a paraphrase is not proof.
 *
 * What is tolerated, because it changes no meaning:
 *   - spacing, line breaks, letter case, curly vs straight quotes, dash styles
 *   - wrapping quote marks and leading/trailing punctuation the model adds or drops
 *   - an ellipsis joining exact fragments ("simple ... clean and modern"): every
 *     fragment must itself match exactly; each gives its own span
 *
 * What is rejected:
 *   - any word not in the request, any reworded or reordered phrase
 *   - partial words ("site" inside "website")
 *   - quotes shorter than two characters after trimming
 */
import type { Span } from "../model";
import { LIMITS } from "../contracts";
import { codePointAt, codePointBefore, isWordChar, normalizeForMatch, toOriginalSpan, type NormalizedText } from "./normalize";

export type NotFoundReason =
  | "empty"
  | "too_short"
  | "too_long"
  | "absent"
  | "partial_word"
  | "fragment_absent";

export interface QuoteFound {
  readonly status: "matched";
  /** One span per fragment, in source order. A plain quote has exactly one. */
  readonly spans: readonly Span[];
  /** For a single-fragment quote: every place it occurs. The guard checks each one. */
  readonly occurrences: readonly Span[];
  readonly fragments: readonly string[];
}

export interface QuoteNotFound {
  readonly status: "not_found";
  readonly reason: NotFoundReason;
  /** The fragment that failed, when the quote had several. */
  readonly failedFragment?: string;
  readonly fragments: readonly string[];
}

export type QuoteMatch = QuoteFound | QuoteNotFound;

const LEADING_JUNK = /^[\s"'([{<*•·\-–—_~]+/u;
const TRAILING_JUNK = /[\s"'.,;:!?)\]}>*•·\-–—_~]+$/u;
const ELLIPSIS = /\s*\.{3,}\s*/u;

/** Normalise a quote and strip wrapping quote marks and edge punctuation. */
export function cleanQuote(quote: string): string {
  return normalizeForMatch(quote).replace(LEADING_JUNK, "").replace(TRAILING_JUNK, "");
}

function findAll(source: NormalizedText, needle: string): { whole: number[]; partial: number } {
  const hay = source.text;
  const whole: number[] = [];
  let partial = 0;
  const checkStart = isWordChar(codePointAt(needle, 0));
  const checkEnd = isWordChar(codePointBefore(needle, needle.length));
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i === -1) break;
    const okStart = !checkStart || !isWordChar(codePointBefore(hay, i));
    const okEnd = !checkEnd || !isWordChar(codePointAt(hay, i + needle.length));
    if (okStart && okEnd) whole.push(i);
    else partial++;
    from = i + 1;
  }
  return { whole, partial };
}

function spanOf(source: NormalizedText, at: number, len: number): Span {
  return toOriginalSpan(source, at, at + len);
}

/**
 * Locate a quote in a normalised source.
 * Pass the same NormalizedText for every quote from one request; normalisation runs once.
 */
export function locateQuote(source: NormalizedText, quote: string): QuoteMatch {
  if (quote.trim().length === 0) return { status: "not_found", reason: "empty", fragments: [] };
  if (quote.length > LIMITS.maxQuoteChars) return { status: "not_found", reason: "too_long", fragments: [] };

  const cleaned = cleanQuote(quote);
  if (cleaned.length < LIMITS.minQuoteChars) {
    return { status: "not_found", reason: "too_short", fragments: cleaned ? [cleaned] : [] };
  }

  // 1. Try the whole quote first (a source may itself contain "...").
  const direct = findAll(source, cleaned);
  if (direct.whole.length > 0) {
    const occurrences = direct.whole.map((at) => spanOf(source, at, cleaned.length));
    return { status: "matched", spans: [occurrences[0] as Span], occurrences, fragments: [cleaned] };
  }

  // 2. Ellipsis-joined fragments: each must match exactly.
  const fragments = cleaned
    .split(ELLIPSIS)
    .map((f) => f.replace(LEADING_JUNK, "").replace(TRAILING_JUNK, ""))
    .filter((f) => f.length > 0);
  if (fragments.length > 1) {
    const spans: Span[] = [];
    let cursor = 0;
    for (const frag of fragments) {
      if (frag.length < LIMITS.minQuoteChars) {
        return { status: "not_found", reason: "fragment_absent", failedFragment: frag, fragments };
      }
      const found = findAll(source, frag);
      if (found.whole.length === 0) {
        return { status: "not_found", reason: "fragment_absent", failedFragment: frag, fragments };
      }
      // Prefer the first occurrence after the previous fragment, so spans follow the source order.
      const at = found.whole.find((i) => i >= cursor) ?? (found.whole[0] as number);
      spans.push(spanOf(source, at, frag.length));
      cursor = at + frag.length;
    }
    spans.sort((a, b) => a.start - b.start);
    return { status: "matched", spans, occurrences: spans, fragments };
  }

  return { status: "not_found", reason: direct.partial > 0 ? "partial_word" : "absent", fragments: [cleaned] };
}

/** Human-readable reason for the "Could not verify" list. */
export function describeNotFound(m: QuoteNotFound): string {
  switch (m.reason) {
    case "empty":
      return "No quote was given.";
    case "too_short":
      return "The quote is too short to prove anything.";
    case "too_long":
      return `The quote is longer than ${LIMITS.maxQuoteChars} characters.`;
    case "partial_word":
      return "These letters appear only inside a longer word, not as the client's own words.";
    case "fragment_absent":
      return `Part of the quote ("${m.failedFragment ?? ""}") is not in the request.`;
    case "absent":
      return "These words are not in the request.";
  }
}
