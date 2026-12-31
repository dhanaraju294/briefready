/**
 * Client-reply round (plan I3, Module 12): match the client's answer to the questions that were
 * sent, and settle only what each answer addresses.
 *
 *   1. Align      each part of the reply to the question it answers: by its number (“2) Live”),
 *                 by a quoted question (“> What should the Contact page show?”), because only one
 *                 question was sent, or, for text in no numbered or quoted block, because its words
 *                 can only belong to one question's open decisions (“We use Razorpay”).
 *   2. Slots      a question settles named things: Missing decisions (and constraint parts),
 *                 Unclear points, vague words. A merged question (“How should customers pay …?
 *                 Do you use a provider such as Razorpay?”) has one slot per decision, and an
 *                 answer settles a slot only when its words address that slot. “Razorpay”
 *                 settles the provider, never the payment methods or refunds.
 *   3. Read       closed questions by their two readings (“live” or “first look”, “include” or
 *                 “later”), with yes/no and negation handled; open questions take the answer as
 *                 the value.
 *   4. Verify     every answer becomes a proposal citing reply units (R1…) and goes through the
 *                 same verifier as the request: citation, guard, vague words, added detail. A
 *                 hedged answer (“maybe UPI”) or a vague one (“something nice”) does not settle
 *                 anything; a non-answer (“not sure yet, will tell you”) leaves the field as it was.
 *
 * Pure and deterministic: the same reply and the same sent questions always give the same result.
 */
import { z } from "zod";
import type { PointReply, ResolutionEffect, Span, Topic } from "../model";
import { TOPICS } from "../model";
import type { CoverageReport } from "../gaps/coverage";
import { coverageKnowledge, TermSet } from "../gaps/knowledge";
import RAW from "../lexicon/reply.json";
import { DATE_RE, type QuestionFrame, type QuestionSource, type ShownQuestion } from "../questions/questions";
import type { VagueFlag } from "../scan/scan";
import { tokenize } from "../scan/tokens";
import type { Unit } from "../text/units";
import { stem } from "../verify/support";
import { verifyItems, type ReviewPoint, type SourceAnalysis } from "../verify/verify";

/* ------------------------------------------------------------------ knowledge */

const Alt = z.object({ effect: z.enum(["confirm", "exclude", "keep"]), cues: z.array(z.string().min(1)).min(1) });
const Frame = z.object({ first: Alt, second: Alt, yes: z.enum(["first", "second"]), no: z.enum(["first", "second"]) });

const ReplyKnowledgeSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  basis: z.string(),
  pleasantries: z.array(z.string().min(1)),
  signOffs: z.array(z.string().min(1)),
  nonAnswers: z.array(z.string().min(1)),
  yes: z.array(z.string().min(1)),
  no: z.array(z.string().min(1)),
  /** Words that may come before a non-answer (“I'm still not sure”). */
  leadIns: z.array(z.string().min(1)),
  /** A leading “Yes,” is dropped from an open answer's value (“Yes, we have a logo”); “No,” is kept. */
  softYes: z.array(z.string().min(1)),
  frames: z.object({ date_asked: Frame, date_fixed: Frame, unsettled: Frame, uncertain_exclusion: Frame }),
  slotTopics: z.record(z.string(), z.enum(TOPICS)),
  slotCues: z.record(z.string(), z.array(z.string().min(1))),
});
export type ReplyKnowledge = z.infer<typeof ReplyKnowledgeSchema>;
export const REPLY_KNOWLEDGE: ReplyKnowledge = ReplyKnowledgeSchema.parse(RAW);

type ClosedFrame = keyof ReplyKnowledge["frames"];
const CLOSED: ReadonlySet<QuestionFrame> = new Set<QuestionFrame>(["date_asked", "date_fixed", "unsettled", "uncertain_exclusion"]);

interface Compiled {
  readonly nonAnswers: TermSet;
  readonly yes: TermSet;
  readonly no: TermSet;
  readonly frames: Record<ClosedFrame, { first: TermSet; second: TermSet }>;
  readonly cues: ReadonlyMap<string, TermSet>;
}
let compiled: Compiled | undefined;
function kb(): Compiled {
  if (compiled) return compiled;
  const k = REPLY_KNOWLEDGE;
  const frames = {} as Record<ClosedFrame, { first: TermSet; second: TermSet }>;
  for (const f of Object.keys(k.frames) as ClosedFrame[]) frames[f] = { first: new TermSet(k.frames[f].first.cues), second: new TermSet(k.frames[f].second.cues) };
  compiled = {
    nonAnswers: new TermSet(k.nonAnswers),
    yes: new TermSet(k.yes),
    no: new TermSet(k.no),
    frames,
    cues: new Map(Object.entries(k.slotCues).map(([id, terms]) => [id, new TermSet(terms)])),
  };
  return compiled;
}

/* ------------------------------------------------------------------ inputs and outputs */

/** A question as the client received it: its number in the copied message, and what it settles. */
export interface SentQuestion {
  readonly n: number;
  readonly id: string;
  readonly text: string;
  readonly frame: QuestionFrame;
  readonly source: QuestionSource;
  readonly covers: { readonly missing: readonly string[]; readonly points: readonly string[]; readonly flags: readonly string[] };
}

/** Snapshot the questions as they were copied: numbering follows the message (1., 2., …). */
export function sentQuestions(questions: readonly ShownQuestion[]): SentQuestion[] {
  return questions.map((q, i) => ({
    n: i + 1,
    id: q.id,
    text: q.text,
    frame: q.edit === "added" ? "open" : q.frame,
    source: q.source,
    covers: { missing: [...q.covers.missing], points: [...q.covers.points], flags: [...q.covers.flags] },
  }));
}

export type SlotKind = "missing" | "part" | "point" | "flag";

/** One thing a question settles. */
export interface Slot {
  /** Coverage key (entry id or `core.part`), point id, or flag id. */
  readonly id: string;
  readonly kind: SlotKind;
  readonly topic: Topic;
}

export type BlockHow = "number" | "quoted" | "only_question" | "topic";
export type AnswerStatus = "answered" | "partly" | "not_settled" | "unclear_which" | "no_answer";

/** What the reply says to one sent question. */
export interface AnswerBlock {
  readonly n: number;
  readonly questionId: string;
  readonly how: BlockHow | null;
  /** The client's answer words in the reply (number markers left out). */
  readonly spans: readonly Span[];
  readonly quote: string;
  readonly status: AnswerStatus;
  readonly slots: readonly Slot[];
  readonly settled: readonly string[];
  /** One plain line for the interface, when nothing or not everything was settled. */
  readonly why?: string;
}

export interface ReplyAnswers {
  readonly blocks: readonly AnswerBlock[];
  /** Answers as points on the reply (ids a1, a2 …), verified like any other point. */
  readonly answerPoints: readonly ReviewPoint[];
  /** Coverage key → answer point ids that settle it (Confirmed or Out of scope answers only). */
  readonly answers: ReadonlyMap<string, readonly string[]>;
  readonly resolutions: ReadonlyMap<string, PointReply>;
  readonly answeredFlags: ReadonlySet<string>;
  /** Reply units that repeat a question (quoted) and are never read as the client's statements. */
  readonly echoUnits: ReadonlySet<string>;
  /** Reply units matched to no question (they may still state something: the reply review reads them). */
  readonly free: readonly Unit[];
  /** Reply words already used by an answer: a statement read from them again would be a duplicate. */
  readonly consumed: readonly Span[];
  /**
   * An answer that gives a different date or amount than the request for the same point
   * (“the live date is 20 January” against “by 15 January”): answer point id → request point ids.
   * Neither side is settled; both are flagged and asked about.
   */
  readonly conflicts: ReadonlyMap<string, readonly string[]>;
  readonly version: string;
}

export interface AnswerInput {
  readonly reply: SourceAnalysis;
  readonly sent: readonly SentQuestion[];
  /** The request side, before the reply: points (after the user's corrections), coverage, flags. */
  readonly points: readonly ReviewPoint[];
  readonly coverage: CoverageReport | null;
  readonly flags: readonly VagueFlag[];
}

/* ------------------------------------------------------------------ text helpers */

const ws = (s: string): string => s.replace(/\s+/gu, " ").trim();
const STOP = new Set([
  "a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "at", "by", "with", "from", "it", "is", "are", "be", "this", "that", "as", "so",
  "do", "does", "you", "your", "we", "our", "i", "my", "me", "us", "what", "which", "who", "how", "when", "should", "would", "could", "can",
  "will", "there", "any", "have", "has", "already", "such", "like", "into", "about", "them", "they", "their", "it's", "its",
]);
function contentStems(text: string): Set<string> {
  return new Set(tokenize(text).filter((t) => t.isWord && !t.isNumber && t.norm.length >= 3 && !STOP.has(t.norm)).map((t) => stem(t.norm)));
}
const words = (text: string): number => tokenize(text).filter((t) => t.isWord).length;
const MONEY_RE = /(?:₹|\brs\.?|\binr)\s*\d|\d[\d,.]*\s*(?:k|l|lakh|lakhs|lac|thousand|crore)\b/iu;
const STRONG_NUM = /^\s*(?:(?:ans|answer)\s*[.:]?\s*)?[(#[]?\s*(\d{1,2})\s*[.):\]\-–—]+(?!\d)\s*/iu;
const Q_NUM = /^\s*(?:q|question)\s*(\d{1,2})\b[\s.:)\]\-–—]*/iu;
const WEAK_NUM = /^\s*(\d{1,2})\s+(?=\p{L})/u;

function marker(text: string): { n: number; length: number; strong: boolean } | null {
  const q = Q_NUM.exec(text) ?? STRONG_NUM.exec(text);
  if (q?.[1]) return { n: Number(q[1]), length: q[0].length, strong: true };
  const w = WEAK_NUM.exec(text);
  return w?.[1] ? { n: Number(w[1]), length: w[0].length, strong: false } : null;
}

/** The unit's words without punctuation, lowercased, for whole-unit phrase checks. */
const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/gu, " ").trim();

/* ------------------------------------------------------------------ 1. align */

interface Piece {
  readonly unit: Unit;
  readonly start: number;
  readonly end: number;
}

interface Aligned {
  readonly blocks: Map<number, { how: BlockHow; pieces: Piece[] }>;
  readonly echoes: Set<string>;
  readonly free: Unit[];
}

function align(reply: SourceAnalysis, sent: readonly SentQuestion[], slotCues: ReadonlyMap<number, (t: string) => boolean>): Aligned {
  const k = REPLY_KNOWLEDGE;
  const pleasant = new Set(k.pleasantries.map(bare));
  const signOffs = new Set(k.signOffs.map(bare));
  // A question, and each of its sentences: a client may quote either.
  const qStems = sent.map((q) => [q.text, ...q.text.split(/(?<=[?.!])\s+/u)].map(contentStems));
  const N = sent.length;
  const text = reply.source.text;
  const lineQuoted = (u: Unit): boolean => /^[ \t]*>/u.test(text.slice(text.lastIndexOf("\n", u.start - 1) + 1, u.end));

  const echoOf = (u: Unit): number | null | undefined => {
    const quoted = lineQuoted(u);
    const stems = contentStems(u.text.replace(/^\s*>+\s*/u, ""));
    let best = -1;
    let bestScore = 0;
    qStems.forEach((variants, i) => {
      for (const qs of variants) {
        if (qs.size === 0) continue;
        const shared = [...qs].filter((s) => stems.has(s)).length;
        const score = shared / qs.size;
        if (shared >= 3 && score > bestScore) {
          best = i;
          bestScore = score;
        }
      }
    });
    const echoesQuestion = best >= 0 && (bestScore >= 0.75 || (bestScore >= 0.5 && /\?\s*$/u.test(u.text)));
    if (echoesQuestion) return (sent[best] as SentQuestion).n;
    return quoted ? null : undefined;
  };

  // Bare "2 live" numbering counts only when at least two lines use it, in order.
  const weak = reply.units.map((u) => marker(u.text)).filter((m): m is NonNullable<typeof m> => !!m && !m.strong && m.n >= 1 && m.n <= N);
  const weakOk = weak.length >= 2 && weak.every((m, i) => i === 0 || m.n > (weak[i - 1] as typeof m).n);

  const blocks = new Map<number, { how: BlockHow; pieces: Piece[] }>();
  const echoes = new Set<string>();
  const free: Unit[] = [];
  const add = (n: number, how: BlockHow, p: Piece): void => {
    const b = blocks.get(n) ?? { how, pieces: [] };
    b.pieces.push(p);
    blocks.set(n, b);
  };

  let current: { n: number; how: BlockHow; paragraph: number } | null = null;
  let signedOff = false;
  for (const u of reply.units) {
    const plain = bare(u.text);
    if (signedOff && words(u.text) <= 4) continue; // the name under "Regards,"
    // "Regards," or "Regards, Ravi" on one line
    const head = plain.split(",")[0] ?? "";
    if (signOffs.has(plain) || (plain.includes(",") && signOffs.has(head) && words(u.text) <= head.split(" ").length + 3)) {
      signedOff = true;
      continue;
    }
    if (pleasant.has(plain) || plain === "") continue;

    const echo = echoOf(u);
    if (echo !== undefined) {
      echoes.add(u.id);
      current = echo === null ? current : { n: echo, how: "quoted", paragraph: u.paragraph };
      continue;
    }
    const m = marker(u.text);
    if (m && m.n >= 1 && m.n <= N && (m.strong || weakOk)) {
      current = { n: m.n, how: "number", paragraph: u.paragraph };
      if (u.start + m.length < u.end) add(m.n, "number", { unit: u, start: u.start + m.length, end: u.end });
      continue;
    }
    if (current && (current.how === "quoted" || u.paragraph === current.paragraph)) {
      add(current.n, current.how, { unit: u, start: u.start, end: u.end });
      continue;
    }
    free.push(u);
  }

  if (N === 1 && blocks.size === 0 && free.length > 0) {
    blocks.set(1, { how: "only_question", pieces: free.map((u) => ({ unit: u, start: u.start, end: u.end })) });
    return { blocks, echoes, free: [] };
  }

  // Text outside numbered or quoted blocks: belongs to a question only when its words fit one
  // question's open decisions and no other's.
  const left: Unit[] = [];
  for (const u of free) {
    const owners = sent.filter((q) => slotCues.get(q.n)?.(u.text));
    if (owners.length === 1) add((owners[0] as SentQuestion).n, "topic", { unit: u, start: u.start, end: u.end });
    else left.push(u);
  }
  for (const b of blocks.values()) b.pieces.sort((x, y) => x.start - y.start);
  return { blocks, echoes, free: left };
}

/* ------------------------------------------------------------------ 2. slots */

function slotsOf(q: SentQuestion, coverage: CoverageReport | null, points: ReadonlyMap<string, ReviewPoint>, flags: ReadonlyMap<string, VagueFlag>): Slot[] {
  const k = REPLY_KNOWLEDGE;
  const out: Slot[] = [];
  for (const id of q.covers.missing) {
    const entry = coverage?.entries.find((e) => e.id === id);
    if (!entry || !["missing", "partial", "unclear"].includes(entry.status)) continue;
    const open = entry.parts.filter((p) => p.status === "missing");
    if (open.length > 0) for (const p of open) out.push({ id: `${id}.${p.id}`, kind: "part", topic: k.slotTopics[`${id}.${p.id}`] ?? k.slotTopics[id] ?? "other" });
    else out.push({ id, kind: "missing", topic: k.slotTopics[id] ?? "other" });
  }
  const pointSpans: Span[] = [];
  for (const id of q.covers.points) {
    const p = points.get(id);
    if (!p) continue;
    pointSpans.push(...p.evidence.spans);
    out.push({ id, kind: "point", topic: p.topic });
  }
  for (const id of q.covers.flags) {
    const f = flags.get(id);
    // A vague word inside a point the question already settles is answered with that point.
    if (!f || pointSpans.some((s) => s.start <= f.start && f.end <= s.end)) continue;
    out.push({ id, kind: "flag", topic: f.category === "time" ? "date" : f.category === "subjective" ? "style" : "other" });
  }
  return out;
}

function cueTest(slot: Slot, points: ReadonlyMap<string, ReviewPoint>, flags: ReadonlyMap<string, VagueFlag>): (text: string) => boolean {
  const c = kb();
  const sets: TermSet[] = [];
  const cov = coverageKnowledge();
  let date = slot.topic === "date";
  let money = false;
  if (slot.kind === "missing" || slot.kind === "part") {
    const [entryId, partId] = slot.id.split(".");
    const core = cov.core.find((x) => x.id === entryId);
    if (core && partId) {
      const part = core.parts.find((p) => p.id === partId);
      if (part) sets.push(part.terms);
      money = partId === "budget";
    } else if (core) {
      for (const r of core.rules) if (r.terms) sets.push(r.terms);
    } else {
      const d = [...cov.features.flatMap((f) => f.details), ...Object.values(cov.packs).flatMap((p) => p.items)].find((x) => x.id === entryId);
      for (const r of d?.rules ?? []) if (r.terms) sets.push(r.terms);
    }
    const extra = c.cues.get(slot.id);
    if (extra) sets.push(extra);
  } else if (slot.kind === "point") {
    const p = points.get(slot.id);
    const extra = c.cues.get(`topic:${slot.topic}`);
    if (extra) sets.push(extra);
    const own = p ? [...contentStems(p.value)] : [];
    if (own.length > 0) sets.push(new TermSet(own));
  } else {
    const f = flags.get(slot.id);
    const extra = f ? c.cues.get(`flag:${f.category}`) : undefined;
    if (extra) sets.push(extra);
    date ||= f?.category === "time";
  }
  return (text: string) => sets.some((s) => s.test(text)) || (date && new RegExp(DATE_RE.source, "iu").test(text)) || (money && MONEY_RE.test(text));
}

/* ------------------------------------------------------------------ 3–4. read and verify */

interface Clause {
  readonly unit: Unit;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
let softYesRe: RegExp | undefined;
/** “UPI and cards, no cash on delivery”: what is wanted and what is not are two answers. */
const CLAUSE_BREAK = /;|,\s*(?=(?:but\s+)?(?:no|not|without|except)\b)/giu;

/** Pieces → clauses: one per unit, split again at semicolons and before a negation. Trailing punctuation and a leading “Yes,” are trimmed. */
function clausesOf(text: string, pieces: readonly Piece[]): Clause[] {
  softYesRe ??= new RegExp(`^(?:${REPLY_KNOWLEDGE.softYes.map(escapeRe).join("|")})\\s*[,.!:—–-]+\\s*`, "iu");
  const out: Clause[] = [];
  for (const p of pieces) {
    const raw = text.slice(p.start, p.end);
    const cuts: [number, number][] = [];
    let from = 0;
    for (const m of raw.matchAll(CLAUSE_BREAK)) {
      cuts.push([from, m.index]);
      from = m.index + m[0].length;
    }
    cuts.push([from, raw.length]);
    for (const [s, e] of cuts) {
      const part = raw.slice(s, e);
      const pad = part.length - part.trimStart().length;
      const yes = softYesRe.exec(part.slice(pad));
      const lead = pad + (yes && yes[0].length < part.trim().length ? yes[0].length : 0);
      const trimmed = part.slice(lead).replace(/[\s.,!]+$/u, "");
      const start = p.start + s + lead;
      if (trimmed.length > 0) out.push({ unit: p.unit, start, end: start + trimmed.length, text: trimmed });
    }
  }
  return out;
}

const isNonAnswer = (text: string): boolean => {
  const c = kb();
  const hits = c.nonAnswers.find(text);
  if (hits.length === 0) return false;
  // “Not sure about the colours yet”: the clause opens with the non-answer, whatever it names.
  let head = text.toLowerCase().replace(/^[\s,.!-]+/u, "");
  for (let changed = true; changed; ) {
    changed = false;
    for (const w of REPLY_KNOWLEDGE.leadIns) {
      if (head.startsWith(`${w} `) || head.startsWith(`${w},`)) {
        head = head.slice(w.length).replace(/^[\s,]+/u, "");
        changed = true;
      }
    }
  }
  const offset = text.length - head.length;
  if (hits.some((h) => h.start <= offset + 1 && h.start >= offset - 1)) return true;
  let rest = text;
  for (const h of [...hits].sort((a, b) => b.start - a.start)) rest = rest.slice(0, h.start) + rest.slice(h.end);
  // What is left besides the non-answer, yes/no and small words: nothing that answers.
  return contentStems(rest).size <= 1;
};

function polarity(text: string): "yes" | "no" | null {
  const c = kb();
  const head = text.slice(0, 24);
  const y = c.yes.find(head).some((h) => h.start <= 2);
  const n = c.no.find(head).some((h) => h.start <= 2);
  return y && !n ? "yes" : n && !y ? "no" : null;
}

function negatedAt(reply: SourceAnalysis, span: Span): boolean {
  return reply.scan.cues.some((c) => c.category === "NEGATION" && c.end <= span.start && span.start - c.end <= 12);
}

function doubted(reply: SourceAnalysis, within: readonly Span[], except: readonly Span[]): string | null {
  const inside = (s: Span) => within.some((w) => s.start >= w.start && s.end <= w.end);
  const cue = reply.scan.cues.find((c) => (c.category === "HEDGE" || c.category === "CONDITION") && inside(c) && !except.some((e) => c.start < e.end && e.start < c.end));
  return cue ? cue.text : null;
}

const q = (s: string): string => `“${ws(s).replace(/[.,;:!?]+$/u, "")}”`;

export function answerReply(input: AnswerInput): ReplyAnswers {
  const { reply, sent } = input;
  const text = reply.source.text;
  const pointById = new Map(input.points.map((p) => [p.id, p]));
  const flagById = new Map(input.flags.map((f) => [f.id, f]));

  const slotsByQ = new Map(sent.map((s) => [s.n, slotsOf(s, input.coverage, pointById, flagById)] as const));
  const cuesBySlot = new Map<string, (t: string) => boolean>();
  for (const slots of slotsByQ.values()) for (const s of slots) if (!cuesBySlot.has(s.id)) cuesBySlot.set(s.id, cueTest(s, pointById, flagById));
  // For alignment by words: open questions only (a closed question's "later" or "live" is too common).
  const qCue = new Map<number, (t: string) => boolean>();
  for (const s of sent) {
    if (CLOSED.has(s.frame) || s.frame === "contradiction") continue;
    const tests = (slotsByQ.get(s.n) ?? []).filter((x) => x.kind !== "point").map((x) => cuesBySlot.get(x.id) as (t: string) => boolean);
    if (tests.length > 0) qCue.set(s.n, (t) => tests.some((f) => f(t)));
  }

  const aligned = align(reply, sent, qCue);
  const blocks: AnswerBlock[] = [];
  const answerPoints: ReviewPoint[] = [];
  const answers = new Map<string, string[]>();
  const resolutions = new Map<string, PointReply>();
  const answeredFlags = new Set<string>();
  const usedSpans: Span[] = [];
  const conflicts = new Map<string, string[]>();

  /** Verify an answer as a point on the reply. Kept only when it settles something (or conflicts). */
  const made = new Map<string, ReviewPoint | null>();
  const propose = (topic: Topic, clauses: readonly Clause[]): ReviewPoint | null => {
    const key = `${topic}|${clauses.map((c) => `${c.start}-${c.end}`).join(",")}`;
    if (made.has(key)) return made.get(key) ?? null;
    const value = ws(clauses.map((c) => c.text).join("; ")).slice(0, 160);
    const units = [...new Set(clauses.map((c) => c.unit.id))].slice(0, 4);
    const phrase = clauses.length === 1 ? (clauses[0] as Clause).text : "";
    const v = verifyItems(reply, [{ topic, value, label: "confirmed", units, phrase, reason: "" }], "rules", "a");
    const p = v.points[0] ? { ...v.points[0], id: `a${made.size + 1}` } : null;
    made.set(key, p);
    return p;
  };
  const keep = (p: ReviewPoint): void => {
    if (answerPoints.some((x) => x.id === p.id)) return;
    answerPoints.push(p);
    usedSpans.push(...p.evidence.spans);
  };
  /** Kept points are numbered a1, a2 … in the order kept, so ids do not depend on discarded proposals. */
  const renumber = (): Map<string, string> => {
    const map = new Map<string, string>();
    answerPoints.forEach((p, i) => {
      map.set(p.id, `a${i + 1}`);
      answerPoints[i] = { ...p, id: `a${i + 1}` };
    });
    return map;
  };
  const settles = (p: ReviewPoint): boolean => p.label === "confirmed" || p.label === "out_of_scope";

  for (const s of sent) {
    const slots = slotsByQ.get(s.n) ?? [];
    const b = aligned.blocks.get(s.n);
    const base = { n: s.n, questionId: s.id, slots };
    if (!b || b.pieces.length === 0) {
      blocks.push({ ...base, how: null, spans: [], quote: "", status: "no_answer", settled: [] });
      continue;
    }
    const spans = b.pieces.map((p) => ({ start: p.start, end: p.end }));
    const quote = ws(b.pieces.map((p) => text.slice(p.start, p.end)).join(" "));
    const done = (status: AnswerStatus, settled: string[], why?: string): void => {
      blocks.push({ ...base, how: b.how, spans, quote, status, settled, ...(why ? { why } : {}) });
    };
    const units = [...new Set(b.pieces.map((p) => p.unit.id))];

    if (isNonAnswer(quote)) {
      done("not_settled", [], `The client wrote ${q(quote)}: nothing is settled yet.`);
      continue;
    }

    // A number is strong evidence, but clients renumber or skip. When the words fit exactly one other
    // question and nothing about its own, settle nothing and say so: a wrong field is worse than an open one.
    if (b.how === "number") {
      const own = CLOSED.has(s.frame)
        ? polarity(quote) !== null || kb().frames[s.frame as ClosedFrame].first.test(quote) || kb().frames[s.frame as ClosedFrame].second.test(quote)
        : (qCue.get(s.n)?.(quote) ?? true);
      const others = own ? [] : sent.filter((o) => o.n !== s.n && qCue.get(o.n)?.(quote));
      if (others.length === 1) {
        done("unclear_which", [], `Answer ${s.n} reads like an answer to question ${(others[0] as SentQuestion).n}. Check the numbering with the client.`);
        continue;
      }
    }

    /* closed questions: two readings */
    const dateInQuestion = new Set((s.text.match(new RegExp(DATE_RE.source, "giu")) ?? []).map((d) => d.toLowerCase()));
    const newDate = (quote.match(new RegExp(DATE_RE.source, "giu")) ?? []).some((d) => !dateInQuestion.has(d.toLowerCase()));
    if (CLOSED.has(s.frame) && !(s.frame.startsWith("date_") && newDate)) {
      const f = kb().frames[s.frame as ClosedFrame];
      const spec = REPLY_KNOWLEDGE.frames[s.frame as ClosedFrame];
      // Cue hits at their real place in the reply, so negation ("not live") can be checked.
      const live = (set: TermSet): Span[] =>
        b.pieces.flatMap((p) => set.find(text.slice(p.start, p.end)).map((h) => ({ start: p.start + h.start, end: p.start + h.end }))).filter((h) => !negatedAt(reply, h));
      // Across the two readings the longer phrase wins: “not now” is “later”, not “now”.
      const firstAll = live(f.first);
      const secondAll = live(f.second);
      const within = (h: Span, others: readonly Span[]) => others.some((o) => o.start <= h.start && h.end <= o.end && o.end - o.start > h.end - h.start);
      const first = firstAll.filter((h) => !within(h, secondAll));
      const second = secondAll.filter((h) => !within(h, firstAll));
      const pol = polarity(quote);
      let pick: "first" | "second" | null = null;
      if (first.length > 0 && second.length === 0) pick = "first";
      else if (second.length > 0 && first.length === 0) pick = "second";
      else if (pol) pick = spec[pol === "yes" ? "yes" : "no"];
      const pointSlots = slots.filter((x) => x.kind === "point");
      if (!pick || pointSlots.length === 0) {
        done("unclear_which", [], `The reply ${q(quote)} does not say which way.`);
        continue;
      }
      const chosen = pick === "first" ? first : second;
      const doubt = doubted(reply, spans, chosen);
      if (doubt) {
        done("not_settled", [], `The client wrote ${q(doubt)}, so it is not settled.`);
        continue;
      }
      const effect = spec[pick].effect;
      const as: ResolutionEffect = effect === "confirm" ? "confirmed" : effect === "exclude" ? "excluded" : "kept";
      // The quote is the part of the reply that carries the answer, word for word.
      const cue = chosen.length > 0 ? b.pieces.filter((p) => chosen.some((h) => p.start <= h.start && h.end <= p.end)) : [];
      const at = cue.length > 0 ? cue : b.pieces;
      const cueQuote = ws(text.slice((at[0] as Piece).start, (at[0] as Piece).end));
      const cueSpans = at.slice(0, 1).map((p) => ({ start: p.start, end: p.end }));
      for (const ps of pointSlots) resolutions.set(ps.id, { effect: as, quote: cueQuote, spans: cueSpans, unitIds: [(at[0] as Piece).unit.id], question: s.n });
      for (const fs of slots.filter((x) => x.kind === "flag")) answeredFlags.add(fs.id);
      usedSpans.push(...spans);
      done("answered", slots.map((x) => x.id));
      continue;
    }

    /* a choice between two things the client wrote */
    if (s.frame === "contradiction") {
      const sides = slots.filter((x) => x.kind === "point").map((x) => pointById.get(x.id)).filter((p): p is ReviewPoint => !!p);
      const answerStems = contentStems(quote);
      const scored = sides.map((p) => {
        const own = contentStems(p.evidence.quote);
        const others = new Set(sides.filter((o) => o !== p).flatMap((o) => [...contentStems(o.evidence.quote)]));
        return { p, score: [...own].filter((x) => !others.has(x) && answerStems.has(x)).length };
      });
      const best = Math.max(0, ...scored.map((x) => x.score));
      const winners = scored.filter((x) => x.score === best && best > 0);
      if (winners.length !== 1) {
        done("unclear_which", [], `The reply ${q(quote)} does not say which one.`);
        continue;
      }
      const win = (winners[0] as (typeof scored)[number]).p;
      for (const x of sides) resolutions.set(x.id, { effect: x === win ? "confirmed" : "replaced", quote, spans, unitIds: units, question: s.n });
      usedSpans.push(...spans);
      done("answered", slots.map((x) => x.id));
      continue;
    }

    /* open questions: the answer is the value; a merged question settles slot by slot */
    const clauses = clausesOf(text, b.pieces).filter((c) => !isNonAnswer(c.text) && substantive(c.text));
    if (clauses.length === 0 || slots.length === 0) {
      done(slots.length === 0 ? "answered" : "not_settled", [], slots.length === 0 ? undefined : `The reply ${q(quote)} does not answer this.`);
      continue;
    }
    const assigned = new Map<string, Clause[]>();
    if (slots.length === 1) assigned.set((slots[0] as Slot).id, clauses);
    else {
      const cands = clauses.map((c) => new Set(slots.filter((x) => cuesBySlot.get(x.id)?.(c.text)).map((x) => x.id)));
      // A slot named by one clause only is that clause's; a clause naming several gives up the
      // slots other clauses name alone (“The colours and photos. Yes, we have a logo.”).
      for (let pass = 0; pass < slots.length; pass++) {
        for (let i = 0; i < cands.length; i++) {
          const ci = cands[i] as Set<string>;
          if (ci.size !== 1) continue;
          const only = [...ci][0] as string;
          for (let j = 0; j < cands.length; j++) if (j !== i && (cands[j] as Set<string>).size > 1) (cands[j] as Set<string>).delete(only);
        }
      }
      const unassignedClauses = clauses.filter((_, i) => (cands[i] as Set<string>).size === 0);
      const named = new Set(cands.flatMap((c) => [...c]));
      const unnamed = slots.filter((x) => !named.has(x.id));
      if (unassignedClauses.length > 0 && unassignedClauses.length === unnamed.length) {
        // Answers in the order asked (“I'll send it. It changes every season.”).
        unassignedClauses.forEach((c, i) => cands[clauses.indexOf(c)]?.add((unnamed[i] as Slot).id));
      }
      clauses.forEach((c, i) => {
        for (const id of cands[i] as Set<string>) assigned.set(id, [...(assigned.get(id) ?? []), c]);
      });
    }
    if (assigned.size === 0) {
      done("unclear_which", [], `The reply ${q(quote)} does not say which part it answers.`);
      continue;
    }

    const settled: string[] = [];
    let firstWhy: string | undefined;
    for (const slot of slots) {
      const cs = assigned.get(slot.id);
      if (!cs) continue;
      // One point per clause, each with its own quote: “Phone, WhatsApp and the map. Opening hours too.”
      const ps = cs.map((c) => propose(slot.topic, [c])).filter((p): p is ReviewPoint => !!p);
      const open = ps.filter((p) => !settles(p));
      if (ps.length === 0 || open.length > 0) {
        // Any hedged or vague part leaves the whole decision as it was.
        firstWhy ??= open.flatMap((p) => p.reasons).find((r) => r.code !== "ai_unclear")?.text;
        continue;
      }
      // A different date or amount for the same point is a conflict, not an answer.
      const before = slot.kind === "point" ? pointById.get(slot.id) : undefined;
      const clashing = before ? ps.filter((p) => differs(before.value, p.value)) : [];
      if (before && clashing.length > 0) {
        for (const p of clashing) {
          keep(p);
          conflicts.set(p.id, [...(conflicts.get(p.id) ?? []), before.id]);
        }
        firstWhy ??= `The reply ${q((clashing[0] as ReviewPoint).evidence.quote)} differs from the request ${q(before.evidence.quote)}.`;
        continue;
      }
      for (const p of ps) keep(p);
      settled.push(slot.id);
      const lead = ps[0] as ReviewPoint;
      if (slot.kind === "missing" || slot.kind === "part") answers.set(slot.id, [...(answers.get(slot.id) ?? []), ...ps.map((p) => p.id)]);
      else if (slot.kind === "point") resolutions.set(slot.id, { effect: "clarified", quote: lead.evidence.quote, spans: ps.flatMap((p) => p.evidence.spans), unitIds: [...new Set(ps.flatMap((p) => p.evidence.unitIds))], question: s.n, answerPointId: lead.id });
      else answeredFlags.add(slot.id);
    }
    // Vague words inside a clarified point are answered with it.
    for (const id of q2flags(s, slots, settled, pointById, flagById)) answeredFlags.add(id);
    const status: AnswerStatus = settled.length === slots.length ? "answered" : settled.length > 0 ? "partly" : "not_settled";
    done(status, settled, status === "answered" ? undefined : firstWhy ?? (settled.length > 0 ? "Part of the question is still open." : `The reply ${q(quote)} does not settle this.`));
  }

  const ids = renumber();
  const to = (id: string): string => ids.get(id) ?? id;
  for (const [k, v] of answers) answers.set(k, v.map(to));
  for (const [k, r] of resolutions) if (r.answerPointId) resolutions.set(k, { ...r, answerPointId: to(r.answerPointId) });
  const renamed = new Map([...conflicts].map(([k, v]) => [to(k), v]));
  return {
    blocks,
    answerPoints,
    answers,
    resolutions,
    answeredFlags,
    echoUnits: aligned.echoes,
    free: aligned.free,
    consumed: usedSpans,
    conflicts: renamed,
    version: REPLY_KNOWLEDGE.version,
  };
}

/** Says something: a word of two letters or more that is not a bare yes or no (“x”, “Yes.” are not answers to an open question). */
function substantive(text: string): boolean {
  const c = kb();
  return tokenize(text).some((t) => t.isWord && (t.isNumber || (t.norm.length >= 2 && !c.yes.test(t.norm) && !c.no.test(t.norm))));
}

/** Both name a date (or an amount), and not the same one. */
function differs(before: string, after: string): boolean {
  const dates = (s: string) => new Set((s.match(new RegExp(DATE_RE.source, "giu")) ?? []).map((d) => d.toLowerCase().replace(/\s+/gu, " ")));
  const money = (s: string) => new Set((s.match(/(?:₹|\brs\.?|\binr)\s*[\d,]+(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:k|lakh|lakhs|lac|thousand)\b/giu) ?? []).map((m) => m.toLowerCase().replace(/[^\d.klahsthoun]/gu, "")));
  const clash = (a: Set<string>, b: Set<string>) => a.size > 0 && b.size > 0 && ![...b].some((x) => a.has(x));
  return clash(dates(before), dates(after)) || clash(money(before), money(after));
}

function q2flags(s: SentQuestion, slots: readonly Slot[], settled: readonly string[], points: ReadonlyMap<string, ReviewPoint>, flags: ReadonlyMap<string, VagueFlag>): string[] {
  const done = slots.filter((x) => x.kind === "point" && settled.includes(x.id)).flatMap((x) => points.get(x.id)?.evidence.spans ?? []);
  return s.covers.flags.filter((id) => {
    const f = flags.get(id);
    return !!f && done.some((sp) => sp.start <= f.start && f.end <= sp.end);
  });
}
