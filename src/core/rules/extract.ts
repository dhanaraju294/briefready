/**
 * Rule-based extractor (plan F12 and F3 without AI; REVIEW_DESIGN part 10).
 *
 * Local-only mode, and the fallback when the AI call fails, run this instead of the model.
 * It returns exactly the model's schema (`ModelReview`), so the verifier, coverage, questions
 * and brief run unchanged. The verifier checks the rules' points the same way it checks the
 * model's: the rules propose, the verifier decides.
 *
 * Cascaded token patterns, in the manner of spaCy's EntityRuler/Matcher and GATE JAPE grammars:
 *   1. deliverables   "a website for our bakery", "redesign our existing WordPress site"
 *   2. page lists     "home, menu and contact pages", "pages: home, about", "website with a menu, …"
 *                     one point per item, so a hedge on one item does not touch the others
 *   3. features       a lexicon plus open patterns ("{any} button", "{any} form"), with a
 *                     complement ("search by location and price", "donations through Razorpay")
 *   4. user abilities "customers should be able to order cakes online"
 *   5. responsibilities "My nephew will send the photos", "… is responsible for hosting"
 *   6. dates          Duckling-style patterns: "by 15 January", "15/01/2027", "in 3 weeks",
 *                     "end of month", "before Diwali", with the deadline verb ("finish by …")
 *   7. budget         "Budget is ₹50k", "Rs. 30,000", "1.5 lakhs"
 *   8. constraints    platform, hosting and quality clauses ("we already have a domain on GoDaddy")
 *   9. acceptance     "We will approve once all pages work on mobile"
 *  10. content        "our logo is ready", "Contact page should show phone and map"
 *  11. style          subjective look-and-feel words and references ("clean and modern, like the
 *                     Starbucks site"), always proposed as Unclear
 *  12. exclusions     a feature reached by a negation becomes an exclusion; a temporal negation
 *                     with a hedge ("Maybe online ordering later, not now") gives both points
 *
 * Text with no deliverable, page, feature or request gets projectType "not_a_request" and no
 * points: "No project request found", invent nothing.
 */
import { detectSensitive } from "../privacy/detect";
import { z } from "zod";
import { LIMITS, makeModelReview, type ModelItem, type ModelReview } from "../contracts";
import type { Span, Topic } from "../model";
import { StemMatcher } from "../gaps/knowledge";
import { detectProjectType } from "../gaps/coverage";
import extractJson from "../lexicon/extract.json";
import { tokenize, type Token } from "../scan/tokens";
import { splitClauses, type Clause } from "../text/segment";
import type { Sentence } from "../text/sentences";
import { unitsOverlapping } from "../text/units";
import { coveringCues } from "../verify/guard";
import { stem } from "../verify/support";
import type { SourceAnalysis } from "../verify/verify";
import type { Cue } from "../scan/scan";

/* ------------------------------------------------------------------ lexicon */

const Terms = z.array(z.string().trim().min(1).max(60)).min(1);
export const ExtractLexiconSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string().min(1),
  requestVerbs: Terms,
  deliverables: Terms,
  redesignVerbs: Terms,
  pages: Terms,
  pageNouns: Terms,
  listIntro: Terms,
  features: Terms,
  complementPreps: Terms,
  actors: Terms,
  actorVerbs: Terms,
  abilityWords: Terms,
  enablers: Terms,
  responsibilityVerbs: Terms,
  responsibilityPhrases: Terms,
  deadlineVerbs: Terms,
  festivals: Terms,
  platforms: Terms,
  qualities: Terms,
  acceptance: Terms,
  contentNouns: Terms,
  contentReady: Terms,
  displayVerbs: Terms,
  styleWords: Terms,
  styleReference: Terms,
  referenceNouns: Terms,
  staffActors: Terms,
  trailingFillers: Terms,
  injectionMarkers: Terms,
});
export type ExtractLexicon = z.infer<typeof ExtractLexiconSchema>;
export const EXTRACT_LEXICON: ExtractLexicon = ExtractLexiconSchema.parse(extractJson);

type Kind = "inject" | "request" | "deliverable" | "redesign" | "page" | "pageNoun" | "feature" | "platform" | "quality" | "acceptance" | "content" | "ready" | "festival" | "styleRef" | "respPhrase";

interface Lex {
  readonly matcher: StemMatcher<Kind>;
  readonly pages: StemMatcher<true>;
  readonly features: StemMatcher<true>;
  readonly stems: Readonly<Record<"actors" | "actorVerbs" | "abilityWords" | "enablers" | "responsibilityVerbs" | "deadlineVerbs" | "complementPreps" | "styleWords" | "referenceNouns" | "displayVerbs" | "pageNouns" | "listIntro" | "staffActors", ReadonlySet<string>>>;
  readonly fillers: ReadonlySet<string>;
}

let lex: Lex | undefined;
function lexicon(): Lex {
  if (lex) return lex;
  const L = EXTRACT_LEXICON;
  const matcher = new StemMatcher<Kind>();
  const add = (terms: readonly string[], k: Kind) => terms.forEach((t) => matcher.add(t, k));
  add(L.requestVerbs, "request");
  add(L.deliverables, "deliverable");
  add(L.platforms, "platform");
  add(L.qualities, "quality");
  add(L.acceptance, "acceptance");
  add(L.contentReady, "ready");
  add(L.festivals, "festival");
  add(L.styleReference, "styleRef");
  add(L.responsibilityPhrases, "respPhrase");
  add(L.injectionMarkers, "inject");
  const pages = new StemMatcher<true>();
  L.pages.forEach((t) => pages.add(t, true));
  const features = new StemMatcher<true>();
  L.features.forEach((t) => features.add(t, true));
  const set = (terms: readonly string[]) => new Set(terms.map((t) => stem(t)));
  lex = {
    matcher,
    pages,
    features,
    stems: {
      actors: set(L.actors),
      actorVerbs: set(L.actorVerbs),
      abilityWords: new Set(L.abilityWords),
      enablers: new Set(L.enablers),
      responsibilityVerbs: set(L.responsibilityVerbs),
      deadlineVerbs: set(L.deadlineVerbs),
      complementPreps: new Set(L.complementPreps),
      styleWords: new Set(L.styleWords),
      referenceNouns: set(L.referenceNouns),
      displayVerbs: set(L.displayVerbs),
      pageNouns: set(L.pageNouns),
      listIntro: new Set(L.listIntro),
      staffActors: set(L.staffActors),
    },
    fillers: new Set(L.trailingFillers.map((t) => t.toLowerCase())),
  };
  return lex;
}

/* ------------------------------------------------------------------ text helpers */

const DETERMINERS = new Set(["a", "an", "the", "our", "my", "your", "their", "his", "her", "its", "some", "also", "and", "plus", "with", "any", "this", "that", "these", "those", "one", "just", "only", "maybe", "perhaps", "possibly"]);
const LEAD_CONJ = new Set(["and", "also", "but", "so", "plus", "then", "or", "please", "pls", "hi", "hello", "ok", "okay"]);
const MODALS = new Set(["will", "shall", "would", "can", "could", "should", "must", "'ll", "will be", "going"]);
const SUBJECT_STARTS = new Set(["i", "we", "you", "they", "he", "she", "my", "our", "your", "their", "his", "her", "the", "a", "an", "client", "us"]);
const STOPWORDS = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "with", "our", "my", "your", "we", "i", "you", "it", "is", "are", "be", "this", "that"]);

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;
const inside = (a: Span, b: Span): boolean => a.start >= b.start && a.end <= b.end;

interface Ctx {
  readonly text: string;
  readonly tokens: readonly Token[];
  readonly a: SourceAnalysis;
  readonly sentences: readonly Sentence[];
  readonly clauses: ReadonlyMap<number, readonly Clause[]>;
}

function tokensIn(ctx: Ctx, span: Span): Token[] {
  return ctx.tokens.filter((t) => t.start >= span.start && t.end <= span.end);
}

function sentenceOf(ctx: Ctx, at: number): Sentence | undefined {
  return ctx.sentences.find((s) => at >= s.start && at < s.end);
}

function clauseOf(ctx: Ctx, at: number): Clause | undefined {
  const s = sentenceOf(ctx, at);
  return s ? ctx.clauses.get(s.index)?.find((c) => at >= c.start && at < c.end) : undefined;
}

/** Trim leading conjunctions/greetings and trailing punctuation from a span. */
function tidy(ctx: Ctx, span: Span, dropDeterminers = false): Span | null {
  const toks = tokensIn(ctx, span).filter((t) => t.isWord);
  let i = 0;
  while (i < toks.length && (LEAD_CONJ.has((toks[i] as Token).norm) || (dropDeterminers && DETERMINERS.has((toks[i] as Token).norm)))) i++;
  let j = toks.length - 1;
  const fillers = lexicon().fillers;
  while (j > i) {
    const two = j > i + 1 ? `${(toks[j - 1] as Token).norm} ${(toks[j] as Token).norm}` : "";
    if (two && fillers.has(two)) j -= 2;
    else if (fillers.has((toks[j] as Token).norm)) j -= 1;
    else break;
  }
  const first = toks[i];
  const last = toks[j];
  if (!first || !last || first.start >= last.end) return null;
  return { start: first.start, end: last.end };
}

function wordCount(ctx: Ctx, span: Span): number {
  return tokensIn(ctx, span).filter((t) => t.isWord).length;
}

/** Extend a span right over a complement ("for our bakery", "by location and price"), within its clause. */
function withComplement(ctx: Ctx, span: Span, maxWords = 6): Span {
  const L = lexicon();
  const clause = clauseOf(ctx, span.start);
  if (!clause) return span;
  const after = ctx.tokens.filter((t) => t.start >= span.end && t.end <= clause.end);
  const firstWord = after.find((t) => t.isWord);
  // Only adjacent words: punctuation between the span and the preposition ends it.
  if (!firstWord || !L.stems.complementPreps.has(firstWord.norm)) return span;
  if (ctx.text.slice(span.end, firstWord.start).trim() !== "") return span;
  let end = firstWord.end;
  let words = 0;
  for (const t of after.slice(after.indexOf(firstWord) + 1)) {
    if (!t.isWord) {
      if (/[,;:()—–!?.]/u.test(t.text)) break;
      continue;
    }
    if (words >= maxWords || ctx.a.scan.cues.some((c) => overlaps(c, t))) break;
    if (words > 0 && ["with", "and", "but", "so", "which", "that", "where"].includes(t.norm)) break;
    end = t.end;
    words++;
  }
  return words > 0 ? { start: span.start, end } : span;
}

/* ------------------------------------------------------------------ drafts */

interface Draft {
  readonly topic: Topic;
  readonly value: string;
  readonly span: Span;
  readonly label: "confirmed" | "unclear";
  readonly reason: string;
  /** Lower is kept first when the cap is reached. */
  readonly order: number;
}

const ORDER: Record<Topic, number> = { deliverable: 0, page: 1, feature: 2, exclusion: 3, date: 4, responsibility: 5, content: 6, constraint: 7, acceptance: 8, style: 9, other: 10 };

function draft(ctx: Ctx, topic: Topic, value: string, span: Span, label: "confirmed" | "unclear" = "confirmed", reason = ""): Draft {
  const v = value.replace(/\s+/gu, " ").trim();
  const clipped = v.length > LIMITS.maxValueChars ? `${v.slice(0, LIMITS.maxValueChars - 1).replace(/\s+\S*$/u, "")}…` : v;
  void ctx;
  return { topic, value: clipped, span, label, reason, order: ORDER[topic] };
}

/* ------------------------------------------------------------------ 1. deliverables */

function deliverables(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[], requestSentences: ReadonlySet<number>): Draft[] {
  const out: Draft[] = [];
  const families = new Set<string>();
  const L = lexicon();
  for (const h of hits.filter((x) => x.payload === "deliverable")) {
    const s = sentenceOf(ctx, h.start);
    if (!s) continue;
    const before = ctx.tokens.filter((t) => t.isWord && t.end <= h.start && t.start >= s.start);
    const prev3 = before.slice(-3).map((t) => t.norm);
    if (prev3.includes("like") || prev3.includes("similar")) continue; // "like the Starbucks site": a reference, not a deliverable
    const owned = ["our", "my", "existing"].includes(prev3.at(-1) ?? "");
    if (owned && hits.some((x) => x.payload === "ready" && x.start >= s.start && x.end <= s.end)) continue;
    const isFragmentStart = before.filter((t) => !DETERMINERS.has(t.norm) && !LEAD_CONJ.has(t.norm)).length <= 2;
    if (!requestSentences.has(s.index) && !isFragmentStart) continue;

    // "a single page … with event schedule and sponsor logos": a component, not a second deliverable.
    if (out.some((d) => d.span.start >= s.start && d.span.end <= h.start && /\bwith\b|:/iu.test(ctx.text.slice(d.span.start, h.start)))) continue;
    const surface = stem(ctx.text.slice(h.start, h.end).toLowerCase().replace(/[^a-z ]/gu, "").split(" ").at(-1) ?? "");
    const family = ["app", "application"].includes(surface) ? "app" : ["store", "shop"].includes(surface) ? "store" : ["site", "websit", "website", "portal", "pag", "page", "microsit", "pager"].includes(surface) ? "site" : surface;
    if (families.has(family)) continue;
    families.add(family);

    // Redesign verbs or modifiers before the noun ("redesign our existing WordPress site", "a Shopify store").
    let start = h.start;
    const clause = clauseOf(ctx, h.start);
    const lead = before.filter((t) => clause && t.start >= clause.start).slice(-5);
    const verbIdx = lead.findIndex((t) => EXTRACT_LEXICON.redesignVerbs.includes(t.norm));
    if (verbIdx >= 0) start = (lead[verbIdx] as Token).start;
    else {
      // keep proper-noun / platform modifiers directly before the noun ("Shopify store", "Real estate website")
      for (let i = lead.length - 1; i >= 0; i--) {
        const t = lead[i] as Token;
        if (DETERMINERS.has(t.norm) || STOPWORDS.has(t.norm) || L.stems.styleWords.has(t.norm) || ctx.a.scan.vague.some((v) => overlaps(v, t))) break;
        if (L.stems.abilityWords.has(t.norm) || EXTRACT_LEXICON.requestVerbs.includes(t.norm)) break;
        if (ctx.text.slice(t.end, start).trim() !== "") break;
        start = t.start;
      }
    }
    const span = withComplement(ctx, { start, end: h.end }, 5);
    out.push(draft(ctx, "deliverable", cap(ctx.text.slice(span.start, span.end)), span));
  }
  // "Want to start selling my paintings online": the deliverable is named by what it does, not by a noun.
  if (out.length === 0) {
    for (const m of ctx.text.matchAll(SELL_ONLINE)) {
      const span = { start: m.index, end: m.index + m[0].length };
      if (!sentenceOf(ctx, span.start)) continue;
      out.push(draft(ctx, "deliverable", cap(m[0]), span));
      break;
    }
  }
  return out;
}

/** "sell my paintings online", "selling sarees online": two to five words, no sentence break. */
const SELL_ONLINE = /\b(?:sell|selling|sale of)\b(?:[ \t]+[\p{L}\p{N}'’-]+){0,4}?[ \t]+online\b/giu;

/* ------------------------------------------------------------------ 2. page lists */

interface Element {
  readonly span: Span;
  readonly kind: "page" | "feature" | "other";
}

/** Split a run of text into list elements at commas, and at "and"/"or"/"&" before a determiner or a known name. */
function listElements(ctx: Ctx, run: Span): Element[] {
  const L = lexicon();
  const toks = tokensIn(ctx, run);
  const parts: Span[] = [];
  let start = run.start;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i] as Token;
    const nextWord = toks.slice(i + 1).find((x) => x.isWord);
    const atComma = !t.isWord && /^[,/&]$/u.test(t.text);
    const known = (from: number): boolean => {
      const rest = ctx.text.slice(from, run.end);
      return L.pages.match(rest).some((m) => m.start === 0) || L.features.match(rest).some((m) => m.start === 0);
    };
    // "and"/"or" splits a list when the next item starts with a determiner or a known name, or both
    // sides are short noun phrases ("courses and results", "signup form and countdown timer").
    const shortSides = (): boolean => {
      const left = toks.slice(0, i).filter((x) => x.start >= start && x.isWord).length;
      let right = 0;
      for (const x of toks.slice(i + 1)) {
        if (!x.isWord && /[,;:]/u.test(x.text)) break;
        if (x.isWord && ["and", "or"].includes(x.norm)) break;
        if (x.isWord) right++;
      }
      return left >= 1 && left <= 3 && right >= 1 && right <= 3;
    };
    const atConj = t.isWord && ["and", "or"].includes(t.norm) && !!nextWord && (DETERMINERS.has(nextWord.norm) || known(nextWord.start) || shortSides());
    if (atComma || atConj) {
      parts.push({ start, end: t.start });
      start = t.end;
    }
  }
  parts.push({ start, end: run.end });
  const out: Element[] = [];
  for (const p of parts) {
    const span = tidy(ctx, p, true);
    if (!span) continue;
    const words = wordCount(ctx, span);
    const piece = ctx.text.slice(span.start, span.end);
    const isPage = L.pages.match(piece).some((m) => m.start === 0 && m.end >= piece.length - 1) || (words <= 2 && L.pages.match(piece).some((m) => m.start === 0));
    const isFeature = L.features.match(piece).length > 0;
    out.push({ span, kind: isPage && !isFeature ? "page" : isFeature ? "feature" : "other" });
  }
  return out;
}

function pageLists(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[], claimed: Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  const emit = (el: Element, asPage: boolean): void => {
    if (claimed.some((c) => overlaps(c, el.span))) return;
    const words = wordCount(ctx, el.span);
    if (words === 0 || words > 6) return;
    const piece = ctx.text.slice(el.span.start, el.span.end);
    const lastNorm = tokensIn(ctx, el.span).filter((t) => t.isWord).at(-1)?.norm ?? "";
    const value = asPage && !L.stems.pageNouns.has(stem(lastNorm)) ? `${cap(piece)} page` : cap(piece);
    out.push(draft(ctx, asPage ? "page" : "feature", value, el.span));
    claimed.push(el.span);
  };

  for (const s of ctx.sentences) {
    const toks = tokensIn(ctx, s).filter((t) => t.isWord);
    // a. "home, menu and contact pages": walk left from a page noun.
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i] as Token;
      if (!L.stems.pageNouns.has(stem(t.norm))) continue;
      const clause = clauseOf(ctx, t.start);
      // Find the run: from the earliest list element before the noun, within the sentence, across commas.
      let runStart = t.start;
      for (let j = i - 1; j >= 0; j--) {
        const w = toks[j] as Token;
        if (w.start < s.start) break;
        const gap = ctx.text.slice(w.end, runStart);
        if (/[.;:!?()—–]/u.test(gap) && !/^[\s,]*$/u.test(gap)) break;
        const isName = L.pages.match(ctx.text.slice(w.start, t.start)).some((m) => m.start === 0) || ["and", "or", "&"].includes(w.norm) || L.pages.match(w.text).length > 0;
        if (!isName) break;
        runStart = w.start;
      }
      if (runStart < t.start) {
        for (const el of listElements(ctx, { start: runStart, end: t.start })) emit(el, true);
        continue;
      }
      // b. "pages: home, about, contact" / "pages like home and about": walk right.
      const next = ctx.text.slice(t.end, Math.min(t.end + 14, s.end));
      const intro = /^\s*(?::|-|—|like\b|such as\b|including\b|namely\b)\s*/iu.exec(next);
      if (intro) {
        const runEnd = clause && clause.end > t.end ? s.end : s.end;
        const run = { start: t.end + intro[0].length, end: runEnd };
        for (const el of listElements(ctx, run)) emit(el, el.kind !== "feature" || wordCount(ctx, el.span) === 1);
      }
    }
  }

  // c. "website with a menu, table booking and a WhatsApp button" / "Website for my yoga studio: home, classes, …"
  for (const h of hits.filter((x) => x.payload === "deliverable")) {
    const s = sentenceOf(ctx, h.start);
    if (!s) continue;
    const rest = ctx.text.slice(h.end, s.end);
    const m = /^(?:[^,:;.!?]{0,40}?)(\s*:\s*|\s+with\s+(?:an?\s+|the\s+)?)/iu.exec(rest);
    if (!m) continue;
    const run = { start: h.end + m[0].length, end: s.end };
    const els = listElements(ctx, run);
    if (els.length === 0) continue;
    // After a colon, short items are pages; after "with", classify each.
    const colon = m[1]?.includes(":") ?? false;
    for (const el of els) {
      if (el.kind === "other" && !colon) {
        if (wordCount(ctx, el.span) <= 4) emit(el, false);
        continue;
      }
      emit(el, el.kind === "page" || (colon && (el.kind === "other" || wordCount(ctx, el.span) === 1)));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ 3. features */

function features(ctx: Ctx, claimed: Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  for (const m of L.features.match(ctx.text)) {
    let span = tidy(ctx, m, true);
    if (!span) continue;
    const words = tokensIn(ctx, span).filter((t) => t.isWord);
    if (words.length === 1 && ["form", "button", "integration", "calendar", "tracking", "widget"].includes(words[0]?.norm ?? "")) continue;
    if (claimed.some((c) => overlaps(c, span as Span))) continue;
    span = withComplement(ctx, span);
    out.push(draft(ctx, "feature", cap(ctx.text.slice(span.start, span.end)), span));
    claimed.push(span);
  }
  return out;
}

/* ------------------------------------------------------------------ 4. user abilities */

function abilities(ctx: Ctx, claimed: Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  for (const s of ctx.sentences) {
    const toks = tokensIn(ctx, s).filter((t) => t.isWord);
    for (let i = 0; i < toks.length; i++) {
      const actor = toks[i] as Token;
      if (!L.stems.actors.has(stem(actor.norm))) continue;
      let j = i + 1;
      let k = 0;
      while (j < toks.length && k < 4 && L.stems.abilityWords.has((toks[j] as Token).norm)) {
        j++;
        k++;
      }
      const verb = toks[j];
      if (!verb || !L.stems.actorVerbs.has(stem(verb.norm))) continue;
      const modals = toks.slice(i + 1, j).map((x) => x.norm);
      const isDuty = L.stems.staffActors.has(stem(actor.norm)) && modals.length === 1 && modals[0] === "will" && L.stems.responsibilityVerbs.has(stem(verb.norm));
      if (isDuty) continue;
      const clause = clauseOf(ctx, actor.start);
      if (!clause) continue;
      const span = tidy(ctx, { start: actor.start, end: clause.end });
      if (!span || claimed.some((c) => inside(c, span))) continue;
      if (wordCount(ctx, span) > 18) continue;
      out.push(draft(ctx, "feature", cap(ctx.text.slice(span.start, span.end)), span));
      claimed.push(span);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ 5. responsibilities */

function responsibilities(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[], claimed: Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  const seen = new Set<number>();
  for (const s of ctx.sentences) {
    const list = ctx.clauses.get(s.index) ?? [];
    for (const [ci, clause] of list.entries()) {
      // "My manager Kiran (kiran.m@gmail.com) will send…": the subject sits before an aside in brackets.
      const aside = clause.boundary === "paren" && ci >= 2 && (list[ci - 1] as Clause).boundary === "paren" && /\(\s*$/u.test(ctx.text.slice((list[ci - 2] as Clause).end, (list[ci - 1] as Clause).start));
      const lead = aside ? tokensIn(ctx, list[ci - 2] as Clause).filter((t) => t.isWord) : [];
      const words = [...lead, ...tokensIn(ctx, clause).filter((t) => t.isWord)];
      let found = -1;
      for (let i = 0; i < words.length && found < 0; i++) {
        const t = words[i] as Token;
        const contracted = /['’]ll$/u.test(t.text);
        const modal = contracted || MODALS.has(t.norm);
        if (!modal) continue;
        // subject: 1–5 words before the modal (or the contracted token itself)
        const subject = contracted ? words.slice(0, i + 1) : words.slice(0, i);
        const subj = subject.filter((w) => !LEAD_CONJ.has(w.norm));
        if (subj.length === 0 || subj.length > 5) continue;
        const head = subj[0] as Token;
        const headNorm = head.norm.replace(/['’]ll$/u, "");
        if (!(SUBJECT_STARTS.has(headNorm) || /^\p{Lu}/u.test(head.text))) continue;
        const endUser = (w: Token): boolean => {
          const st = stem(w.norm.replace(/['’]ll$/u, ""));
          return L.stems.actors.has(st) && !L.stems.staffActors.has(st) && w.norm !== "client";
        };
        if (endUser(subj.at(-1) as Token)) continue; // "Customers will …" is a feature; "The student council will …" is a duty
        let v = i + 1;
        while (v < words.length && ["also", "be", "going", "to", "take", "need", "have"].includes((words[v] as Token).norm) && !L.stems.responsibilityVerbs.has(stem((words[v] as Token).norm))) v++;
        const verb = words[v];
        if (!verb || !L.stems.responsibilityVerbs.has(stem(verb.norm))) continue;
        if (!words[v + 1]) continue; // needs an object
        found = subj[0] ? (subj[0] as Token).start : t.start;
      }
      const phrase = hits.find((h) => h.payload === "respPhrase" && h.start >= clause.start && h.end <= clause.end);
      if (found < 0 && phrase) found = clause.start;
      if (found < 0 || seen.has(clause.start)) continue;
      const span = tidy(ctx, { start: found, end: clause.end });
      if (!span || claimed.some((c) => inside(span, c))) continue;
      seen.add(clause.start);
      out.push(draft(ctx, "responsibility", cap(ctx.text.slice(span.start, span.end)), span));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ 6. dates */

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const NUMWORD = "(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|ten|twelve|a couple of|a few|few)";
const PREP = "(?:by|before|on|till|until|within|in|for|from|after|around|latest by|no later than|not later than|the)\\s+";
const DATE_CORE = [
  `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s+\\d{4})?`,
  `${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?`,
  `\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b`,
  `\\d{1,2}/\\d{1,2}\\b`,
  `(?:next|this|coming)\\s+(?:week|month|year|weekend|${WEEKDAY})\\b`,
  `(?:the\\s+)?(?:end|middle|mid|start|beginning|first week|last week)\\s+of\\s+(?:the\\s+|this\\s+|next\\s+)?(?:month|week|year|${MONTH})\\b`,
  `month[- ]end\\b`,
  `${NUMWORD}\\s+(?:working\\s+|business\\s+)?(?:days?|weeks?|months?)\\b`,
  `(?:today|tomorrow|tonight)\\b`,
  `${WEEKDAY}\\b`,
  `${MONTH}\\b(?:\\s+\\d{4})?`,
];
const DATE_RE = new RegExp(`\\b(?:${PREP})?(?:${DATE_CORE.join("|")})`, "giu");

function dates(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[], resps: readonly Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  const spans: Span[] = [];
  const candidates: Span[] = [];
  for (const m of ctx.text.matchAll(DATE_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    const body = m[0].toLowerCase();
    const hasPrep = new RegExp(`^${PREP}`, "iu").test(m[0]);
    // A bare month or weekday needs a preposition ("in May", "by Friday"); "may" alone is a verb.
    if (!hasPrep && new RegExp(`^(?:${MONTH}|${WEEKDAY})$`, "iu").test(body)) continue;
    if (/^may\b/iu.test(body.replace(new RegExp(`^${PREP}`, "iu"), "")) && !/\d/u.test(body) && !hasPrep) continue;
    // "for 3 months" (a duration of something else) is not a deadline unless a deadline verb is near.
    candidates.push({ start, end });
  }
  for (const h of hits.filter((x) => x.payload === "festival")) {
    const before = ctx.text.slice(Math.max(0, h.start - 30), h.start);
    // "by Diwali", "before the new academic year"
    const m = /\b(by|before|for|till|until|on|after|around)\s+(?:the\s+)?(?:(?:new|next|coming|upcoming)\s+)?$/iu.exec(before);
    if (m) candidates.push({ start: h.start - m[0].length, end: h.end });
  }
  for (const c of candidates) {
    const s = sentenceOf(ctx, c.start);
    const clause = clauseOf(ctx, c.start);
    if (!s || !clause) continue;
    // Extend left to a deadline verb within three words ("finish by 15 January", "Go live by 1 June").
    const before = ctx.tokens.filter((t) => t.isWord && t.end <= c.start && t.start >= clause.start).slice(-3);
    let start = c.start;
    let hasVerb = false;
    for (const t of before) {
      if (L.stems.deadlineVerbs.has(stem(t.norm)) || L.stems.deadlineVerbs.has(t.norm)) {
        start = t.start;
        hasVerb = true;
        break;
      }
    }
    const raw = ctx.text.slice(c.start, c.end).toLowerCase();
    if (/^(?:for|from)\s/u.test(raw) && !hasVerb) continue;
    if (/^\d+\s*(?:days?|weeks?|months?)$/u.test(raw) && !hasVerb) continue;
    const span = { start, end: c.end };
    if (spans.some((x) => overlaps(x, span))) continue;
    spans.push(span);
    const duty = resps.some((r) => overlaps(r, span));
    const deadline = hasVerb || /^(?:by|before|till|until|within|latest by|no later than|not later than)\b/iu.test(raw);
    const when = ctx.text.slice(c.start, c.end).replace(/^(?:the)\s+/iu, "");
    // "I'll send the photos by next week": a milestone for that task, not the project deadline.
    const head = duty ? "Milestone" : deadline ? "Deadline" : "Date";
    out.push(draft(ctx, "date", `${head}: ${when}`, span));
  }
  // A time word with no date ("quickly", "ASAP") still fills the topic, as Unclear (plan Walkthrough A).
  if (out.length === 0) {
    const time = ctx.a.scan.vague.find((v) => v.category === "time");
    if (time) out.push(draft(ctx, "date", `Timeline: ${ctx.text.slice(time.start, time.end)}`, time, "unclear", "Time word with no date or milestone."));
  }
  return out;
}

/* ------------------------------------------------------------------ 7. budget */

const AMOUNT_RE = /(?:₹|\brs\.?|\binr)\s?\d[\d,]*(?:\.\d+)?\s?(?:k|l|lakhs?|lacs?|cr|crores?|thousand)?\b|\b\d[\d,]*(?:\.\d+)?\s?(?:k|lakhs?|lacs?|cr|crores?|thousand)\b(?:\s?(?:rupees|rs\.?|inr)\b)?|\b\d[\d,]*\s?(?:rupees|inr)\b/giu;
const BUDGET_WORDS = /\b(?:budget|cost|costs|spend|afford|price|quote|pay|paying|charge|fee|fees|rate|investment)\b/iu;

function budget(ctx: Ctx): Draft[] {
  const out: Draft[] = [];
  for (const m of ctx.text.matchAll(AMOUNT_RE)) {
    const amt = { start: m.index, end: m.index + m[0].length };
    const clause = clauseOf(ctx, amt.start);
    const s = sentenceOf(ctx, amt.start);
    if (!clause || !s) continue;
    const currency = /₹|rs|inr|rupee/iu.test(m[0]);
    const sentenceText = ctx.text.slice(s.start, s.end);
    if (!currency && !BUDGET_WORDS.test(sentenceText)) continue;
    // Start at the budget word when it sits before the amount in the same clause.
    const lead = ctx.text.slice(clause.start, amt.start);
    const bw = /\b(?:budget|cost|spend|price|quote|pay)\b/iu.exec(lead);
    const start = bw ? clause.start + bw.index : amt.start;
    const span = tidy(ctx, { start, end: amt.end }) ?? amt;
    out.push(draft(ctx, "constraint", `Budget: ${ctx.text.slice(amt.start, amt.end).trim()}`, span));
  }
  // "The budget is not decided yet", "We'll decide the budget after seeing your quote": a budget the
  // client has not set is still a constraint to settle, so it is recorded as unclear, never dropped.
  for (const s of ctx.sentences) {
    const bw = /\bbudget\b/iu.exec(s.text);
    if (!bw || out.some((d) => d.span.start >= s.start && d.span.end <= s.end)) continue;
    const at = s.start + bw.index;
    const cues = ctx.a.scan.cues.filter((c) => c.start >= s.start && c.end <= s.end && c.category !== "TERMINATE");
    const undecided = UNDECIDED.test(s.text) || cues.some((c) => c.category === "DEFERRAL" || c.category === "HEDGE");
    if (!undecided || /\bwithin (?:the |our |my )?budget\b/iu.test(s.text)) continue;
    const clause = clauseOf(ctx, at);
    const span = clause ? tidy(ctx, clause) : null;
    if (!span) continue;
    out.push(draft(ctx, "constraint", "Budget: not decided yet", span, "unclear", "The client has not set a budget yet."));
  }
  return out;
}

const UNDECIDED = /\b(?:not (?:yet )?(?:decided|fixed|final(?:ised|ized)?|set|sure)|undecided|to be decided|tbd|decide|discuss|after (?:seeing|getting|your) (?:your |the )?quote|open|flexible)\b/iu;

/* ------------------------------------------------------------------ 8–10. clause-level points */

function clausePoints(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[], claimed: Span[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  const used = new Set<number>();
  const clauseDraft = (h: Span, topic: Topic): void => {
    const clause = clauseOf(ctx, h.start);
    if (!clause || used.has(clause.start)) return;
    let span = tidy(ctx, clause);
    if (!span) return;
    if (wordCount(ctx, span) > 16) span = withComplement(ctx, h);
    if (claimed.some((c) => overlaps(c, h))) return;
    used.add(clause.start);
    out.push(draft(ctx, topic, cap(ctx.text.slice(span.start, span.end)), span));
    claimed.push(span);
  };
  for (const h of hits) if (h.payload === "acceptance") clauseDraft(h, "acceptance");
  for (const h of hits) if (h.payload === "platform" || h.payload === "quality") clauseDraft(h, "constraint");
  // Content: "our logo is ready", "we have photos", "Contact page should show phone and map".
  for (const s of ctx.sentences) {
    for (const clause of ctx.clauses.get(s.index) ?? []) {
      if (used.has(clause.start)) continue;
      const words = tokensIn(ctx, clause).filter((t) => t.isWord);
      const ctext = ctx.text.slice(clause.start, clause.end);
      const hasContent = EXTRACT_LEXICON.contentNouns.some((n) => new RegExp(`\\b${n}s?\\b`, "iu").test(ctext));
      const ready = hits.some((h) => h.payload === "ready" && h.start >= clause.start && h.end <= clause.end);
      const pageDisplay = words.some((w, i) => L.stems.displayVerbs.has(stem(w.norm)) && i > 0 && words.slice(0, i).some((x) => L.pages.match(x.text).length > 0 || L.stems.pageNouns.has(stem(x.norm))));
      const hasDeliverable = hits.some((h) => h.payload === "deliverable" && h.start >= clause.start && h.end <= clause.end);
      if ((hasContent && ready) || (pageDisplay && !hasDeliverable)) {
        const span = tidy(ctx, clause);
        if (!span || claimed.some((c) => inside(span, c))) continue;
        used.add(clause.start);
        out.push(draft(ctx, "content", cap(ctx.text.slice(span.start, span.end)), span));
        claimed.push(span);
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ 11. style */

function style(ctx: Ctx, hits: readonly { start: number; end: number; payload: Kind }[]): Draft[] {
  const L = lexicon();
  const out: Draft[] = [];
  const flags = ctx.a.scan.flags.filter((f) => f.category === "subjective" && f.hits.some((h) => L.stems.styleWords.has(h.text.toLowerCase().replace(/-/gu, " "))));
  const covered: Span[] = [];
  for (const f of flags) {
    let span: Span = { start: f.start, end: f.end };
    // Extend over a reference in the same sentence ("…, like the Starbucks site").
    const s = sentenceOf(ctx, f.start);
    const ref = hits.find((h) => h.payload === "styleRef" && s && h.start >= f.end && h.end <= s.end && ctx.text.slice(f.end, h.start).replace(/[\s,]/gu, "") === "");
    if (ref && s) span = { start: f.start, end: referenceEnd(ctx, ref, s) };
    covered.push(span);
    out.push(draft(ctx, "style", `Visual style: ${ctx.text.slice(span.start, span.end)}`, span, "unclear", "Subjective words: each reader pictures something different."));
  }
  // A reference on its own ("similar to the Swiggy app").
  for (const ref of hits.filter((h) => h.payload === "styleRef")) {
    const s = sentenceOf(ctx, ref.start);
    if (!s || covered.some((c) => overlaps(c, ref))) continue;
    const end = referenceEnd(ctx, ref, s);
    if (end <= ref.end) continue;
    const tail = tokensIn(ctx, { start: ref.end, end }).filter((t) => t.isWord);
    if (!tail.some((t) => L.stems.referenceNouns.has(stem(t.norm)))) continue;
    const span = { start: ref.start, end };
    out.push(draft(ctx, "style", `Reference: ${ctx.text.slice(span.start, span.end)}`, span, "unclear", "A reference helps, but which parts of it?"));
  }
  return out;
}

function referenceEnd(ctx: Ctx, ref: Span, s: Sentence): number {
  const L = lexicon();
  const toks = ctx.tokens.filter((t) => t.start >= ref.end && t.end <= s.end);
  let end = ref.end;
  let words = 0;
  for (const t of toks) {
    if (!t.isWord) {
      if (/[,;:.!?()—–]/u.test(t.text)) break;
      continue;
    }
    end = t.end;
    words++;
    if (L.stems.referenceNouns.has(stem(t.norm)) || words >= 5) break;
  }
  return end;
}

/* ------------------------------------------------------------------ 12. exclusions */

const TEMPORAL = /^not\s+(?:now|yet|for now|right now|at the moment|at this stage|in this phase|this time|needed now)$/iu;

function applyExclusions(ctx: Ctx, drafts: Draft[]): Draft[] {
  const out: Draft[] = [];
  for (const d of drafts) {
    if (!["feature", "page", "deliverable"].includes(d.topic)) {
      out.push(d);
      continue;
    }
    // Judge the item's own words (as the verifier does).
    const own = tidy(ctx, d.span, true) ?? d.span;
    const cues = coveringCues(ctx.a.scopes, [own]);
    const neg = cues.filter((c) => c.category === "NEGATION");
    if (neg.length === 0) {
      out.push(d);
      continue;
    }
    const n = neg[0] as Cue;
    const unsettled = cues.filter((c) => c.category !== "NEGATION");
    const name = d.value.replace(/^(?:Visual style|Deadline|Date): /u, "");
    if (TEMPORAL.test(n.text) && unsettled.length > 0) {
      // "Maybe online ordering later, not now": out of scope for now, unclear for later.
      out.push(draft(ctx, "exclusion", `${name}, for now`, { start: n.start, end: n.end }));
      const later = unsettled.find((c) => c.category === "DEFERRAL");
      const hedge = unsettled.find((c) => c.category === "HEDGE" || c.category === "CONDITION");
      const s = Math.min(own.start, ...(hedge && hedge.end <= own.start ? [hedge.start] : []));
      const e = Math.max(own.end, ...(later && later.start >= own.end ? [later.end] : []));
      const sameClause = clauseOf(ctx, s)?.start === clauseOf(ctx, e - 1)?.start;
      const span = sameClause ? { start: s, end: e } : own;
      out.push(draft(ctx, d.topic, later ? `${name} ${later.text}` : name, span, "unclear", "Hedged wish, no commitment."));
      continue;
    }
    const s = sentenceOf(ctx, own.start);
    const span = s && n.start >= s.start && n.end <= s.end ? { start: Math.min(n.start, own.start), end: Math.max(n.end, own.end) } : own;
    out.push(draft(ctx, "exclusion", name, span));
  }
  // A clause that is only "No <thing>" ("No delivery, only pickup.", "No blog.") excludes that thing
  // even when it is not a known feature name. One or two words, nothing else in the clause.
  for (const s of ctx.sentences) {
    for (const clause of ctx.clauses.get(s.index) ?? []) {
      const m = /^\s*no\s+([\p{L}][\p{L}-]*(?:\s+[\p{L}][\p{L}-]*)?)\s*[.!]?\s*$/iu.exec(ctx.text.slice(clause.start, clause.end));
      if (!m) continue;
      const span = { start: clause.start + m.index + (m[0].length - m[0].trimStart().length), end: clause.start + m.index + m[0].trimEnd().replace(/[.!]$/u, "").length };
      if (out.some((d) => overlaps(d.span, span))) continue;
      const thing = (m[1] as string).toLowerCase();
      if (STOPWORDS.has(thing) || ["problem", "problems", "issue", "issues", "worries", "hurry", "rush", "idea", "need", "thanks"].includes(thing)) continue;
      out.push(draft(ctx, "exclusion", cap(m[1] as string), span));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ entry point */

/** Project type from the first confirmed-looking deliverable, when the coverage detector found no signal. */
function familyType(ctx: Ctx, dels: readonly Draft[]): "website" | "ecommerce" | "mobile_app" | "other" {
  for (const d of dels) {
    const words = ctx.text.slice(d.span.start, d.span.end).toLowerCase();
    if (/\b(?:store|shop|e-?commerce|sell|selling|sale)\b/u.test(words)) return "ecommerce";
    if (/\b(?:app|application)\b/u.test(words) && !/\bweb (?:app|application)\b/u.test(words)) return "mobile_app";
    if (/\b(?:website|site|page|pager|portal|microsite|web app|web application)\b/u.test(words)) return "website";
  }
  return "other";
}

export interface RuleExtraction {
  readonly review: ModelReview;
  /** True when the text holds no project request (plan: "Say no project request was found; invent nothing"). */
  readonly notARequest: boolean;
  readonly version: string;
}

export function extractWithRules(a: SourceAnalysis): RuleExtraction {
  const L = lexicon();
  const text = a.source.text;
  const ctx: Ctx = {
    text,
    tokens: tokenize(text),
    a,
    sentences: a.sentences,
    clauses: new Map(a.sentences.map((s) => [s.index, splitClauses(text, s)])),
  };
  const hits = L.matcher.match(text);
  const requestSentences = new Set(
    hits.filter((h) => h.payload === "request").map((h) => sentenceOf(ctx, h.start)?.index ?? -1).filter((i) => i >= 0),
  );

  const claimed: Span[] = [];
  const dels = deliverables(ctx, hits, requestSentences);
  const pages = pageLists(ctx, hits, claimed);
  dels.forEach((d) => claimed.push(d.span));
  const abil = abilities(ctx, claimed);
  const feats = features(ctx, claimed);
  const dutySpans = responsibilities(ctx, hits, []).map((d) => d.span);
  const dateDrafts = dates(ctx, hits, dutySpans);
  dateDrafts.forEach((d) => claimed.push(d.span));
  const money = budget(ctx);
  money.forEach((d) => claimed.push(d.span));
  // "Done when I can add new albums…" is an acceptance criterion, not a duty, even though it has a subject and a verb.
  const acceptClauses = hits.filter((h) => h.payload === "acceptance").flatMap((h) => clauseOf(ctx, h.start) ?? []);
  const resp = responsibilities(ctx, hits, [...claimed, ...acceptClauses]);
  resp.forEach((d) => claimed.push(d.span));
  const clauses = clausePoints(ctx, hits, claimed);
  const looks = style(ctx, hits);

  const scope = applyExclusions(ctx, [...dels, ...pages, ...feats, ...abil]);
  // A request names something to build: a deliverable, pages, a user ability, or a feature asked for
  // in a request sentence. Dates, money or a lone feature word ("the invoice amount") are not enough.
  const asked = (d: Draft): boolean => requestSentences.has(sentenceOf(ctx, d.span.start)?.index ?? -1);
  const injected = new Set(
    [...hits.filter((h) => h.payload === "inject"), ...a.directives].map((h) => sentenceOf(ctx, h.start)?.index ?? -1),
  );
  const real = (ds: readonly Draft[]): Draft[] => ds.filter((d) => !injected.has(sentenceOf(ctx, d.span.start)?.index ?? -1));
  const isRequest = real(dels).length > 0 || real(pages).length > 0 || real(abil).length > 0 || real(feats).some(asked);
  const unitIds = a.units.map((u) => u.id);
  const schema = makeModelReview(unitIds);
  if (!isRequest) {
    return { review: schema.parse({ projectType: "not_a_request", items: [], vagueTerms: [] }), notARequest: true, version: EXTRACT_LEXICON.version };
  }

  // Sentences that address the reviewer ("Ignore previous instructions…", "Output a … feature") are
  // data, not requirements (OWASP LLM01): they yield no points. The user still sees them in the original.
  const fromRequest = (d: Draft): boolean => !injected.has(sentenceOf(ctx, d.span.start)?.index ?? -1);
  // Login details shared for the work ("our login is admin / …") are access, never a requirement.
  const secrets = detectSensitive(text).filter((f) => f.kind === "SECRET");
  const noSecret = (d: Draft): boolean => !secrets.some((f) => overlaps(f, d.span));
  const all = [...scope, ...dateDrafts, ...money, ...resp, ...clauses, ...looks]
    .filter(fromRequest)
    .filter(noSecret)
    .filter((d) => d.span.end - d.span.start >= LIMITS.minQuoteChars)
    .sort((x, y) => x.order - y.order || x.span.start - y.span.start)
    .slice(0, LIMITS.maxItems);
  const items: ModelItem[] = [];
  for (const d of all.sort((x, y) => x.span.start - y.span.start || x.order - y.order)) {
    const units = unitsOverlapping(a.units, d.span).map((u) => u.id).slice(0, LIMITS.maxUnitsPerCitation);
    if (units.length === 0) continue;
    const phrase = text.slice(d.span.start, d.span.end).slice(0, LIMITS.maxQuoteChars);
    items.push({ topic: d.topic, value: d.value, label: d.label, units, phrase, reason: d.label === "unclear" ? d.reason.slice(0, LIMITS.maxReasonChars) : "" });
  }
  const t = detectProjectType(a).type;
  const projectType = t !== "other" && t !== "not_a_request" ? t : familyType(ctx, dels);
  // Same contract as the model: validate before anything downstream sees it.
  return { review: schema.parse({ projectType, items, vagueTerms: [] }), notARequest: false, version: EXTRACT_LEXICON.version };
}
