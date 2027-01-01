/**
 * Question engine (plan Rule 7, F8, 5.4; Rule 5: suggestions appear only here).
 *
 * Templates only, no model: the same review always gives the same questions, and a question can
 * contain only template words and the client's own verified words (never model-written text).
 *
 *   sources      ○ Missing items (coverage, Rules 3–4) · ? Unclear points (verifier reasons)
 *                · dates asked as a question · vague words no point already covers
 *   merge        one date question · one style question (+ logo and colours) · related gaps
 *                from questions.json ("who sends the menu" absorbs "who updates the site")
 *   rank         what → when → who → done → constraints → style; inside a rung: whole missing
 *                topics, then points in the order the client wrote them, then pack decisions
 *   cap          six; the rest is kept as overflow, never dropped silently
 *
 * Out of scope, excluded "for now", Could not verify and dismissed items raise no question.
 */
import { z } from "zod";
import type { ProjectType } from "../contracts";
import type { Span, Topic } from "../model";
import { TOPICS } from "../model";
import { coverageKnowledge, RANKS, type Rank } from "../gaps/knowledge";
import type { CoverageReport, MissingItem } from "../gaps/coverage";
import { clauseSpan, UNSETTLED_CODES } from "../evidence/clause";
import RAW from "../lexicon/questions.json";
import type { VagueFlag } from "../scan/scan";
import type { ReviewPoint, SourceAnalysis, Verification } from "../verify/verify";

/* ------------------------------------------------------------------ knowledge */

const Q = z.string().min(5).max(240);
const Template = z.object({ text: Q, note: z.string().min(3) });
const TYPES = ["website", "ecommerce", "mobile_app", "other", "not_a_request"] as const;

const QuestionKnowledgeSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string(),
  maxQuestions: z.number().int().min(1).max(10),
  opening: z.string(),
  maxQuoteChars: z.number().int().min(20),
  live: z.record(z.enum(TYPES), z.string()),
  examples: z.record(z.enum(TYPES), z.string()),
  topicRung: z.record(z.enum(TOPICS), z.enum(RANKS)),
  topicCore: z.partialRecord(z.enum(TOPICS), z.string()),
  rungNotes: z.record(z.enum(RANKS), z.string()),
  merges: z.array(z.object({ id: z.string(), members: z.array(z.string()).min(2), ask: Q.optional(), why: z.string().optional() })),
  templates: z.object({
    date_vague: Template,
    date_asked: Template,
    date_asked_nodate: Template,
    date_unsettled: Template,
    style_reference: Template,
    style_vague: Template,
    style_open: Template,
    unsettled: Template,
    uncertain_exclusion: Template,
    contradiction: Template,
    follow_up: Template,
    follow_up_open: Template,
    reply_conflict: Template,
  }),
  vague: z.object({ subjective: Q, time: Q, quantity: Q, open_ended: Q, loophole: Q, comparative: Q, totality: Q }),
  vagueInPoint: z.object({ subjective: Q, time: Q, quantity: Q, open_ended: Q, loophole: Q, comparative: Q, totality: Q }),
});
export type QuestionKnowledge = z.infer<typeof QuestionKnowledgeSchema>;

export const QUESTION_KNOWLEDGE: QuestionKnowledge = QuestionKnowledgeSchema.parse(RAW);
export const MAX_QUESTIONS = QUESTION_KNOWLEDGE.maxQuestions;
export const QUESTION_OPENING = QUESTION_KNOWLEDGE.opening;

/* ------------------------------------------------------------------ output */

export type QuestionSource = "missing" | "clarify" | "vague" | "user";

/**
 * How an answer to the question is read in the reply round (Module 12):
 *   open                 the answer is the value (“Phone and map”)
 *   date_asked           “Is 15 January the date it must be live, or a first look?”
 *   date_fixed           “Is that date fixed, or could it move?”
 *   unsettled            “Should this be part of this project, or can it wait?”
 *   uncertain_exclusion  “Should we leave this out of the project, or include it?”
 *   contradiction        “You wrote A and also B. Which one should we go with?”
 */
export const QUESTION_FRAMES = ["open", "date_asked", "date_fixed", "unsettled", "uncertain_exclusion", "contradiction"] as const;
export type QuestionFrame = (typeof QUESTION_FRAMES)[number];

export interface Question {
  /** Stable for the same review, so edits survive a re-render. */
  readonly id: string;
  readonly rung: Rank;
  /** Client-ready text. */
  readonly text: string;
  /** Grey ranking note for the user; never copied to the client. */
  readonly note: string;
  /** Examples inside the question for the client to react to; never written into the brief. */
  readonly options: readonly string[];
  /** What the answer would settle (used by the reply round, Module 12). */
  readonly covers: { readonly missing: readonly string[]; readonly points: readonly string[]; readonly flags: readonly string[] };
  /** Client words quoted in the question, for highlighting. */
  readonly quotes: readonly Span[];
  readonly source: QuestionSource;
  readonly frame: QuestionFrame;
}

export interface QuestionSet {
  /** At most six, ranked. */
  readonly questions: readonly Question[];
  /** Ranked questions beyond the cap: shown as "more", used when the user removes one. */
  readonly overflow: readonly Question[];
  readonly version: string;
}

export interface QuestionInput {
  readonly analysis: SourceAnalysis;
  readonly verification: Verification;
  readonly coverage: CoverageReport | null;
  /** Vague flags after the model merge (defaults to the rule flags). */
  readonly flags?: readonly VagueFlag[];
  readonly notARequest?: boolean;
}

/* ------------------------------------------------------------------ text helpers */

const ws = (s: string): string => s.replace(/\s+/gu, " ").trim();

function quoteOf(s: string, max: number): string {
  const t = ws(s).replace(/[.,;:!?]+$/u, "");
  if (t.length <= max) return `“${t}”`;
  const cut = t.lastIndexOf(" ", max - 1);
  return `“${t.slice(0, cut > max / 2 ? cut : max - 1)}…”`;
}

function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function fill(template: string, vars: Readonly<Record<string, string>>): string {
  return ws(template.replace(/\{(\w+)\}/gu, (whole, k: string) => vars[k] ?? whole));
}

/** "…: phone, WhatsApp, map?" or "(for example contact you, book, or buy)" → the options. */
export function optionsOf(text: string): string[] {
  const example = /\(for example ([^)]+)\)/u.exec(text);
  const colon = /:\s*([^:?]+)\?\s*$/u.exec(text.split(/(?<=\?)\s+/u)[0] ?? text);
  const raw = example?.[1] ?? colon?.[1];
  if (!raw) return [];
  const parts = raw
    .split(/,\s*(?:or\s+|and\s+)?|\s+or\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length >= 2 && parts.every((p) => p.split(" ").length <= 4) ? parts : [];
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
export const DATE_RE = new RegExp(
  `\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+\\d{4})?|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?` +
    `|(?:next|this)\\s+(?:week|month|year|weekend|${WEEKDAY})|tomorrow|within\\s+\\d+\\s+(?:days?|weeks?|months?))\\b`,
  "iu",
);

/** "like the Starbucks site", "similar to zomato.com", "inspired by Airbnb". */
const REF_RE =
  /(?<!\b(?:would|'d|we|i|you|they|also|really|just|do|don't|dont|not)\s+)\b(?:like|similar to|inspired by|same as|in the style of)\s+(?:the\s+|a\s+)?((?:[A-Z0-9][\w'&.-]*)(?:\s+[A-Z0-9][\w'&.-]*){0,3}|[\w-]+\.(?:com|in|org|net|io|co|app)(?:\.[a-z]{2})?)(?:'s)?(?:\s+(site|website|app|store|shop|page|look))?/u;

export function referenceOf(text: string): { readonly ref: string; readonly start: number; readonly end: number } | null {
  const m = REF_RE.exec(text);
  if (!m || !m[1] || /^(?:I|A|The)$/u.test(m[1])) return null;
  const name = m[1].replace(/(?:'s|[.'])$/u, "");
  const ref = m[2] ? `${name} ${m[2] === "look" ? "site" : m[2]}` : name;
  const start = m.index + m[0].indexOf(m[1]);
  return { ref, start, end: m.index + m[0].length };
}

/* ------------------------------------------------------------------ candidates */

interface Candidate {
  readonly id: string;
  readonly rung: Rank;
  /** 0: a whole topic is missing · 1: tied to the client's words · 2: a pack decision. */
  readonly tier: 0 | 1 | 2;
  readonly anchor: number;
  readonly text: string;
  readonly note: string;
  readonly missing: string[];
  readonly points: string[];
  readonly flags: string[];
  readonly quotes: Span[];
  readonly source: QuestionSource;
  readonly frame: QuestionFrame;
}

const startOf = (p: ReviewPoint): number => Math.min(...p.evidence.spans.map((s) => s.start));
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

function tierOf(m: MissingItem): 0 | 1 | 2 {
  return m.kind === "core" ? 0 : m.kind === "detail" ? 1 : 2;
}

/** Build the ranked, capped question list for one review. */
export function buildQuestions(input: QuestionInput, kb: QuestionKnowledge = QUESTION_KNOWLEDGE): QuestionSet {
  const empty: QuestionSet = { questions: [], overflow: [], version: kb.version };
  const { analysis: a, verification: v, coverage } = input;
  if (input.notARequest || !coverage) return empty;

  const text = a.source.text;
  const type: ProjectType = coverage.projectType.type;
  const cov = coverageKnowledge();
  const isWebApp = type === "website" && /\b(?:web\s+app(?:lication)?|portal|dashboard|inventory|saas|crm|erp|internal\s+(?:tool|system|app|portal|dashboard|software))\b/iu.test(text);
  const noun = isWebApp ? "web app" : cov.nouns[type];
  const vars = { thing: noun, live: kb.live[type], examples: kb.examples[type] };
  const T = kb.templates;
  const max = kb.maxQuoteChars;
  const slice = (s: Span): string => text.slice(s.start, s.end);
  const flags = input.flags ?? a.scan.flags;
  const sentenceAt = (pos: number): number => a.sentences.find((s) => pos >= s.start && pos < s.end)?.index ?? -1;
  /** Sentences that hold a verified point: only their vague words can raise a question. */
  const withPoints = new Set(v.points.flatMap((p) => p.evidence.spans.map((s) => sentenceAt(s.start))));

  const clauseOf = (p: ReviewPoint, codes: ReadonlySet<string>): Span => clauseSpan(p, a.units, codes);
  const UNSETTLED = UNSETTLED_CODES;
  const byPointId = new Map(v.points.map((p) => [p.id, p]));

  const out: Candidate[] = [];
  const cand = (c: Omit<Candidate, "missing" | "points" | "flags" | "quotes" | "frame"> & Partial<Pick<Candidate, "missing" | "points" | "flags" | "quotes" | "frame">>): void => {
    out.push({ missing: [], points: [], flags: [], quotes: [], frame: "open", ...c });
  };

  /* --- buckets: one date question, one style question */
  const date = {
    contradiction: null as null | { p: ReviewPoint; other: Span },
    replyConflict: null as null | { p: ReviewPoint; other: string },
    vague: null as null | { term: Span; anchor: number },
    unsettled: null as null | ReviewPoint,
    asked: null as null | ReviewPoint,
    missing: null as null | MissingItem,
    points: [] as string[],
    flags: [] as string[],
    anchor: Infinity,
  };
  const style = {
    terms: [] as Span[],
    ref: null as null | { ref: string; span: Span },
    asks: [] as MissingItem[],
    points: [] as string[],
    flags: [] as string[],
    anchor: Infinity,
    any: false,
  };

  /* Spans that already have an answer path: unclear and out-of-scope points. */
  const handled: Span[] = [];
  const seen = new Set<string>();
  const rungOf = (t: Topic): Rank => kb.topicRung[t];

  /* --- 1. unclear points */
  const unclear = v.points.filter((p) => p.label === "unclear").sort((x, y) => startOf(x) - startOf(y));
  for (const p of v.points) if (p.label === "out_of_scope") handled.push(...p.evidence.spans);

  for (const p of unclear) {
    handled.push(...p.evidence.spans);
    const codes = new Set(p.reasons.map((r) => r.code));
    // Decided for this project ("not now"), or the reviewer's own mistake: nothing to ask.
    if (codes.has("excluded") && !codes.has("uncertain_exclusion")) continue;
    if (codes.has("no_exclusion")) continue;

    const anchor = startOf(p);
    const quote = p.evidence.quote;
    const vagueSpans = p.reasons.filter((r) => r.code === "vague").flatMap((r) => r.spans);
    const contradiction = p.reasons.find((r) => r.code === "contradiction" && r.spans.length > 0);
    // The client's reply says something else (Module 12): the other words live in the reply.
    const replyConflict = p.reasons.find((r) => r.code === "contradiction" && r.other && r.other.sourceId !== p.evidence.sourceId);

    if (p.topic === "date") {
      date.points.push(p.id);
      date.anchor = Math.min(date.anchor, anchor);
      if (replyConflict?.other && !date.replyConflict) date.replyConflict = { p, other: replyConflict.other.quote };
      else if (contradiction && !date.contradiction) date.contradiction = { p, other: contradiction.spans[0] as Span };
      else if (vagueSpans.length > 0 && !date.vague) date.vague = { term: vagueSpans[0] as Span, anchor };
      else if ((codes.has("hedge") || codes.has("deferral") || codes.has("condition")) && !date.unsettled) date.unsettled = p;
      // Unclear for another reason (the reviewer's doubt, or the user's relabel): ask if it is fixed.
      else if (!date.unsettled) date.unsettled = p;
      continue;
    }
    if (p.topic === "style") {
      style.any = true;
      style.points.push(p.id);
      style.anchor = Math.min(style.anchor, anchor);
      for (const s of vagueSpans) if (!style.terms.some((t) => overlaps(t, s))) style.terms.push(s);
      for (const s of style.ref ? [] : p.evidence.spans) {
        const r = referenceOf(slice(s));
        if (r) {
          style.ref = { ref: r.ref, span: { start: s.start + r.start, end: s.start + r.end } };
          break;
        }
      }
      continue;
    }

    // A time word ("ASAP", "soon") belongs to the one date question, whatever point it sits in.
    const timeWords = vagueSpans.filter((s) => flags.some((f) => overlaps(f, s) && f.category === "time"));
    if (!contradiction && timeWords.length > 0 && timeWords.length === vagueSpans.length && !codes.has("hedge") && !codes.has("deferral") && !codes.has("condition")) {
      date.points.push(p.id);
      date.anchor = Math.min(date.anchor, anchor);
      if (!date.vague) date.vague = { term: timeWords[0] as Span, anchor };
      continue;
    }

    const rung = rungOf(p.topic);
    const qSpan = p.evidence.spans[0] as Span;
    if (replyConflict?.other) {
      const key = `c:r${qSpan.start}-${qSpan.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cand({
        id: key, rung, tier: 1, anchor, source: "clarify", frame: "contradiction", note: T.reply_conflict.note,
        text: fill(T.reply_conflict.text, { quote: quoteOf(quote, max), other: quoteOf(replyConflict.other.quote, max) }),
        points: [p.id], quotes: [qSpan],
      });
      continue;
    }
    if (contradiction) {
      const key = [qSpan.start, (contradiction.spans[0] as Span).start].sort((x, y) => x - y).join("-");
      if (seen.has(`x${key}`)) continue;
      seen.add(`x${key}`);
      const other = contradiction.spans[0] as Span;
      cand({
        id: `c:x${key}`, rung, tier: 1, anchor, source: "clarify", frame: "contradiction", note: T.contradiction.note,
        text: fill(T.contradiction.text, { quote: quoteOf(quote, max), other: quoteOf(slice(other), max) }),
        points: [p.id, ...v.points.filter((o) => o.id !== p.id && o.evidence.spans.some((s) => overlaps(s, other))).map((o) => o.id)],
        quotes: [qSpan, other],
      });
      continue;
    }
    const key = `c:${qSpan.start}-${qSpan.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (codes.has("uncertain_exclusion") || codes.has("hedge") || codes.has("deferral") || codes.has("condition")) {
      const t = codes.has("uncertain_exclusion") ? T.uncertain_exclusion : T.unsettled;
      const span = clauseOf(p, UNSETTLED);
      cand({ id: key, rung, tier: 1, anchor, source: "clarify", frame: codes.has("uncertain_exclusion") ? "uncertain_exclusion" : "unsettled", note: t.note, text: fill(t.text, { quote: quoteOf(slice(span), max) }), points: [p.id], quotes: [span] });
    } else if (vagueSpans.length > 0) {
      const term = vagueSpans[0] as Span;
      const flag = flags.find((f) => overlaps(f, term));
      const category = flag?.category ?? "subjective";
      const word = flag ?? term;
      const span = clauseOf(p, new Set(["vague"]));
      // Quote the client's phrase when it says more than the vague word itself.
      const inPoint = span.end - span.start > word.end - word.start + 2;
      cand({
        id: key, rung, tier: 1, anchor, source: "clarify", note: `${quoteOf(slice(word), max)} can be read in more than one way`,
        text: inPoint
          ? fill(kb.vagueInPoint[category], { quote: quoteOf(slice(span), max), term: quoteOf(slice(word), max) })
          : fill(kb.vague[category], { term: quoteOf(slice(word), max) }),
        points: [p.id], flags: flag ? [flag.id] : [], quotes: inPoint ? [span] : [word],
      });
    } else {
      const coreId = kb.topicCore[p.topic];
      const core = coreId ? cov.core.find((c) => c.id === coreId) : undefined;
      const ask = core ? fill(core.askByType[type] ?? core.ask, vars) : null;
      cand({
        id: key, rung, tier: 1, anchor, source: "clarify", note: T.follow_up.note,
        text: ask ? fill(T.follow_up.text, { quote: quoteOf(quote, max), ask }) : fill(T.follow_up_open.text, { quote: quoteOf(quote, max) }),
        points: [p.id], quotes: [qSpan],
      });
    }
  }

  /* --- 2. confirmed dates that were asked as a question ("Can you finish by 15 January?") */
  for (const p of v.points) {
    if (p.label !== "confirmed" || p.topic !== "date" || !p.notes.some((n) => n.code === "asked_as_question")) continue;
    if (!date.asked) date.asked = p;
    date.points.push(p.id);
    date.anchor = Math.min(date.anchor, startOf(p));
  }

  /* --- 3. vague words that no unclear or out-of-scope point already covers */
  const loose: VagueFlag[] = flags.filter((f) => !handled.some((s) => overlaps(s, f)) && withPoints.has(sentenceAt(f.start)));
  for (const f of loose) {
    if (f.category === "time") {
      date.flags.push(f.id);
      date.anchor = Math.min(date.anchor, f.start);
      if (!date.vague) date.vague = { term: f, anchor: f.start };
    } else if (f.category === "subjective") {
      style.any = true;
      style.flags.push(f.id);
      style.anchor = Math.min(style.anchor, f.start);
      if (!style.terms.some((t) => overlaps(t, f))) style.terms.push(f);
      if (!style.ref) {
        const unit = a.units.find((u) => f.start >= u.start && f.start < u.end);
        const r = unit ? referenceOf(unit.text) : null;
        if (unit && r) style.ref = { ref: r.ref, span: { start: unit.start + r.start, end: unit.start + r.end } };
      }
    } else {
      cand({
        id: `v:${f.start}-${f.end}`, rung: "style", tier: 1, anchor: f.start, source: "vague",
        note: `${quoteOf(f.text, max)} can be read in more than one way`,
        text: fill(kb.vague[f.category], { term: quoteOf(f.text, max) }), flags: [f.id], quotes: [f],
      });
    }
  }

  /* --- 4. missing items, with merges */
  const pending = new Map<string, MissingItem>();
  for (const m of coverage.missing) {
    if (m.id === "dates") date.missing = m;
    else if (m.rank === "style") style.asks.push(m);
    else pending.set(m.id, m);
  }
  const anchorOfMissing = (m: MissingItem): number => {
    const starts = m.parentPointIds.map((id) => byPointId.get(id)).filter((p): p is ReviewPoint => !!p).map(startOf);
    return starts.length > 0 ? Math.min(...starts) : Infinity;
  };
  for (const g of kb.merges) {
    const members = g.members.map((id) => pending.get(id));
    if (members.some((m) => !m)) continue;
    const ms = members as MissingItem[];
    const first = ms[0] as MissingItem;
    for (const m of ms) pending.delete(m.id);
    let mergeAsk = g.ask ? fill(g.ask, vars) : first.ask;
    if (isWebApp && g.id === "content_updates") {
      mergeAsk = "Who will provide any existing data, text or assets, when can we have them, and who will maintain the web app after launch?";
    }
    cand({
      id: `m:${ms.map((m) => m.id).join("+")}`,
      // The member listed first leads the wording, so its rung places the question.
      rung: first.rank,
      tier: Math.min(...ms.map(tierOf)) as 0 | 1 | 2,
      anchor: Math.min(...ms.map(anchorOfMissing)),
      text: mergeAsk,
      note: ms.find((m) => m.note)?.note ?? kb.rungNotes[first.rank],
      missing: ms.map((m) => m.id),
      source: "missing",
    });
  }
  for (const m of pending.values()) {
    cand({ id: `m:${m.id}`, rung: m.rank, tier: tierOf(m), anchor: anchorOfMissing(m), text: m.ask, note: m.note ?? kb.rungNotes[m.rank], missing: [m.id], source: "missing" });
  }

  /* --- 5. the date question: contradiction > vague word > unsettled > asked > missing */
  {
    const base = { rung: "when" as const, points: [...new Set(date.points)], flags: date.flags, missing: date.missing ? [date.missing.id] : [] };
    if (date.replyConflict) {
      const { p, other } = date.replyConflict;
      cand({ ...base, id: "date", tier: 1, anchor: date.anchor, source: "clarify", frame: "contradiction", note: T.reply_conflict.note, text: fill(T.reply_conflict.text, { quote: quoteOf(p.evidence.quote, max), other: quoteOf(other, max) }), quotes: [p.evidence.spans[0] as Span] });
    } else if (date.contradiction) {
      const { p, other } = date.contradiction;
      cand({ ...base, id: "date", tier: 1, anchor: date.anchor, source: "clarify", frame: "contradiction", note: T.contradiction.note, text: fill(T.contradiction.text, { quote: quoteOf(p.evidence.quote, max), other: quoteOf(slice(other), max) }), quotes: [p.evidence.spans[0] as Span, other] });
    } else if (date.vague) {
      cand({ ...base, id: "date", tier: 1, anchor: date.anchor, source: "clarify", note: T.date_vague.note, text: fill(T.date_vague.text, { ...vars, term: quoteOf(slice(date.vague.term), max) }), quotes: [date.vague.term] });
    } else if (date.unsettled) {
      const span = clauseOf(date.unsettled, UNSETTLED);
      cand({ ...base, id: "date", tier: 1, anchor: date.anchor, source: "clarify", frame: "date_fixed", note: T.date_unsettled.note, text: fill(T.date_unsettled.text, { quote: quoteOf(slice(span), max) }), quotes: [span] });
    } else if (date.asked) {
      const p = date.asked;
      const found = DATE_RE.exec(p.evidence.quote);
      const span = found ? { start: (p.evidence.spans[0]?.start ?? 0) + found.index, end: (p.evidence.spans[0]?.start ?? 0) + found.index + found[0].length } : null;
      const t = found ? T.date_asked : T.date_asked_nodate;
      cand({ ...base, id: "date", tier: 1, anchor: date.anchor, source: "clarify", frame: "date_asked", note: t.note, text: fill(t.text, { ...vars, date: found ? ws(found[0]) : "" }), quotes: span && slice(span) === found?.[0] ? [span] : [] });
    } else if (date.missing) {
      const m = date.missing;
      cand({ ...base, id: "date", tier: 0, anchor: Infinity, source: "missing", note: m.note ?? kb.rungNotes.when, text: m.ask });
    }
  }

  /* --- 6. the style question, with logo and colours appended */
  if (style.any || style.asks.length > 0) {
    let lead = "";
    let note = kb.rungNotes.style;
    const quotes: Span[] = [];
    if (style.ref) {
      lead = fill(T.style_reference.text, { ref: style.ref.ref });
      note = T.style_reference.note;
      quotes.push(style.ref.span);
    } else if (style.terms.length > 0) {
      const terms = style.terms.sort((x, y) => x.start - y.start).slice(0, 3);
      lead = fill(T.style_vague.text, { ...vars, terms: listOf(terms.map((s) => quoteOf(slice(s), max))) });
      note = T.style_vague.note;
      quotes.push(...terms);
    } else if (style.any) {
      lead = fill(T.style_open.text, vars);
    }
    const asks = style.asks.map((m) => m.ask);
    cand({
      id: "style",
      rung: "style",
      tier: style.any ? 1 : Math.min(...style.asks.map(tierOf)) as 0 | 1 | 2,
      anchor: style.anchor,
      text: [lead, ...asks].filter(Boolean).join(" "),
      note: lead ? note : style.asks[0]?.note ?? kb.rungNotes.style,
      missing: style.asks.map((m) => m.id),
      points: style.points,
      flags: style.flags,
      quotes,
      source: style.any ? "clarify" : "missing",
    });
  }

  /* --- one question per wording: identical texts merge, keeping the earlier place */
  const unique: Candidate[] = [];
  for (const c of out) {
    const same = unique.find((u) => u.text === c.text);
    if (!same) {
      unique.push(c);
      continue;
    }
    same.missing.push(...c.missing.filter((x) => !same.missing.includes(x)));
    same.points.push(...c.points.filter((x) => !same.points.includes(x)));
    same.flags.push(...c.flags.filter((x) => !same.flags.includes(x)));
  }

  /* --- rank and cap */
  const order = unique.map((c, i) => [c, i] as const);
  order.sort(([x, i], [y, j]) => RANKS.indexOf(x.rung) - RANKS.indexOf(y.rung) || x.tier - y.tier || x.anchor - y.anchor || i - j);
  const ranked: Question[] = order.map(([c]) => ({
    id: c.id,
    rung: c.rung,
    text: c.text,
    note: c.note,
    options: optionsOf(c.text),
    covers: { missing: c.missing, points: c.points, flags: c.flags },
    quotes: c.quotes,
    source: c.source,
    frame: c.frame,
  }));
  return { questions: ranked.slice(0, kb.maxQuestions), overflow: ranked.slice(kb.maxQuestions), version: kb.version };
}

/* ------------------------------------------------------------------ edits (Rule 6) and the message */

export interface QuestionEdits {
  /** New wording by question id. An empty text removes the question. */
  readonly text?: Readonly<Record<string, string>>;
  readonly removed?: readonly string[];
  /** Questions the user wrote. They are kept; generated questions fill the remaining places. */
  readonly added?: ReadonlyArray<{ readonly id: string; readonly text: string }>;
}

export interface ShownQuestion extends Question {
  /** "edited": ✎ Edited by you · "added": ✎ Added by you. */
  readonly edit: "none" | "edited" | "added";
}

export interface ShownQuestions {
  readonly questions: readonly ShownQuestion[];
  /** Generated questions that do not fit under the cap. */
  readonly overflow: readonly Question[];
}

/** Apply the user's edits, keeping the cap: a removed question lets the next one move up. */
export function applyQuestionEdits(set: QuestionSet, edits: QuestionEdits = {}, max: number = MAX_QUESTIONS): ShownQuestions {
  const removed = new Set(edits.removed ?? []);
  for (const [id, t] of Object.entries(edits.text ?? {})) if (ws(t) === "") removed.add(id);
  const added: ShownQuestion[] = (edits.added ?? [])
    .map((q) => ({ ...q, text: ws(q.text) }))
    .filter((q) => q.text !== "" && !removed.has(q.id))
    .slice(0, max)
    .map((q) => ({ id: q.id, rung: "style", text: q.text, note: "added by you", options: optionsOf(q.text), covers: { missing: [], points: [], flags: [] }, quotes: [], source: "user", frame: "open", edit: "added" }));
  const generated = [...set.questions, ...set.overflow].filter((q) => !removed.has(q.id));
  const room = Math.max(0, max - added.length);
  const shown: ShownQuestion[] = generated.slice(0, room).map((q) => {
    const t = edits.text?.[q.id];
    return t !== undefined && ws(t) !== q.text ? { ...q, text: ws(t), options: optionsOf(ws(t)), quotes: [], edit: "edited" } : { ...q, edit: "none" };
  });
  return { questions: [...shown, ...added], overflow: generated.slice(room) };
}

/** The message the user pastes into the client's chat. Ranking notes are never included. */
export function composeQuestionMessage(questions: ReadonlyArray<Pick<Question, "text">>, opening: string = QUESTION_OPENING): string {
  if (questions.length === 0) return "";
  const list = questions.map((q, i) => `${i + 1}. ${ws(q.text)}`).join("\n");
  const head = ws(opening);
  return head ? `${head}\n\n${list}` : list;
}
