/**
 * Module 11 logic that the screens rely on, tested without a browser:
 *   edits.ts: every control's update, and that each listed change can be undone back to {}
 *   view.ts: counts, review list order, source marks, question links, counter, titles
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { outcomeFromRules } from "../../core/ai/assemble";
import { EDIT_TEXT_MAX, reviseReview, type ReviewEdits, type RevisedReview } from "../../core/brief/revise";
import { LIMITS } from "../../core/contracts";
import { MAX_QUESTIONS } from "../../core/questions/questions";
import { reviewWithRules } from "../../core/rules/review";
import { analyseSource, type SourceAnalysis } from "../../core/verify/verify";
import * as E from "../edits";
import { SAMPLES } from "../samples";
import {
  changeText,
  counterText,
  flagViews,
  LABEL_ORDER,
  LABELS,
  labelCounts,
  pointReason,
  questionLinks,
  requestTitle,
  reviewItems,
  sourcePieces,
  TYPE_ORDER,
  TYPE_WORDS,
  highlightAnnouncement,
  replyNote,
  replySummary,
  sideOf,
} from "../view";
import { sentQuestions } from "../../core/reply/answers";
import { prepareReply } from "../../core/reply/round";
import { formatBrief, formatChecklist, formatQuestions } from "../../core/export/format";

const sample = (id: string): string => {
  const s = SAMPLES.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s.text;
};
const BAKERY = sample("bakery");

function setup(text: string): { a: SourceAnalysis; review: (e?: ReviewEdits) => RevisedReview } {
  const a = analyseSource({ id: "src", text, kind: "request" });
  const o = outcomeFromRules(a, reviewWithRules(a, { reason: "ai_failed" }), "unavailable");
  return { a, review: (e: ReviewEdits = {}) => reviseReview({ analysis: a, outcome: o }, e) };
}

const point = (r: RevisedReview, value: RegExp) => {
  const p = r.verification.points.find((x) => value.test(x.value));
  if (!p) throw new Error(`no point ${value}`);
  return p;
};
const filledLine = (r: RevisedReview) => {
  const l = r.brief?.fields.flatMap((f) => f.lines).find((x) => x.provenance === "client");
  if (!l) throw new Error("no client line");
  return l;
};

/* ================================================================== edits */

describe("edits: each control is a pure update", () => {
  it("never mutates its input", () => {
    const e: ReviewEdits = Object.freeze({ relabels: Object.freeze({}) }) as ReviewEdits;
    expect(() => E.relabel(e, "p1", "unclear", "client said maybe")).not.toThrow();
    expect(e).toEqual({ relabels: {} });
  });

  it("relabel, dismiss and not-needed store a tidied reason", () => {
    let e: ReviewEdits = {};
    e = E.relabel(e, "p6", "out_of_scope", "  client   said later ");
    e = E.dismissFlag(e, "f1", "fine as is");
    e = E.markNotNeeded(e, "site_updates");
    e = E.markNotNeeded(e, "brand_assets", "  have a logo ");
    expect(e).toEqual({
      relabels: { p6: { label: "out_of_scope", reason: "client said later" } },
      dismissedFlags: { f1: { reason: "fine as is" } },
      notNeeded: { site_updates: {}, brand_assets: { reason: "have a logo" } },
    });
  });

  it("reasonProblem enforces 3 to 140 characters after trimming", () => {
    expect(E.reasonProblem("  a ")).toMatch(/at least 3/u);
    expect(E.reasonProblem("ok!")).toBeNull();
    expect(E.reasonProblem("x".repeat(141))).toMatch(/under 140/u);
  });

  it("setUserType sets and clears", () => {
    const e = E.setUserType({}, "ecommerce");
    expect(e).toEqual({ userType: "ecommerce" });
    expect(E.setUserType(e, null)).toEqual({});
  });

  it("brief lines: edit, remove as empty text, add, edit and drop an added line", () => {
    let e = E.setBriefLine({}, "L1", "  Home,   Menu ");
    expect(e.brief?.lines).toEqual({ L1: "Home, Menu" });
    e = E.removeBriefLine(e, "L2");
    expect(e.brief?.lines?.L2).toBe("");
    e = E.addBriefLine(e, "pages_features", "Gallery page", "ub-1");
    expect(e.brief?.added).toEqual([{ id: "ub-1", fieldId: "pages_features", text: "Gallery page" }]);
    e = E.setAddedBriefLine(e, "ub-1", "Gallery");
    expect(e.brief?.added?.[0]?.text).toBe("Gallery");
    e = E.setAddedBriefLine(e, "ub-1", "  ");
    expect(e.brief?.added).toBeUndefined();
    expect(E.addBriefLine({}, "x", "   ")).toEqual({});
  });

  it("checklist rows: edit, remove (drops any edit), add, edit and drop an added row", () => {
    let e = E.setChecklistRow({}, "c1", "Home page");
    e = E.removeChecklistRow(e, "c1");
    e = E.removeChecklistRow(e, "c1");
    expect(e.checklist).toEqual({ removed: ["c1"] });
    e = E.addChecklistRow(e, "Logo files", "uc-1");
    e = E.setAddedChecklistRow(e, "uc-1", "Logo");
    expect(e.checklist?.added).toEqual([{ id: "uc-1", text: "Logo" }]);
    expect(E.setAddedChecklistRow(e, "uc-1", "")).toEqual({ checklist: { removed: ["c1"] } });
  });

  it("questions: edit, remove, add, edit an added one, opening line", () => {
    let e = E.setQuestion({}, "q1", "Which pages?");
    e = E.removeQuestion(e, "q1");
    expect(e.questions).toEqual({ removed: ["q1"] });
    e = E.addQuestion(e, "Do you have a logo?", "uq-1");
    e = E.setAddedQuestion(e, "uq-1", "Do you have a logo file?");
    expect(e.questions?.added).toEqual([{ id: "uq-1", text: "Do you have a logo file?" }]);
    e = E.setOpening(e, "Hi!\n\nA few questions:");
    expect(e.opening).toBe("Hi! A few questions:");
    expect(E.setOpening({}, "").opening).toBe(""); // an empty opening is a choice, kept
  });

  it("text is clipped to the edit limit", () => {
    const long = "word ".repeat(200);
    expect(E.setBriefLine({}, "L", long).brief?.lines?.L?.length).toBe(EDIT_TEXT_MAX);
    expect(E.addQuestion({}, long, "q").questions?.added?.[0]?.text.length).toBe(EDIT_TEXT_MAX);
    expect(E.setOpening({}, long).opening?.length).toBe(EDIT_TEXT_MAX);
  });

  it("new ids are unique and never carry the text", () => {
    const ids = new Set(Array.from({ length: 200 }, () => E.newEditId("q")));
    expect(ids.size).toBe(200);
    expect([...ids].every((id) => /^uq-[a-z0-9]+-[a-z0-9]+$/u.test(id))).toBe(true);
  });
});

describe("edits: every listed change undoes back to the client's review", () => {
  const { review } = setup(BAKERY);
  const base = review();

  function everything(): ReviewEdits {
    const p6 = point(base, /online ordering/iu);
    const flag = base.flags[0];
    const [q1, q2] = base.questions.questions;
    // Independent targets: marking a gap not needed drops the question that asks about it, and a
    // removed brief line takes its checklist row with it (tested separately below).
    const asked = new Set([...(q1?.covers.missing ?? []), ...(q2?.covers.missing ?? [])]);
    const miss = base.coverage?.missing.find((m) => m.dismissible && !asked.has(m.id));
    const row = base.checklist?.rows.at(-1);
    if (!flag || !miss || !row || !q1 || !q2 || !base.brief) throw new Error("bakery shape changed");
    let e: ReviewEdits = {};
    e = E.setUserType(e, "ecommerce");
    e = E.relabel(e, p6.id, "out_of_scope", "client said not now");
    e = E.dismissFlag(e, flag.id, "client explained it");
    e = E.markNotNeeded(e, miss.id, "handled later");
    e = E.setBriefLine(e, filledLine(base).id, "Edited by me");
    e = E.addBriefLine(e, base.brief.fields[0]!.id, "An added line", "ub-1");
    e = E.setChecklistRow(e, row.id, "Edited row");
    e = E.addChecklistRow(e, "Added row", "uc-1");
    e = E.setQuestion(e, q1.id, "My own wording?");
    e = E.removeQuestion(e, q2.id);
    e = E.addQuestion(e, "Anything else?", "uq-1");
    e = E.setOpening(e, "Hello again,");
    return e;
  }

  it("lists one change per kind for the full set of edits", () => {
    const kinds = new Set(review(everything()).changes.map((c) => c.kind));
    for (const k of ["type", "relabel", "flag_dismissed", "not_needed", "brief_edited", "brief_added", "checklist_edited", "checklist_added", "question_edited", "question_removed", "question_added", "opening_edited"] as const) {
      expect(kinds, k).toContain(k);
    }
    for (const c of review(everything()).changes) expect(changeText(c.kind)).not.toBe("Change");
  });

  it("undoing every listed change, in any order, returns {} and the original review", () => {
    const all = everything();
    const changes = review(all).changes;
    fc.assert(
      fc.property(fc.shuffledSubarray([...changes], { minLength: changes.length, maxLength: changes.length }), (order) => {
        const e = order.reduce((acc, c) => E.undoChange(acc, c), all);
        expect(e).toEqual({});
        expect(review(e)).toEqual(base);
      }),
      { numRuns: 30 },
    );
  });

  it("undoing one change leaves every other change in place", () => {
    const all = everything();
    const changes = review(all).changes;
    for (const c of changes) {
      const left = review(E.undoChange(all, c)).changes;
      expect(left).toHaveLength(changes.length - 1);
      expect(left.some((x) => x.kind === c.kind && x.id === c.id)).toBe(false);
    }
  });

  it("a removed brief line and a removed checklist row also undo", () => {
    const row = base.checklist?.rows.at(-1);
    if (!row) throw new Error("no row");
    const e = E.removeChecklistRow(E.removeBriefLine({}, filledLine(base).id), row.id);
    const changes = review(e).changes;
    expect(changes.map((c) => c.kind).sort()).toEqual(["brief_removed", "checklist_removed"]);
    expect(changes.reduce((acc, c) => E.undoChange(acc, c), e)).toEqual({});
  });
});

/* ================================================================== view */

describe("view: labels and counts", () => {
  it("every label has a word and a symbol, so colour is never the only signal", () => {
    for (const k of LABEL_ORDER) {
      expect(LABELS[k].word.length).toBeGreaterThan(0);
      expect(LABELS[k].symbol.length).toBeGreaterThan(0);
    }
    expect(new Set(LABEL_ORDER.map((k) => LABELS[k].symbol)).size).toBe(LABEL_ORDER.length);
    expect(TYPE_ORDER.map((t) => TYPE_WORDS[t])).toEqual(["Website", "Online shop", "Mobile app", "Other project"]);
  });

  it("counts the Bakery review as the plan's walkthrough does", () => {
    const r = setup(BAKERY).review();
    expect(labelCounts(r)).toEqual({ confirmed: 6, unclear: 3, missing: 6, out_of_scope: 2 });
  });

  it("counts follow a relabel and a not-needed mark", () => {
    const { review } = setup(BAKERY);
    const base = review();
    const p = point(base, /clean and modern/iu);
    const miss = base.coverage?.missing.find((m) => m.dismissible);
    if (!miss) throw new Error("no dismissible");
    const r = review(E.markNotNeeded(E.relabel({}, p.id, "confirmed", "client sent a reference"), miss.id));
    const before = labelCounts(base);
    const after = labelCounts(r);
    expect(after.unclear).toBe(before.unclear - 1);
    expect(after.confirmed).toBe(before.confirmed + 1);
    expect(after.missing).toBe(before.missing - 1);
  });
});

describe("view: the review list", () => {
  const r = setup(BAKERY).review();
  const items = reviewItems(r);

  it("groups by label in order, then by where the client wrote it", () => {
    const labels = items.map((i) => i.label);
    const rank = (l: string) => LABEL_ORDER.indexOf(l as (typeof LABEL_ORDER)[number]);
    expect(labels.map(rank)).toEqual([...labels.map(rank)].sort((a, b) => a - b));
    for (const label of ["confirmed", "unclear", "out_of_scope"] as const) {
      const starts = items.flatMap((i) => (i.kind === "point" && i.label === label ? [i.point.evidence.spans[0]?.start ?? 0] : []));
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
    }
  });

  it("shows every point and Missing item exactly once with unique keys", () => {
    expect(items).toHaveLength(r.verification.points.length + (r.coverage?.missing.length ?? 0));
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("filters to one label", () => {
    for (const k of LABEL_ORDER) {
      const f = reviewItems(r, k);
      expect(f.every((i) => i.label === k)).toBe(true);
      expect(f).toHaveLength(labelCounts(r)[k]);
    }
  });

  it("links rows and vague words to the question that asks about them", () => {
    const links = questionLinks(r);
    const n = r.questions.questions.length;
    expect(n).toBeLessThanOrEqual(MAX_QUESTIONS);
    for (const i of items) if (i.question !== null) expect(i.question).toBeGreaterThanOrEqual(1), expect(i.question).toBeLessThanOrEqual(n);
    expect(items.filter((i) => i.kind === "missing" && i.question !== null).length).toBeGreaterThan(0);
    for (const v of flagViews(r)) expect(v.question).toBe(links.flags.get(v.flag.id) ?? null);
    const starts = flagViews(r).map((v) => v.flag.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("every downgraded point has a one-line reason; confirmed points have none", () => {
    for (const p of r.verification.points) {
      if (p.label === "confirmed") expect(pointReason(p)).toBeNull();
      else expect(pointReason(p)?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("view: source marks", () => {
  const { review } = setup(BAKERY);
  const r = review();

  it("pieces tile the request exactly, in order", () => {
    const pieces = sourcePieces(BAKERY, r, null);
    expect(pieces.map((p) => p.text).join("")).toBe(BAKERY);
    pieces.forEach((p, i) => {
      expect(BAKERY.slice(p.start, p.end)).toBe(p.text);
      if (i > 0) expect(p.start).toBe(pieces[i - 1]?.end);
    });
  });

  it("marks each quote in its label, the words that changed a label, and vague words", () => {
    const pieces = sourcePieces(BAKERY, r, null);
    const kindAt = (word: string) => pieces.find((p) => p.text.includes(word))?.kind ?? null;
    expect(kindAt("nephew")).toBe("confirmed");
    expect(kindAt("Maybe")).toBe("trigger");
    expect(kindAt("blog")).toBe("out_of_scope");
    expect(["unclear", "vague"]).toContain(kindAt("simple")); // same dotted mark either way
    expect(kindAt("clean and modern")).toBe("unclear");
    expect(kindAt("Hi!")).toBeNull();
  });

  it("selection marks only the selected point's pieces and keeps its ids", () => {
    const p = point(r, /photos/iu);
    const pieces = sourcePieces(BAKERY, r, p.id);
    const sel = pieces.filter((x) => x.selected);
    expect(sel.length).toBeGreaterThan(0);
    expect(sel.every((x) => x.pointIds.includes(p.id))).toBe(true);
    expect(sel.map((x) => x.text).join("")).toContain("photos");
    expect(sourcePieces(BAKERY, r, null).some((x) => x.selected)).toBe(false);
  });

  it("tiles every sample and any text that reaches the screen", () => {
    for (const s of SAMPLES) {
      const rr = setup(s.text).review();
      expect(sourcePieces(s.text, rr, null).map((p) => p.text).join("")).toBe(s.text);
    }
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 200 }), (t) => {
        const rr = setup(t).review();
        expect(sourcePieces(t, rr, null).map((p) => p.text).join("")).toBe(t);
      }),
      { numRuns: 40 },
    );
  });
});

describe("view: header and counter", () => {
  it("titles a request by its deliverable in the client's words", () => {
    expect(requestTitle(setup(BAKERY).review())).toMatch(/website for our bakery/iu);
    const long = `We need a ${"very ".repeat(20)}big website for our shop.`;
    expect(requestTitle(setup(long).review()).length).toBeLessThanOrEqual(60);
  });

  it("counter formats with Indian grouping and flags near and over the limit", () => {
    const max = LIMITS.maxRequestChars;
    expect(counterText("abc")).toEqual({ text: `3 / ${new Intl.NumberFormat("en-IN").format(max)}`, over: false, near: false });
    expect(counterText("a".repeat(Math.ceil(max * 0.9) + 1)).near).toBe(true);
    expect(counterText("a".repeat(max + 1)).over).toBe(true);
  });
});

describe("edits: cascades stay reversible", () => {
  const { review } = setup(BAKERY);
  const base = review();

  it("marking a gap not needed hides its question; undoing brings the question and its edit back", () => {
    const q = base.questions.questions.find((x) => x.covers.missing.length === 1 && x.covers.points.length === 0);
    const gap = q?.covers.missing[0];
    if (!q || !gap) throw new Error("no single-gap question");
    const edited = E.setQuestion({}, q.id, "My wording?");
    const both = E.markNotNeeded(edited, gap);
    expect(review(both).questions.questions.some((x) => x.id === q.id)).toBe(false);
    const back = review(E.undoChange(both, { kind: "not_needed", id: gap }));
    expect(back.questions.questions.find((x) => x.id === q.id)?.text).toBe("My wording?");
  });

  it("a gap marked not needed without a reason is kept, not silently dropped", () => {
    const gap = base.coverage?.missing.find((m) => m.dismissible);
    if (!gap) throw new Error("no gap");
    const e = E.markNotNeeded({}, gap.id, "   ");
    expect(e).toEqual({ notNeeded: { [gap.id]: {} } });
    expect(review(e).coverage?.missing.some((m) => m.id === gap.id)).toBe(false);
    expect(E.undoChange(e, { kind: "not_needed", id: gap.id })).toEqual({});
  });
});

describe("content security policy", () => {
  it("the build's meta policy and the hosting header are the same strict policy", async () => {
    const { readFileSync } = await import("node:fs");
    const { CSP } = await import("../../../vite.config");
    const vercel = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")) as { headers: { headers: { key: string; value: string }[] }[] };
    const header = vercel.headers[0]?.headers.find((h) => h.key === "Content-Security-Policy")?.value;
    expect(header).toBe(`${CSP}; frame-ancestors 'none'`);
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval|\*/u);
    for (const d of ["script-src 'self'", "style-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'"]) expect(CSP).toContain(d);
  });
});

/* ================================================================== client reply (Module 12) */

describe("view: the client's reply", () => {
  const { a } = setup(BAKERY);
  const o = outcomeFromRules(a, reviewWithRules(a, { reason: "ai_failed" }), "unavailable");
  const before = reviseReview({ analysis: a, outcome: o });
  const sent = sentQuestions(before.questions.questions);
  const text = "1. Phone, WhatsApp and the map.\n2. That is the live date.\n4. Not sure yet.";
  const round = prepareReply(text, sent);
  const r = reviseReview({ analysis: a, outcome: o, reply: round });

  it("request marks never use reply offsets, and reply marks only reply words", () => {
    const req = sourcePieces(BAKERY, r, null, "request");
    expect(req.map((p) => p.text).join("")).toBe(BAKERY);
    expect(req.flatMap((p) => p.pointIds).every((id) => !id.startsWith("a"))).toBe(true);
    const rep = sourcePieces(text, r, null, "reply");
    expect(rep.map((p) => p.text).join("")).toBe(text);
    const marked = rep.filter((p) => p.kind !== null);
    expect(marked.map((p) => p.text)).toEqual(expect.arrayContaining(["Phone, WhatsApp and the map", "That is the live date."]));
    expect(marked.find((p) => p.text.includes("live date"))?.pointIds).toEqual(["p10"]);
    expect(marked.some((p) => p.text.includes("Not sure"))).toBe(false);
  });

  it("the review list keeps request points first, then the reply's", () => {
    const confirmed = reviewItems(r, "confirmed").flatMap((it) => (it.kind === "point" ? [it.point] : []));
    const firstReply = confirmed.findIndex((p) => p.origin === "client_reply");
    expect(firstReply).toBeGreaterThan(0);
    expect(confirmed.slice(firstReply).every((p) => p.origin === "client_reply")).toBe(true);
  });

  it("summary, notes and announcements name the reply", () => {
    expect(replySummary(r)).toBe("2 answered · 4 still open");
    expect(replyNote(point(r, /15 January/u))).toBe("Confirmed · client reply · “That is the live date.”");
    const a1 = r.verification.points.find((p) => p.origin === "client_reply");
    expect(a1 && replyNote(a1)).toBe("Confirmed · client reply");
    expect(a1 && highlightAnnouncement(a1)).toMatch(/^Highlighted in the client's reply/u);
    expect(sideOf(point(r, /15 January/u))).toBe("request");
  });

  it("copied text tags reply lines “✓ client reply”; the client message has no tags", () => {
    const brief = formatBrief(r, "text");
    expect(brief).toContain("Phone, WhatsApp and the map (✓ client reply)");
    expect(formatChecklist(r, "text")).toContain("(✓ client reply)");
    expect(formatQuestions(r, "text")).not.toContain("client reply");
  });
});
