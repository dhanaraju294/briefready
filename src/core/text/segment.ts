/**
 * Paragraph, sentence, clause and word segmentation with offsets into the original text.
 *
 * Client requests are chat messages more often than documents: lower-case sentence starts,
 * one idea per line, bullets, "Rs. 5000", "15 Jan. 2027", "e.g.", URLs and e-mail addresses.
 * The splitter is tuned for that. Every segment keeps exact original offsets so later
 * modules (rule scanner, interpretation guard, highlight) never lose the link to the source.
 */
import type { Span } from "../model";

export interface TextSegment extends Span {
  readonly text: string;
}

export interface Sentence extends TextSegment {
  readonly index: number;
  readonly paragraph: number;
}

export type ClauseBoundary = "start" | "comma" | "semicolon" | "colon" | "dash" | "paren" | "marker";

export interface Clause extends TextSegment {
  readonly sentence: number;
  /** What separated this clause from the previous one. */
  readonly boundary: ClauseBoundary;
  /** The contrast word that opened the clause, when boundary is "marker". */
  readonly marker?: string;
}

export interface Word extends TextSegment {
  /** Lower-case NFKC form for lexicon lookups. */
  readonly norm: string;
}

/** Abbreviations whose final "." never ends a sentence. */
const ABBREVIATIONS = new Set([
  "e.g", "eg", "i.e", "ie", "vs", "viz", "cf", "approx", "appx", "est", "dept", "govt",
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "co", "corp", "inc", "ltd", "pvt", "llc",
  "fig", "ref", "min", "max", "avg", "qty", "nos", "sq", "ft",
]);
/** Abbreviations that are only abbreviations when a number or lower-case word follows. */
const ABBREVIATIONS_BEFORE_NUMBER = new Set([
  "no", "vol", "pg", "p", "pp", "ph", "tel", "mob", "rs", "inr", "usd", "ver", "v", "art", "sec", "ch",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);
const CONTRAST_MARKERS = ["but", "however", "although", "though", "whereas", "otherwise", "instead"] as const;

const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/u.test(ch);
const isUpper = (ch: string | undefined): boolean => ch !== undefined && /\p{Lu}/u.test(ch);
const isLower = (ch: string | undefined): boolean => ch !== undefined && /\p{Ll}/u.test(ch);
const isDigit = (ch: string | undefined): boolean => ch !== undefined && /\p{Nd}/u.test(ch);

function trimmed(text: string, start: number, end: number): TextSegment | null {
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  return start < end ? { start, end, text: text.slice(start, end) } : null;
}

/** Paragraphs are separated by one or more blank lines. */
export function splitParagraphs(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  const re = /\n[ \t\r\f\v\u00A0]*\n\s*/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const seg = trimmed(text, last, m.index);
    if (seg) out.push(seg);
    last = m.index + m[0].length;
  }
  const tail = trimmed(text, last, text.length);
  if (tail) out.push(tail);
  return out;
}

/** The word (letters and inner dots) that ends right before index i. */
function wordBefore(text: string, i: number): string {
  let j = i;
  while (j > 0 && /[\p{L}\p{N}.]/u.test(text[j - 1] as string)) j--;
  return text.slice(j, i).toLowerCase().replace(/^\.+/, "");
}

function nextVisible(text: string, i: number, end: number): string | undefined {
  while (i < end && isSpace(text[i])) i++;
  return i < end ? text[i] : undefined;
}

/** Is the terminator run text[i..j) a real sentence end? */
function endsSentence(text: string, i: number, j: number, lineEnd: number): boolean {
  if (j < lineEnd && !isSpace(text[j])) return false; // "example.com", "2.5", "a.b@c.in"
  const run = text.slice(i, j);
  const next = nextVisible(text, j, lineEnd);
  if (next === undefined) return true;
  if (/^[.…]{2,}|…/u.test(run) && !/[!?]/u.test(run)) return !isLower(next); // "wait... and then"
  if (/[!?]/u.test(run)) return true;
  // A single "." from here on.
  const w = wordBefore(text, i);
  if (ABBREVIATIONS.has(w)) return false;
  if (ABBREVIATIONS_BEFORE_NUMBER.has(w) && (isDigit(next) || isLower(next))) return false;
  if (w === "etc") return isUpper(next);
  if (/^\p{Lu}$/u.test(text.slice(i - 1, i)) && w.length === 1 && isUpper(next)) return false; // initials "J. K."
  return true;
}

/**
 * Split text into sentences. Line breaks always end a sentence: in chat messages and
 * bullet lists each line is its own statement.
 */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const paragraphs = splitParagraphs(text);
  paragraphs.forEach((para, p) => {
    const lineRe = /[^\n]+/gu;
    for (const line of para.text.matchAll(lineRe)) {
      const ls = para.start + line.index;
      const le = ls + line[0].length;
      let s = ls;
      let i = ls;
      while (i < le) {
        const ch = text[i] as string;
        if (ch === "." || ch === "!" || ch === "?" || ch === "…") {
          let j = i;
          while (j < le && /[.!?…]/u.test(text[j] as string)) j++;
          while (j < le && /["'”’)\]»]/u.test(text[j] as string)) j++;
          if (endsSentence(text, i, j, le)) {
            const seg = trimmed(text, s, j);
            if (seg) out.push({ ...seg, index: out.length, paragraph: p });
            s = j;
          }
          i = j;
          continue;
        }
        i++;
      }
      const seg = trimmed(text, s, le);
      if (seg) out.push({ ...seg, index: out.length, paragraph: p });
    }
  });
  return out;
}

/**
 * Split one sentence into clauses at commas (not inside numbers like 8,000),
 * semicolons, colons, spaced or em dashes, parentheses, and contrast words
 * (but, however, although, though, whereas, otherwise, instead).
 *
 * "and"/"or" do not split: in "home, menu and contact pages" they join a list.
 * Conditions ("if", "unless") do not split either: the guard (Module 3) reads
 * the whole sentence for conditions.
 */
export function splitClauses(text: string, sentence: Sentence): Clause[] {
  const out: Clause[] = [];
  let s = sentence.start;
  let boundary: ClauseBoundary = "start";
  let marker: string | undefined;

  const push = (end: number, nextBoundary: ClauseBoundary, nextMarker?: string): void => {
    const seg = trimmed(text, s, end);
    if (seg) {
      out.push(marker ? { ...seg, sentence: sentence.index, boundary, marker } : { ...seg, sentence: sentence.index, boundary });
    }
    boundary = nextBoundary;
    marker = nextMarker;
  };

  const markerRe = new RegExp(`^(?:${CONTRAST_MARKERS.join("|")})(?![\\p{L}\\p{N}])`, "iu");
  let i = sentence.start;
  while (i < sentence.end) {
    const ch = text[i] as string;
    const prev = text[i - 1];
    const next = text[i + 1];
    if (ch === "," && !(isDigit(prev) && isDigit(next))) {
      push(i, "comma");
      s = i + 1;
    } else if (ch === ";") {
      push(i, "semicolon");
      s = i + 1;
    } else if (ch === ":" && !(isDigit(prev) && isDigit(next)) && !(next === "/" )) {
      push(i, "colon"); // not "10:30", not "https://"
      s = i + 1;
    } else if ((ch === "—" || ch === "–" || ch === "-") && (ch === "—" || (isSpace(prev) && isSpace(next)))) {
      push(i, "dash");
      s = i + 1;
    } else if (ch === "(" || ch === ")") {
      push(i, "paren");
      s = i + 1;
    } else if (/\p{L}/u.test(ch) && (i === sentence.start || !/[\p{L}\p{N}'’]/u.test(prev as string))) {
      const m = markerRe.exec(text.slice(i, Math.min(i + 12, sentence.end)));
      if (m && i > sentence.start) {
        const pendingMarker = m[0].toLowerCase();
        push(i, "marker", pendingMarker);
        s = i;
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  push(sentence.end, "start");
  return out;
}

let wordSegmenter: Intl.Segmenter | undefined;

/** Word tokens with offsets, using the platform's Unicode word segmenter. */
export function splitWords(text: string): Word[] {
  wordSegmenter ??= new Intl.Segmenter("en", { granularity: "word" });
  const out: Word[] = [];
  for (const seg of wordSegmenter.segment(text)) {
    if (!seg.isWordLike) continue;
    const norm = seg.segment.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019\u02BC]/gu, "'");
    out.push({ start: seg.index, end: seg.index + seg.segment.length, text: seg.segment, norm });
  }
  return out;
}

/** The sentence that contains an original offset, or undefined. */
export function sentenceAt(sentences: readonly Sentence[], offset: number): Sentence | undefined {
  let lo = 0;
  let hi = sentences.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = sentences[mid] as Sentence;
    if (offset < s.start) hi = mid - 1;
    else if (offset >= s.end) lo = mid + 1;
    else return s;
  }
  return undefined;
}

/** All sentences that overlap a span (a quote can cross a sentence boundary). */
export function sentencesOverlapping(sentences: readonly Sentence[], span: Span): Sentence[] {
  return sentences.filter((s) => s.start < span.end && span.start < s.end);
}
