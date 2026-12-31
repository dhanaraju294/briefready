/**
 * Sentence boundary detection with exact offsets into the original text.
 *
 * Method: the rule-based, conservative approach of pragmatic_segmenter and pySBD, measured
 * against the same benchmark (the English "Golden Rules") plus chat-style client requests.
 * Unlike those tools it never rewrites the text (no placeholder substitution, no cleaning),
 * so every sentence is an exact slice of what the user pasted and highlights stay exact.
 *
 * Principles
 *   - Conservative: when a boundary is ambiguous, do not split. Two sentences in one unit
 *     cost nothing; a sentence cut in half can separate "maybe" from what it hedges.
 *   - A line break always ends a sentence. In chat and e-mail a line break is deliberate
 *     (one idea per line, bullet lists). Text pasted from PDFs is out of scope.
 *   - Parentheticals stay inside their sentence.
 *   - Inline lists ("1. Home 2. Menu 3. Contact", "a. ... b. ...", "• ... • ...") are split
 *     into their items, so each item can be cited on its own.
 */
import { splitParagraphs, trimmed, type TextSegment } from "./segment.js";

export interface Sentence extends TextSegment {
  readonly index: number;
  readonly paragraph: number;
}

/* ------------------------------------------------------------------ word lists */

/** Titles written before a name. Their "." never ends a sentence. */
const PREPOSITIVE = new Set([
  "mr", "mrs", "ms", "mx", "dr", "prof", "st", "mt", "ft", "sr", "rev", "fr", "hon", "gen", "col", "capt", "lt", "sgt",
  "gov", "pres", "sen", "rep", "smt", "shri", "sri", "kum", "er", "adv", "ca",
]);

/**
 * Abbreviations that can also end a sentence. After one of these, a capitalised word starts
 * a new sentence only if it is a typical sentence starter ("etc. We", but "vs. Google").
 */
const ABBREVIATIONS = new Set([
  "co", "corp", "inc", "ltd", "pvt", "llc", "llp", "bros", "jr", "etc", "approx", "appx", "est", "dept", "govt", "univ",
  "vs", "fig", "figs", "ref", "misc", "no", "nos", "n°", "vol", "vols", "pg", "pp", "p", "ph", "tel", "mob", "fax", "ext",
  "rs", "inr", "usd", "ver", "v", "art", "sec", "ch", "min", "max", "avg", "qty", "sq", "kg", "km", "cm", "mm", "hr", "hrs",
  "mins", "yr", "yrs", "mo", "wk", "wks", "dist", "rd", "nr", "opp", "flr", "blk",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
]);

/** Multi-dot abbreviations that never end a sentence. */
const NEVER_ENDS = new Set(["e.g", "i.e", "a.k.a", "viz", "cf", "et al", "eg", "ie"]);

/**
 * Words that typically open a sentence (pragmatic_segmenter's list, extended with words
 * that open sentences in client messages).
 */
const STARTERS = new Set([
  "A", "Also", "Although", "An", "And", "Any", "Are", "As", "Being", "But", "Can", "Could", "Did", "Do", "Does", "Each",
  "Either", "Every", "For", "From", "He", "Hello", "Her", "Here", "Hey", "Hi", "His", "How", "However", "I", "If", "In",
  "Is", "It", "Its", "Just", "Kindly", "Let", "Maybe", "Millions", "More", "Most", "My", "Neither", "No", "Not", "Now",
  "Once", "One", "Only", "Our", "Perhaps", "Please", "Pls", "She", "Since", "So", "Some", "Thank", "Thanks", "That",
  "The", "Their", "Then", "There", "These", "They", "This", "Those", "To", "Unless", "We", "What", "When", "Where",
  "Which", "While", "Who", "Why", "Will", "With", "Would", "Yes", "You", "Your",
]);

/** Names that contain an exclamation mark (pragmatic_segmenter's list). */
const EXCLAMATION_NAMES = new Set(["yahoo", "jeopardy", "joomla", "wham", "oklahoma", "mamma mia"]);

const BULLETS = "•⁃▪◦‣●○■□➢➤►–";
const CLOSERS = `"'”’»)]}`;
const OPENERS = `"'“‘«([{`;

/* ------------------------------------------------------------------ character helpers */

const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/u.test(ch);
const isUpper = (ch: string | undefined): boolean => ch !== undefined && /\p{Lu}/u.test(ch);
const isLower = (ch: string | undefined): boolean => ch !== undefined && /\p{Ll}/u.test(ch);
const isDigit = (ch: string | undefined): boolean => ch !== undefined && /\p{Nd}/u.test(ch);
const isLetter = (ch: string | undefined): boolean => ch !== undefined && /\p{L}/u.test(ch);

interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** The whitespace-delimited token that contains offset i. */
function tokenAt(text: string, i: number, lo: number, hi: number): Token {
  let s = i;
  let e = i;
  while (s > lo && !isSpace(text[s - 1])) s--;
  while (e < hi && !isSpace(text[e])) e++;
  return { start: s, end: e, text: text.slice(s, e) };
}

/** URLs, e-mail addresses and domain names: their inner dots are never boundaries. */
const WEBLIKE = /@|:\/\/|^\(?www\.|^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.(com|in|org|net|co|io|dev|app|ai|uk|us|info|biz|shop|store|online|site|xyz|me|edu|gov)(\/|$|[.,;:!?)]*$)/iu;

/** The abbreviation-like word that ends right before the dot at i: letters, digits, inner dots, °. */
function wordBefore(text: string, i: number, lo: number): string {
  let j = i;
  while (j > lo && /[\p{L}\p{N}.°]/u.test(text[j - 1] as string)) j--;
  while (j < i && !/[\p{L}\p{N}]/u.test(text[j] as string)) j++;
  return text.slice(j, i);
}

/** The first visible character at or after i (skipping whitespace), and where it is. */
function nextVisible(text: string, i: number, hi: number): number {
  while (i < hi && isSpace(text[i])) i++;
  return i;
}

/** The word (letters only) starting at i, skipping opening quotes and brackets. */
function wordAt(text: string, i: number, hi: number): string {
  while (i < hi && OPENERS.includes(text[i] as string)) i++;
  let e = i;
  while (e < hi && isLetter(text[e])) e++;
  return text.slice(i, e);
}

/** The word that ends before offset i (skipping spaces and punctuation), or "". */
function previousWord(text: string, i: number, lo: number): string {
  let e = i;
  while (e > lo && !isLetter(text[e - 1])) e--;
  let s = e;
  while (s > lo && isLetter(text[s - 1])) s--;
  return text.slice(s, e);
}

/* ------------------------------------------------------------------ list markers */

interface Marker {
  readonly start: number;
  /** Offset of the marker's dot, if it has one ("1." / "1.)"). */
  readonly dot: number;
  readonly ordinal: number;
  readonly kind: "number" | "letter";
}

const MARKER_RE = /(?<=^|[\s:;,]|[•⁃▪◦‣●○■□➢➤►])(\d{1,2}|[a-z])(\.\)|\)|\.)(?=\s)/gu;

/**
 * Inline list markers that form a sequence (1, 2, 3 ... or a, b, c ...) on one line.
 * A single "p." or "5." is not a list; two consecutive markers are.
 */
function findListMarkers(text: string, lo: number, hi: number): Marker[] {
  const line = text.slice(lo, hi);
  const found: Marker[] = [];
  for (const m of line.matchAll(MARKER_RE)) {
    const label = m[1] as string;
    const kind = isDigit(label[0]) ? "number" : "letter";
    const ordinal = kind === "number" ? Number(label) : label.charCodeAt(0) - 96;
    const dotAt = (m[2] as string).startsWith(".") ? lo + m.index + label.length : -1;
    found.push({ start: lo + m.index, dot: dotAt, ordinal, kind });
  }
  const keep = new Set<Marker>();
  for (let a = 0; a < found.length; a++) {
    const run: Marker[] = [found[a] as Marker];
    for (let b = a + 1; b < found.length; b++) {
      const last = run[run.length - 1] as Marker;
      const cand = found[b] as Marker;
      if (cand.kind === last.kind && cand.ordinal === last.ordinal + 1) run.push(cand);
    }
    if (run.length >= 2) {
      const first = run[0] as Marker;
      // Letter lists must start at "a"; number lists may continue a numbering (9, 10 ...).
      if (first.kind === "number" || first.ordinal === 1) run.forEach((r) => keep.add(r));
    }
  }
  return found.filter((m) => keep.has(m));
}

/** A list marker at the very start of a line, after an optional bullet: "1. ", "a) ", "• 2.) ". */
function leadingMarkerDot(text: string, lo: number, hi: number): number {
  const m = /^\s*(?:[•⁃▪◦‣●○■□➢➤►*-]\s*)?(?:\d{1,3}|[A-Za-z])(\.\)|\)|\.)\s/u.exec(text.slice(lo, Math.min(hi, lo + 12)));
  if (!m || !m[1]?.startsWith(".")) return -1;
  return lo + m[0].length - m[1].length - 1;
}

/** Balanced (...) and [...] on a line, up to 300 characters. Boundaries inside are ignored. */
function bracketRanges(text: string, lo: number, hi: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const stack: Array<{ ch: string; at: number }> = [];
  for (let i = lo; i < hi; i++) {
    const ch = text[i] as string;
    if (ch === "(" || ch === "[") stack.push({ ch, at: i });
    else if (ch === ")" || ch === "]") {
      const want = ch === ")" ? "(" : "[";
      const top = stack[stack.length - 1];
      if (top && top.ch === want) {
        stack.pop();
        if (i - top.at <= 300 && stack.length === 0) out.push([top.at, i]);
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ boundary rules */

const INTRO_TIME = /^(?:at|by|from|before|after|around|till|until|since|about)\s+\d{1,2}(?:[:.]\d{2})?\s*[ap]\.m$/iu;

interface LineContext {
  readonly text: string;
  readonly lo: number;
  readonly hi: number;
  /** Start of the sentence currently being built. */
  segStart: number;
}

/** Decide whether a single "." at offset i ends a sentence. Returns the cut offset or -1. */
function periodCut(ctx: LineContext, i: number): number {
  const { text, lo, hi } = ctx;
  const after = text[i + 1];

  // "." inside a token: "example.com", "2.5", "a.b@c.in", "Jr.'s" — only "world.Today" splits.
  if (after !== undefined && i + 1 < hi && !isSpace(after) && !CLOSERS.includes(after)) {
    const tok = tokenAt(text, i, lo, hi);
    if (WEBLIKE.test(tok.text)) return -1;
    const left = text.slice(tok.start, i);
    const right = text.slice(i + 1, tok.end);
    const leftOk = /(\p{Ll}{2}|\p{N})$/u.test(left) && !/\./u.test(left.replace(/^[^\p{L}\p{N}]+/u, ""));
    return leftOk && /^\p{Lu}\p{Ll}/u.test(right) ? i + 1 : -1;
  }

  // Take closing quotes and brackets with the sentence: 'go.' / (see p. 5.)
  let j = i + 1;
  while (j < hi && CLOSERS.includes(text[j] as string)) j++;
  const closed = j > i + 1;
  if (j < hi && !isSpace(text[j])) return -1; // ".)," and the like
  const k = nextVisible(text, j, hi);
  if (k >= hi) return j;
  const next = text[k] as string;
  const nextWord = wordAt(text, k, hi);

  if (closed && isLower(next)) return -1; // 'This is great.' she said.

  const tok = tokenAt(text, i, lo, hi);
  if (WEBLIKE.test(tok.text)) return j; // "... at x@y.com. I sent ..."

  const raw = wordBefore(text, i, Math.max(lo, tok.start, ctx.segStart));
  const w = raw.toLowerCase();

  if (NEVER_ENDS.has(w)) return -1;

  // a.m. / p.m.: a boundary before a capital, unless the sentence so far is only "At 5 a.m."
  if (w === "a.m" || w === "p.m") {
    if (!isUpper(next)) return -1;
    return INTRO_TIME.test(text.slice(ctx.segStart, i).trim()) ? -1 : j;
  }

  // Acronyms: U.S. / E.U. / U.S.A. end a sentence only before a typical sentence starter.
  if (/^(\p{L}\.)+\p{L}$/u.test(raw)) return STARTERS.has(nextWord) ? j : -1;

  // Single letters: initials ("Jonas E. Smith") and "p. 55".
  if (/^\p{L}$/u.test(raw)) {
    if (isUpper(raw)) {
      const prevTokEnd = i - raw.length;
      const prev = previousWord(text, prevTokEnd, ctx.segStart);
      const atStart = text.slice(ctx.segStart, prevTokEnd).trim() === "";
      const prevIsCapital = prev.length > 0 && isUpper(prev[0]) && prev !== "I";
      if ((atStart || prevIsCapital) && isUpper(next)) return -1;
    } else if (isDigit(next) || isLower(next)) {
      return -1;
    }
    return j;
  }

  if (PREPOSITIVE.has(w)) return -1;

  if (ABBREVIATIONS.has(w)) {
    if (!isUpper(next)) return -1;
    return STARTERS.has(nextWord) ? j : -1;
  }

  return j;
}

/**
 * A run of dots ("..", "...", "....", ". . .", "…"). A three-dot ellipsis never ends a
 * sentence (Golden Rule 50); four dots (ellipsis plus full stop) do, before a capital.
 */
function dotRunCut(ctx: LineContext, i: number): { cut: number; next: number } {
  const { text, hi } = ctx;
  let r = i;
  let count = 0;
  let spaced = false;
  for (;;) {
    const ch = text[r];
    if (ch === ".") {
      count++;
      r++;
    } else if (ch === "…") {
      count += 3;
      r++;
    } else break;
    if (text[r] === " " && (text[r + 1] === "." || text[r + 1] === "…")) {
      spaced = true;
      r++;
    }
  }
  if (count === 1) return { cut: periodCut(ctx, i), next: i + 1 };

  let j = r;
  while (j < hi && CLOSERS.includes(text[j] as string)) j++;
  const k = nextVisible(text, j, hi);
  if (k >= hi) return { cut: -1, next: r };
  if (j < hi && !isSpace(text[j])) return { cut: -1, next: r }; // "mean...see"

  const next = text[k] as string;
  if (count === 2) return { cut: isLetter(next) || isDigit(next) ? j : -1, next: r };
  if (count === 3 || !isUpper(next)) return { cut: -1, next: r };

  // Four or more dots before a capital.
  const attached = i > ctx.lo && !isSpace(text[i - 1]);
  if (spaced && attached) return { cut: i + 1, next: r }; // "compounds. . . . The" → the ellipsis opens the next one
  return { cut: j, next: r };
}

/** "!" / "?" runs end a sentence, except in names like "Yahoo!" mid-sentence. */
function bangCut(ctx: LineContext, i: number): { cut: number; next: number } {
  const { text, hi } = ctx;
  let r = i;
  while (r < hi && /[!?‽.]/u.test(text[r] as string)) r++;
  let j = r;
  while (j < hi && CLOSERS.includes(text[j] as string)) j++;
  const closed = j > r;
  if (j < hi && !isSpace(text[j])) return { cut: -1, next: r };
  const k = nextVisible(text, j, hi);
  if (k >= hi) return { cut: j, next: r };
  const next = text[k] as string;
  if (closed && isLower(next)) return { cut: -1, next: r };
  if (r - i === 1 && text[i] === "!" && isLower(next)) {
    const prev = previousWord(text, i, ctx.lo).toLowerCase();
    if (EXCLAMATION_NAMES.has(prev)) return { cut: -1, next: r };
  }
  return { cut: j, next: r };
}

/** Sentence end offsets within one line [lo, hi). */
function lineCuts(text: string, lo: number, hi: number): number[] {
  const cuts = new Set<number>();
  const markers = findListMarkers(text, lo, hi);
  const markerDots = new Set<number>(markers.map((m) => m.dot).filter((d) => d >= 0));
  const lead = leadingMarkerDot(text, lo, hi);
  if (lead >= 0) markerDots.add(lead);
  const brackets = bracketRanges(text, lo, hi);
  const insideBrackets = (i: number): boolean => brackets.some(([a, b]) => i > a && i < b);

  // Inline list items and mid-line bullets start new sentences.
  const preset: number[] = [];
  for (const m of markers) {
    let s = m.start;
    let b = s;
    while (b > lo && text[b - 1] === " ") b--;
    if (b > lo && BULLETS.includes(text[b - 1] as string)) s = b - 1;
    if (text.slice(lo, s).trim() !== "") preset.push(s);
  }
  for (let i = lo + 1; i < hi; i++) {
    if ("•⁃▪◦‣●➢➤►".includes(text[i] as string) && isSpace(text[i - 1]) && text.slice(lo, i).trim() !== "") preset.push(i);
  }
  preset.sort((a, b) => a - b);
  preset.forEach((p) => cuts.add(p));

  const ctx: LineContext = { text, lo, hi, segStart: lo };
  let pi = 0;
  let i = lo;
  while (i < hi) {
    while (pi < preset.length && (preset[pi] as number) <= i) ctx.segStart = Math.max(ctx.segStart, preset[pi++] as number);
    const ch = text[i] as string;
    if (ch !== "." && ch !== "…" && ch !== "!" && ch !== "?" && ch !== "‽") {
      i++;
      continue;
    }
    if (insideBrackets(i) || markerDots.has(i)) {
      i++;
      continue;
    }
    const res = ch === "!" || ch === "?" || ch === "‽" ? bangCut(ctx, i) : dotRunCut(ctx, i);
    if (res.cut > lo && res.cut < hi) {
      cuts.add(res.cut);
      ctx.segStart = res.cut;
    }
    i = Math.max(res.next, i + 1);
  }
  return [...cuts].sort((a, b) => a - b);
}

/**
 * Split text into sentences. Paragraphs are split at blank lines, then lines, then
 * sentence boundaries inside each line.
 */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  splitParagraphs(text).forEach((para, p) => {
    for (const line of para.text.matchAll(/[^\n]+/gu)) {
      const lo = para.start + line.index;
      const hi = lo + line[0].length;
      let s = lo;
      for (const cut of [...lineCuts(text, lo, hi), hi]) {
        const seg = trimmed(text, s, cut);
        if (seg) out.push({ ...seg, index: out.length, paragraph: p });
        s = cut;
      }
    }
  });
  return out;
}
