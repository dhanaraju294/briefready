/**
 * Tokens for lexicon matching: words and punctuation with exact offsets.
 *
 * Words come from the platform's Unicode word segmenter (UAX #29), so "don't", "e.g",
 * "8,000" and "2.5" stay whole. Punctuation is kept as tokens, so a phrase never matches
 * across a full stop or comma ("user. Friendly" is not "user friendly"), and patterns can
 * name punctuation when they need it ("no ," is the interjection, not a negation).
 *
 * A hyphen between two words with no spaces ("user-friendly", "e-commerce") is dropped,
 * so "user-friendly" and "user friendly" are the same token sequence.
 */
import type { Span } from "../model";

export interface Token extends Span {
  readonly text: string;
  /** Lower case, NFKC, straight apostrophes. */
  readonly norm: string;
  readonly isWord: boolean;
  readonly isNumber: boolean;
  /** A line break sits between this token and the previous one. */
  readonly newlineBefore: boolean;
}

const NUMBER_WORDS = new Set([
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen", "twenty",
  "thirty", "forty", "fifty", "hundred", "thousand", "lakh", "lakhs", "crore", "crores",
]);
const NUMERIC = /^\d+(?:[.,]\d+)*(?:k|l|cr|lakh|lakhs|crore|crores|%)?$/u;
const HYPHENS = new Set(["-", "‐", "‑"]);

let segmenter: Intl.Segmenter | undefined;

export function normToken(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019\u02BC\u0060\u00B4]/gu, "'");
}

export function tokenize(text: string): Token[] {
  segmenter ??= new Intl.Segmenter("en", { granularity: "word" });
  const raw: Array<{ start: number; text: string; isWord: boolean }> = [];
  for (const seg of segmenter.segment(text)) {
    if (/^\s+$/u.test(seg.segment)) continue;
    raw.push({ start: seg.index, text: seg.segment, isWord: seg.isWordLike === true });
  }
  const out: Token[] = [];
  let prevEnd = 0;
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k] as (typeof raw)[number];
    const end = r.start + r.text.length;
    if (HYPHENS.has(r.text)) {
      const a = raw[k - 1];
      const b = raw[k + 1];
      if (a?.isWord && b?.isWord && a.start + a.text.length === r.start && end === b.start) {
        continue; // intra-word hyphen
      }
    }
    const norm = normToken(r.text);
    out.push({
      start: r.start,
      end,
      text: r.text,
      norm,
      isWord: r.isWord,
      isNumber: r.isWord && (NUMERIC.test(norm) || NUMBER_WORDS.has(norm)),
      newlineBefore: text.slice(prevEnd, r.start).includes("\n"),
    });
    prevEnd = end;
  }
  return out;
}
