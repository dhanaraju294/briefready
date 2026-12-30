/**
 * Text normalisation with an exact map back to the original characters (plan 5.3, Step 1).
 *
 * The request and every quote are normalised the same way:
 *   - Unicode NFKC (full-width letters, ligatures, non-breaking spaces become plain forms)
 *   - curly and typographic quotes become ' or ", dashes become -, … becomes ...
 *   - invisible characters (zero-width space, soft hyphen, BOM, joiners) are dropped
 *   - every run of whitespace becomes one space; a space next to punctuation or a symbol
 *     is dropped ("home , menu" = "home,menu" = "home, menu"); leading and trailing
 *     space is dropped. Spaces between two words are kept, so words never merge.
 *   - lower case
 *
 * For every character of the normalised text we keep the start and end offset of the
 * original characters it came from, so a match in normalised text maps back to an
 * exact span of the original. That span drives the highlight in the source pane.
 *
 * Work is done per grapheme-like cluster (a base character plus its combining marks),
 * so "é" typed as e + combining accent and "é" typed as one character normalise alike,
 * and a span never splits a character in two.
 */

export interface NormalizedText {
  /** The original input, unchanged. */
  readonly original: string;
  /** The normalised text. */
  readonly text: string;
  /** startMap[i]: offset in `original` where the characters behind text[i] begin. */
  readonly startMap: Int32Array;
  /** endMap[i]: offset in `original` just after the characters behind text[i]. */
  readonly endMap: Int32Array;
}

/** Base character followed by combining marks, or a stray run of marks. */
const CLUSTER = /\P{M}\p{M}*|\p{M}+/gu;

/** Characters with no visible width that should never affect matching. */
const INVISIBLE = /^[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]+$/u;

const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032\u2035\u02BC\u02BB\u0060\u00B4\uFF07]/gu;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033\u2036\u00AB\u00BB\u301D\u301E\u301F\uFF02]/gu;
const DASHES = /[\u2010-\u2015\u2212\u2043\uFE58\uFE63\uFF0D]/gu;

/** Punctuation and symbols: already a boundary, so spacing around them carries no meaning. */
const PUNCT_OR_SYMBOL = /^[\p{P}\p{S}]$/u;
const isPunct = (ch: string | undefined): boolean => ch !== undefined && PUNCT_OR_SYMBOL.test(ch);
const WHITESPACE = /^\s$/u;

/** Typographic replacements applied before NFKC (some of these characters decompose oddly under NFKC). */
function foldTypography(cluster: string): string {
  return cluster
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(DASHES, "-");
}

export function normalizeText(original: string): NormalizedText {
  const out: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSpace: { start: number; end: number } | null = null;
  /** Last full code point emitted (out[] holds UTF-16 units, so an emoji is two entries). */
  let lastCp: string | undefined;

  const emit = (ch: string, start: number, end: number): void => {
    for (let k = 0; k < ch.length; k++) {
      out.push(ch[k] as string);
      starts.push(start);
      ends.push(end);
    }
  };

  for (const m of original.matchAll(CLUSTER)) {
    const cluster = m[0];
    const cs = m.index;
    const ce = cs + cluster.length;
    if (INVISIBLE.test(cluster)) continue;

    const folded = foldTypography(cluster).normalize("NFKC");
    for (const cp of folded) {
      if (WHITESPACE.test(cp)) {
        if (out.length === 0) continue; // drop leading space
        if (pendingSpace) pendingSpace = { start: pendingSpace.start, end: ce };
        else pendingSpace = { start: cs, end: ce };
        continue;
      }
      if (INVISIBLE.test(cp)) continue;
      const lower = cp.toLowerCase();
      if (pendingSpace) {
        const first = String.fromCodePoint(lower.codePointAt(0) ?? 32);
        if (!isPunct(first) && !isPunct(lastCp)) {
          emit(" ", pendingSpace.start, pendingSpace.end);
        }
        pendingSpace = null;
      }
      emit(lower, cs, ce);
      lastCp = [...lower].pop();
    }
  }

  return {
    original,
    text: out.join(""),
    startMap: Int32Array.from(starts),
    endMap: Int32Array.from(ends),
  };
}

/** Normalise a short string (a quote, a term) without keeping the map. */
export function normalizeForMatch(s: string): string {
  return normalizeText(s).text;
}

/**
 * Map a range [from, to) of normalised text back to the original.
 * Returns the exact original span covering those normalised characters.
 */
export function toOriginalSpan(n: NormalizedText, from: number, to: number): { start: number; end: number } {
  if (from < 0 || to > n.text.length || from >= to) {
    throw new RangeError(`Invalid normalised range [${from}, ${to}) for length ${n.text.length}`);
  }
  return { start: n.startMap[from] as number, end: n.endMap[to - 1] as number };
}

/** True for letters, digits, combining marks and underscore, in any script. */
export function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(ch);
}

/** The full code point that ends just before UTF-16 index i (handles surrogate pairs). */
export function codePointBefore(s: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const low = s.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = s.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i);
  }
  return s[i - 1];
}

/** The full code point starting at UTF-16 index i. */
export function codePointAt(s: string, i: number): string | undefined {
  if (i >= s.length) return undefined;
  const cp = s.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}
