/**
 * Support check: does the client's text back up what the point says? (plan 5.3 Step 2,
 * "added detail"; redesign part 6).
 *
 * Attribution checkers usually run a second model (NLI) to ask "does the source entail the
 * claim?". BriefReady uses a deterministic, conservative version instead, at no cost:
 *   1. Details must be in the client's words: every number, amount, date, month, e-mail,
 *      web address and name in the point must appear in the cited text, compared in canonical
 *      form ("₹50k" = "Rs. 50,000" = 50000; "15 Jan" = "15 January"; "15/01" is day first,
 *      the Indian convention). "5 pages" from "a few pages" fails; so does a year the client
 *      never wrote.
 *   2. The point must be about the cited words: at least one content word of the point must
 *      appear in them (compared by a light stem). This catches a citation of the wrong unit.
 */
import { tokenize } from "../scan/tokens";

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
const MULTIPLIERS: Record<string, number> = { k: 1e3, thousand: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7, million: 1e6 };

/** Words in a point that are labels, not claims ("Deadline: 15 January"). */
const LABEL_WORDS = new Set([
  "deliverable", "deliverables", "page", "pages", "feature", "features", "deadline", "date", "dates", "requested", "budget",
  "platform", "hosting", "content", "style", "visual", "timeline", "responsibility", "responsibilities", "constraint",
  "constraints", "exclusion", "excluded", "scope", "out", "acceptance", "done", "definition", "other", "client", "client's",
  "supplied", "provided", "by", "for", "now", "future", "item", "items", "point", "requirement", "requirements", "wants",
  "needs", "wanted", "needed", "requires", "required", "asked", "asks", "rs", "inr", "rupee", "rupees", "usd", "dollars",
]);
const STOP = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "with", "from", "our", "my", "your", "we", "i", "you", "it",
  "is", "are", "be", "will", "should", "would", "can", "could", "please", "this", "that", "these", "those", "as", "so", "do",
  "does", "need", "want", "also", "just", "very", "some", "it's", "its", "their", "they", "them", "has", "have", "not", "no",
  "all", "any", "via", "using", "use", "per", "who", "what", "which", "into", "than", "then",
]);

/** A light stemmer: plural and -ing/-ed endings, enough to match "photos"/"photo", "ordering"/"order". */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/'s$/u, "");
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

function sameStem(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 4 && l.startsWith(s);
}

const LABEL_STEMS = new Set([...LABEL_WORDS].map((w) => stem(w)));
const isLabel = (w: string): boolean => LABEL_WORDS.has(w) || LABEL_STEMS.has(stem(w));

export interface Details {
  readonly numbers: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  /** E-mails and web addresses, lower case. */
  readonly addresses: ReadonlySet<string>;
  readonly stems: readonly string[];
}

const ADDRESS = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}|(?:https?:\/\/)?(?:www\.)?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|in|org|net|co|io|dev|app|ai|shop|store|site)(?:\/[^\s]*)?/giu;

/** Numbers, months, addresses and word stems in a text. */
export function details(text: string): Details {
  const numbers = new Set<number>();
  const months = new Set<number>();
  const addresses = new Set<string>();
  for (const m of text.matchAll(ADDRESS)) addresses.add(m[0].toLowerCase().replace(/[.,;:!?)]+$/u, "").replace(/^https?:\/\/(www\.)?|^www\./u, ""));

  // Numeric dates: 15/01/2027, 15-01-27, 15.01.2027 (day first, the Indian convention).
  for (const m of text.matchAll(/\b(\d{1,2})([/-])(\d{1,2})(?:\2(\d{2,4}))?\b|\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/gu)) {
    const d = Number(m[1] ?? m[5]);
    const mo = Number(m[3] ?? m[6]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) months.add(mo);
  }

  const toks = tokenize(text);
  const stems: string[] = [];
  toks.forEach((t, i) => {
    if (!t.isWord) return;
    const n = t.norm;
    const nearNumber = !!toks[i - 1]?.isNumber || !!toks[i + 1]?.isNumber;
    if (MONTHS[n] !== undefined && (n !== "may" || nearNumber)) {
      months.add(MONTHS[n] as number);
      return;
    }
    const num = /^(\d+(?:,\d+)*(?:\.\d+)?)(st|nd|rd|th|k|l|cr|am|pm)?$/u.exec(n);
    if (num) {
      let v = Number((num[1] as string).replace(/,/gu, ""));
      const suffix = num[2];
      const nextTok = toks[i + 1];
      const mult = suffix && MULTIPLIERS[suffix] ? MULTIPLIERS[suffix] : nextTok?.isWord && MULTIPLIERS[nextTok.norm] ? MULTIPLIERS[nextTok.norm] : 1;
      v *= mult as number;
      numbers.add(v);
      return;
    }
    if (NUMBER_WORDS[n] !== undefined) {
      numbers.add(NUMBER_WORDS[n] as number);
      return;
    }
    // Numeric dates are single segments in some locales ("15/01/2027" → 15, 01, 2027).
    if (/^\d+(?:[/.-]\d+)+$/u.test(n)) {
      for (const part of n.split(/[/.-]/u)) numbers.add(Number(part));
      return;
    }
    if (!STOP.has(n)) stems.push(stem(n));
  });
  return { numbers, months, addresses, stems };
}

/** Capitalised words in the point that are not label words: candidate names ("Razorpay", "Vizag"). */
function names(value: string): string[] {
  const toks = tokenize(value).filter((t) => t.isWord);
  return toks
    .filter((t, i) => i > 0 && /^\p{Lu}/u.test(t.text) && !isLabel(t.norm) && !STOP.has(t.norm) && MONTHS[t.norm] === undefined)
    .map((t) => t.text);
}

export interface SupportResult {
  readonly ok: boolean;
  /** Details in the point that the cited text does not contain, as written in the point. */
  readonly added: readonly string[];
  /** True when the point shares no content word with the cited text. */
  readonly unrelated: boolean;
}

const fmt = (n: number): string => String(n);

/**
 * Check a point against the client's words.
 * @param value   the point as stated ("Requested date: 15 January")
 * @param strict  text for numbers, dates and addresses: the cited phrase when precise, else the units
 * @param context text for names and topic overlap: the cited units
 */
export function checkSupport(value: string, strict: string, context: string): SupportResult {
  const v = details(value);
  const s = details(strict);
  const c = details(context);
  const added: string[] = [];

  for (const n of v.numbers) if (!s.numbers.has(n)) added.push(fmt(n));
  for (const m of v.months) if (!s.months.has(m)) added.push(Object.keys(MONTHS).find((k) => MONTHS[k] === m && k.length > 3) ?? `month ${m}`);
  for (const a of v.addresses) if (![...s.addresses, ...c.addresses].some((x) => x === a)) added.push(a);
  for (const n of names(value)) {
    const st = stem(n);
    if (!c.stems.some((x) => sameStem(x, st))) added.push(n);
  }

  const claim = v.stems.filter((x) => !LABEL_STEMS.has(x) && x.length >= 3);
  const hasNumbersOrDates = v.numbers.size > 0 || v.months.size > 0;
  const unrelated = claim.length > 0 && !claim.some((x) => c.stems.some((y) => sameStem(x, y))) && !(hasNumbersOrDates && added.length === 0);

  const unique = [...new Set(added)];
  return { ok: unique.length === 0 && !unrelated, added: unique, unrelated };
}

/**
 * The words of a point inside the cited spans ("menu" in "We need a menu page, maybe a blog").
 * The guard judges these words, not the whole citation, so a hedge on one item of a sentence
 * does not spill onto another. Falls back to the cited spans when none of the point's words
 * are there (a citation of the trigger itself, e.g. "not now").
 */
export function focusSpans(value: string, text: string, cited: readonly { start: number; end: number }[]): { start: number; end: number }[] {
  const want = tokenize(value)
    .filter((t) => (t.isWord || t.isNumber) && !STOP.has(t.norm) && !isLabel(t.norm))
    .map((t) => (t.isNumber ? t.norm : stem(t.norm)));
  if (want.length === 0) return [...cited];
  const out: { start: number; end: number }[] = [];
  for (const span of cited) {
    for (const t of tokenize(text.slice(span.start, span.end))) {
      if (!t.isWord && !t.isNumber) continue;
      const key = t.isNumber ? t.norm : stem(t.norm);
      if (want.some((w) => w === key || (!t.isNumber && sameStem(w, key)))) out.push({ start: span.start + t.start, end: span.start + t.end });
    }
  }
  return out.length > 0 ? out : [...cited];
}

/**
 * Rule 5 for the brief: does a point's wording use only the client's words?
 *
 * The support check above allows a paraphrase that shares one content word with the cited text.
 * The brief is stricter (extractive): every content word, number, month and address in the point
 * must come from the client's text (or be a label word such as "Deadline" or "page"), otherwise
 * the brief shows the client's own quote instead of the reviewer's wording.
 *
 * @param value   the point as stated
 * @param context the client's words the point cites (its units)
 * @param allowed extra words the template itself may use ("page", "screen")
 */
export function clientWordsOnly(value: string, context: string, allowed: readonly string[] = []): { readonly ok: boolean; readonly extra: readonly string[] } {
  const v = details(value);
  const c = details(context);
  const ok = new Set(allowed.map((w) => stem(w)));
  const extra: string[] = [];
  for (const n of v.numbers) if (!c.numbers.has(n)) extra.push(fmt(n));
  for (const m of v.months) if (!c.months.has(m)) extra.push(`month ${m}`);
  for (const a of v.addresses) if (!c.addresses.has(a)) extra.push(a);
  for (const t of tokenize(value)) {
    if (!t.isWord || STOP.has(t.norm) || MONTHS[t.norm] !== undefined || /\d/u.test(t.norm)) continue;
    const s = stem(t.norm);
    if (LABEL_WORDS.has(t.norm) || LABEL_STEMS.has(s) || ok.has(s)) continue;
    if (!c.stems.some((x) => sameStem(x, s))) extra.push(t.norm);
  }
  const unique = [...new Set(extra)];
  return { ok: unique.length === 0, extra: unique };
}
