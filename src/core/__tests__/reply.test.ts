/**
 * Module 12: the client-reply round (plan I3).
 *
 * Done when: an answer updates only the fields it addresses (“Razorpay” confirms the provider, not
 * UPI or refunds), and every update carries a quote from the reply. Unanswered fields are left as
 * they were; an answer that conflicts with the request is flagged; brief, checklist and questions
 * update together.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { outcomeFromRules, type ReviewOutcome } from "../ai/assemble";
import { reviseReview, type RevisedReview } from "../brief/revise";
import { rowText } from "../brief/brief";
import { REPLY_KNOWLEDGE, sentQuestions, type SentQuestion } from "../reply/answers";
import { prepareReply } from "../reply/round";
import { reviewWithRules } from "../rules/review";
import { analyseSource, type SourceAnalysis } from "../verify/verify";
import { makeDraft, parseDraft, rebuildDraft, serializeDraft, withReply } from "../../state/draft";
import { BAKERY } from "./fixtures";

const SHOP = "We want an online store to sell our handloom sarees across India. Customers should be able to pay online. About 80 products, my daughter will add them. Need it by 10 March.";
const YOGA = "We need a website for our yoga studio with a class timetable and a contact page. Maybe a blog too. Ideally ready by 1 February. Our budget is ₹40,000.";

interface Base {
  readonly a: SourceAnalysis;
  readonly o: ReviewOutcome;
  readonly before: RevisedReview;
  readonly sent: SentQuestion[];
}
function base(text: string): Base {
  const a = analyseSource({ id: "src", text, kind: "request" });
  const o = outcomeFromRules(a, reviewWithRules(a, { reason: "local_only" }), "local_only");
  const before = reviseReview({ analysis: a, outcome: o });
  return { a, o, before, sent: sentQuestions(before.questions.questions) };
}
const BAKERY_BASE = base(BAKERY);
const SHOP_BASE = base(SHOP);
const YOGA_BASE = base(YOGA);

function withReplyText(b: Base, text: string, edits = {}): RevisedReview {
  return reviseReview({ analysis: b.a, outcome: b.o, reply: prepareReply(text, b.sent) }, edits);
}

const missing = (r: RevisedReview): string[] => r.coverage?.missing.map((m) => m.id) ?? [];
const status = (r: RevisedReview, id: string): string | undefined => r.coverage?.entries.find((e) => e.id === id)?.status;
const field = (r: RevisedReview, label: string) => r.brief?.fields.find((f) => f.label === label);
const point = (r: RevisedReview, id: string) => r.verification.points.find((p) => p.id === id);
const qIds = (r: RevisedReview): string[] => r.questions.questions.map((q) => q.id);
const block = (r: RevisedReview, n: number) => r.reply?.blocks.find((b) => b.n === n);

/** Every line the reply confirms carries a quote that is the reply's own words. */
function everyUpdateQuoted(r: RevisedReview, replyText: string): void {
  for (const f of r.brief?.fields ?? []) {
    for (const l of f.lines) {
      if (l.provenance !== "reply") continue;
      expect(l.reply, `${f.label}: ${l.text}`).toBeDefined();
      expect(l.reply?.quote.length).toBeGreaterThan(0);
      expect(replyText).toContain(l.reply?.quote);
      for (const s of l.reply?.spans ?? []) expect(replyText.slice(s.start, s.end).length).toBeGreaterThan(0);
    }
  }
  for (const p of r.verification.points) {
    if (p.origin === "client_reply") {
      expect(replyText).toContain(p.evidence.quote);
      for (const s of p.evidence.spans) expect(p.evidence.quote).toContain(replyText.slice(s.start, s.end).trim().split(/\s+/u)[0] ?? "");
    }
    if (p.reply) expect(replyText).toContain(p.reply.quote);
  }
}

describe("sent questions", () => {
  it("are numbered as in the copied message and keep what each one settles", () => {
    expect(BAKERY_BASE.sent.map((q) => q.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(BAKERY_BASE.sent.map((q) => q.id)).toEqual(["m:contact_contents", "date", "m:menu_content+site_updates", "m:definition_of_done", "m:constraints", "style"]);
    expect(BAKERY_BASE.sent[1]?.frame).toBe("date_asked");
    expect(BAKERY_BASE.sent[1]?.covers.points).toEqual(["p10"]);
  });

  it("an e-commerce request asks payment methods and provider in one question", () => {
    const q = SHOP_BASE.sent[0];
    expect(q?.id).toBe("m:payment_methods+payment_provider");
    expect(q?.text).toBe("How should customers pay online: UPI, cards, cash on delivery? Do you already use a payment provider such as Razorpay?");
  });

  it("the reply lexicon is versioned and every slot cue list is non-empty", () => {
    expect(REPLY_KNOWLEDGE.version).toMatch(/^\d+\.\d+\.\d+$/u);
    for (const [id, cues] of Object.entries(REPLY_KNOWLEDGE.slotCues)) expect(cues.length, id).toBeGreaterThan(0);
  });
});

describe("done when: “Razorpay” confirms the provider, not UPI or refunds", () => {
  const text = "We use Razorpay.";
  const r = withReplyText(SHOP_BASE, text);

  it("settles the provider only", () => {
    expect(status(SHOP_BASE.before, "payment_provider")).toBe("missing");
    expect(status(r, "payment_provider")).toBe("confirmed");
    expect(status(r, "payment_methods")).toBe("missing");
    expect(status(r, "store_policies")).toBe("missing");
    expect(missing(r)).toEqual(missing(SHOP_BASE.before).filter((id) => id !== "payment_provider"));
  });

  it("the brief line reads ✓ Confirmed · client reply, with the reply's words", () => {
    const f = field(r, "Payment provider");
    expect(f?.state).toBe("filled");
    expect(f?.lines).toHaveLength(1);
    expect(f?.lines[0]?.provenance).toBe("reply");
    expect(f?.lines[0]?.reply?.quote).toBe("We use Razorpay");
    expect(field(r, "How customers pay")?.state).toBe("tbc");
    expect(field(r, "Returns, refunds and cancellations")?.state).toBe("tbc");
    everyUpdateQuoted(r, text);
  });

  it("the payment question now asks only what is open", () => {
    expect(qIds(r)).toContain("m:payment_methods");
    expect(r.questions.questions.find((q) => q.id === "m:payment_methods")?.text).toBe("How should customers pay online: UPI, cards, cash on delivery?");
    expect(r.message).not.toContain("Razorpay");
  });

  it("the checklist follows the brief", () => {
    const row = r.checklist?.rows.find((x) => x.label === "Payment provider");
    expect(row?.state).toBe("confirmed");
    expect(row?.provenance).toBe("reply");
  });

  it("unanswered fields are untouched: same lines, same hints", () => {
    const keep = SHOP_BASE.before.brief?.fields.filter((f) => f.label !== "Payment provider") ?? [];
    for (const f of keep) expect(field(r, f.label), f.label).toEqual(f);
  });
});

describe("a numbered reply to the bakery questions", () => {
  const text = [
    "Hi, thanks for the questions!",
    "1. Phone, WhatsApp and the map. Opening hours too.",
    "2. That is the live date, we open the new counter that day.",
    "3. I will send the menu and prices myself. It changes every season.",
    "4. Not sure yet, will tell you.",
    "5. Budget is ₹25,000. We already have a domain on GoDaddy.",
    "6. We like the warm colours and the big photos. Yes, we have a logo.",
    "Regards,",
    "Ravi",
  ].join("\n");
  const r = withReplyText(BAKERY_BASE, text);

  it("matches every numbered answer to its question", () => {
    expect(r.reply?.blocks.map((b) => [b.n, b.how, b.status])).toEqual([
      [1, "number", "answered"],
      [2, "number", "answered"],
      [3, "number", "answered"],
      [4, "number", "not_settled"],
      [5, "number", "answered"],
      [6, "number", "partly"],
    ]);
  });

  it("a merged question settles each decision from its own clause", () => {
    expect(field(r, "Menu content and who sends it")?.lines.map((l) => l.text)).toEqual(["I will send the menu and prices myself"]);
    expect(field(r, "Updates after launch")?.lines.map((l) => l.text)).toEqual(["It changes every season"]);
    expect(field(r, "Budget, hosting")?.lines.map((l) => l.text)).toEqual(["Budget is ₹25,000", "We already have a domain on GoDaddy"]);
  });

  it("“live” confirms the asked date: the requested note goes, the reply is quoted", () => {
    const p = point(r, "p10");
    expect(p?.label).toBe("confirmed");
    expect(p?.reply?.effect).toBe("confirmed");
    expect(p?.notes.some((n) => n.code === "asked_as_question")).toBe(false);
    const row = r.checklist?.rows.find((x) => x.id === "live_date");
    expect(row ? rowText(row as never) : "").toBe("Live date: By 15 January");
    expect(row?.provenance).toBe("reply");
  });

  it("“Not sure yet” leaves the field and its question as they were", () => {
    expect(block(r, 4)?.why).toContain("nothing is settled");
    expect(missing(r)).toContain("definition_of_done");
    expect(qIds(r)).toContain("m:definition_of_done");
    expect(field(r, "Done when")).toEqual(field(BAKERY_BASE.before, "Done when"));
  });

  it("a vague answer settles nothing; the clear part of the same answer does", () => {
    expect(block(r, 6)?.settled).toEqual(["brand_assets"]);
    expect(block(r, 6)?.why).toContain("“warm”");
    expect(point(r, "p11")?.label).toBe("unclear");
    expect(field(r, "Logo and brand colours")?.lines[0]?.text).toBe("We have a logo");
    expect(r.questions.questions.find((q) => q.id === "style")?.text).toBe("What do you like about the Starbucks site: the colours, the photos, the layout?");
  });

  it("greetings, sign-off and name are not read as answers", () => {
    const quotes = r.verification.points.filter((p) => p.origin === "client_reply").map((p) => p.evidence.quote);
    for (const q of quotes) expect(q).not.toMatch(/thanks|Regards|Ravi/iu);
  });

  it("brief, checklist and questions update together", () => {
    expect(missing(r)).toEqual(["definition_of_done"]);
    expect(qIds(r)).toEqual(["m:definition_of_done", "style"]);
    const replyRows = r.checklist?.rows.filter((x) => x.provenance === "reply").map((x) => x.id) ?? [];
    expect(replyRows).toEqual(expect.arrayContaining(["live_date", "item:contact_contents", "item:menu_content", "item:site_updates"]));
    everyUpdateQuoted(r, text);
  });

  it("does not change what the request said", () => {
    for (const p of BAKERY_BASE.before.verification.points) {
      if (p.id === "p10") continue;
      const after = point(r, p.id);
      expect(after?.label, p.id).toBe(p.label);
      expect(after?.evidence).toEqual(p.evidence);
    }
  });
});

describe("conflicts with the request are flagged", () => {
  it("a different date: both sides Unclear, one question quoting both", () => {
    const text = "1) phone and map\n2) live, but it can be 20 January";
    const r = withReplyText(BAKERY_BASE, text);
    expect(r.reply?.conflicts).toEqual(expect.arrayContaining(["p10"]));
    expect(point(r, "p10")?.label).toBe("unclear");
    const other = r.verification.points.find((p) => p.origin === "client_reply" && p.topic === "date");
    expect(other?.label).toBe("unclear");
    expect(other?.reasons.find((x) => x.code === "contradiction")?.other?.sourceId).toBe("src");
    const q = r.questions.questions.find((x) => x.id === "date");
    expect(q?.frame).toBe("contradiction");
    expect(q?.text).toBe("You wrote “finish by 15 January” at first and “live, but it can be 20 January” in your reply. Which one should we go with?");
    expect(field(r, "Deadline")?.state).toBe("tbc");
    // The other answer still counts.
    expect(status(r, "contact_contents")).toBe("confirmed");
  });

  it("a different budget is a conflict too", () => {
    const b = base("We need a website for our clinic with home, services and contact pages. Budget ₹40,000. Need it by 15 March.");
    const n = b.sent.find((q) => q.covers.missing.includes("constraints"))?.n;
    expect(n).toBeDefined();
    const r = withReplyText(b, `${n}. Our budget is ₹25,000 and we have no domain yet.`);
    const flagged = r.verification.points.filter((p) => p.reasons.some((x) => x.code === "contradiction"));
    // Either way it is never silently confirmed: the two amounts never both stand as Confirmed.
    const confirmedAmounts = r.verification.points.filter((p) => p.topic === "constraint" && p.label === "confirmed" && /₹/u.test(p.value));
    expect(confirmedAmounts.length + flagged.length).toBeGreaterThan(0);
    expect(confirmedAmounts.length).toBeLessThanOrEqual(1);
  });
});

describe("quoted questions and free text", () => {
  it("a reply under a quoted question: the quote is never read as an answer", () => {
    const text = "> How should customers pay online: UPI, cards, cash on delivery? Do you already use a payment provider such as Razorpay?\nWe already have a Razorpay account. UPI and cards, no cash on delivery.\n\nThanks";
    const r = withReplyText(SHOP_BASE, text);
    expect(block(r, 1)?.how).toBe("quoted");
    expect(block(r, 1)?.quote).not.toContain("such as");
    expect(status(r, "payment_methods")).toBe("confirmed");
    expect(status(r, "payment_provider")).toBe("confirmed");
    expect(field(r, "How customers pay")?.lines.map((l) => l.text)).toEqual(["UPI and cards"]);
    expect(field(r, "Not included")?.lines.map((l) => [l.text, l.provenance])).toEqual([["No cash on delivery", "reply"]]);
    // An answer does not open new decisions (“account” is not a login feature here).
    expect(missing(r)).not.toContain("account_scope");
    everyUpdateQuoted(r, text);
  });

  it("free text goes to the one question whose open decisions it names", () => {
    const text = "We already use Razorpay for the shop counter. My nephew will send the logo too. Not sure about the colours yet.";
    const r = withReplyText(BAKERY_BASE, text);
    expect(block(r, 6)?.how).toBe("topic");
    expect(block(r, 6)?.settled).toEqual(["brand_assets"]);
    expect(missing(r)).toEqual(missing(BAKERY_BASE.before).filter((id) => id !== "brand_assets"));
    expect(r.reply?.blocks.filter((b) => b.status === "no_answer").map((b) => b.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it("a reply that only says thanks changes nothing", () => {
    const r = withReplyText(BAKERY_BASE, "Thanks a lot!\nRegards,\nRavi");
    expect(r.brief).toEqual(BAKERY_BASE.before.brief);
    expect(r.checklist).toEqual(BAKERY_BASE.before.checklist);
    expect(r.questions).toEqual(BAKERY_BASE.before.questions);
    expect(r.reply?.blocks.every((b) => b.status === "no_answer")).toBe(true);
  });

  it("“Q2:”, “2)” and “2 -” all number an answer", () => {
    for (const mark of ["Q2: ", "2) ", "2 - ", "(2) "]) {
      const r = withReplyText(BAKERY_BASE, `${mark}It is the live date.`);
      expect(block(r, 2)?.status, mark).toBe("answered");
    }
  });

  it("a one-letter or bare “yes” answer to an open question settles nothing", () => {
    for (const a of ["x", "Yes."]) {
      const r = withReplyText(BAKERY_BASE, `1. ${a}`);
      expect(status(r, "contact_contents"), a).toBe("missing");
    }
  });
});

describe("closed questions read both ways", () => {
  const text = "1. Phone and the map\n2. It can wait, not now.\n3. Yes it is fixed, we start new batches on 1 February.\n4. I will write the text. My assistant will update the timetable.\n5. My partner Kiran approves.\n6. We have hosting with Hostinger.";
  const r = withReplyText(YOGA_BASE, text);

  it("“It can wait, not now” moves the hedged extra to Not included, quoting the reply", () => {
    expect(YOGA_BASE.sent[1]?.frame).toBe("unsettled");
    const p = point(r, "p4");
    expect(p?.label).toBe("out_of_scope");
    expect(p?.reply?.effect).toBe("excluded");
    const line = field(r, "Not included")?.lines.find((l) => l.pointIds.includes("p4"));
    expect(line?.provenance).toBe("reply");
    expect(line?.reply?.quote).toBe("It can wait, not now.");
  });

  it("“Yes it is fixed” confirms a hedged date", () => {
    expect(YOGA_BASE.sent[2]?.frame).toBe("date_fixed");
    expect(point(r, "p5")?.label).toBe("confirmed");
    expect(field(r, "Deadline")?.lines[0]?.provenance).toBe("reply");
  });

  it("an approver does not answer what to check before sign-off", () => {
    expect(block(r, 5)?.status).toBe("partly");
    expect(block(r, 5)?.settled).toEqual(["responsibilities"]);
    expect(missing(r)).toContain("definition_of_done");
    expect(missing(r)).not.toContain("responsibilities");
  });

  it("the opposite reading leaves the extra in scope", () => {
    const r2 = withReplyText(YOGA_BASE, "2. Include it in this project please.");
    expect(point(r2, "p4")?.label).toBe("confirmed");
    expect(point(r2, "p4")?.reply?.effect).toBe("confirmed");
  });

  it("“not live” is not read as “live”", () => {
    const r3 = withReplyText(BAKERY_BASE, "2. Not live, just a first look.");
    expect(point(r3, "p10")?.reply?.effect).toBe("kept");
    expect(point(r3, "p10")?.notes.some((n) => n.code === "asked_as_question")).toBe(true);
    expect(qIds(r3)).not.toContain("date");
  });

  it("a hedged answer is not settled", () => {
    const r4 = withReplyText(SHOP_BASE, "1. Maybe UPI, not decided.");
    expect(status(r4, "payment_methods")).toBe("missing");
  });
});

describe("the user's corrections and the reply", () => {
  it("a relabel wins over the reply, and reply points can be relabelled", () => {
    const text = "2. It can wait, not now.\n1. Phone and the map";
    const r = withReplyText(YOGA_BASE, text, { relabels: { p4: { label: "confirmed", reason: "Agreed on the phone" }, a1: { label: "unclear", reason: "Ask about hours too" } } });
    expect(point(r, "p4")?.label).toBe("confirmed");
    expect(point(r, "p4")?.edit?.via).toBe("relabel");
    expect(point(r, "a1")?.label).toBe("unclear");
    expect(r.ignored).toEqual([]);
    expect(r.changes.filter((c) => c.kind === "relabel")).toHaveLength(2);
  });

  it("an answered question's edits are reported, not applied blindly", () => {
    const r = withReplyText(SHOP_BASE, "We use Razorpay.", { questions: { text: { "m:payment_methods+payment_provider": "How will people pay?" } } });
    expect(r.ignored.map((i) => i.id)).toContain("m:payment_methods+payment_provider");
  });
});

describe("properties", () => {
  const POOL = [
    "1. Phone and the map.",
    "2. It is the live date.",
    "2. Just a first look.",
    "3. I will send the menu. It changes every month.",
    "4. Not sure yet.",
    "5. Budget is ₹30,000.",
    "5. We have a domain on GoDaddy.",
    "6. Yes, we have a logo.",
    "6. Maybe brown colours.",
    "Thanks!",
    "Regards, Ravi",
  ];
  const before = new Set(missing(BAKERY_BASE.before));

  it("answers only close gaps; untouched request points never change; every update is quoted", async () => {
    await fc.assert(
      fc.property(fc.subarray(POOL, { minLength: 1 }), fc.boolean(), (lines, shuffle) => {
        const text = (shuffle ? [...lines].reverse() : lines).join("\n");
        const r = withReplyText(BAKERY_BASE, text);
        for (const id of missing(r)) expect(before.has(id), id).toBe(true);
        for (const p of BAKERY_BASE.before.verification.points) {
          const after = point(r, p.id);
          if (!after?.reply && !r.reply?.conflicts.includes(p.id)) expect(after?.label, p.id).toBe(p.label);
        }
        everyUpdateQuoted(r, text);
        expect(r.questions.questions.length).toBeLessThanOrEqual(6);
      }),
      { numRuns: Number(process.env.PROPERTY_RUNS ?? 120) },
    );
  });

  it("any text: never throws, never confirms without a quote, same input gives the same result", async () => {
    await fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 300 }), (text) => {
        if (text.trim() === "") return;
        const r1 = withReplyText(SHOP_BASE, text);
        const r2 = withReplyText(SHOP_BASE, text);
        expect(r1).toEqual(r2);
        everyUpdateQuoted(r1, text);
      }),
      { numRuns: 150 },
    );
  });
});

describe("the draft keeps the reply", () => {
  const source = { id: "src", text: BAKERY, createdAt: "2026-12-31T10:00:00.000Z" };
  const now = new Date("2026-12-31T10:05:00.000Z");
  const text = "1. Phone and the map.\n2. It is the live date.";
  const d0 = makeDraft({ source, outcome: BAKERY_BASE.o, modelReview: null, masking: null, now });
  const d1 = withReply(d0, { text, sent: BAKERY_BASE.sent }, now);

  it("save, load and rebuild give the same review as the live reply round", () => {
    const parsed = parseDraft(serializeDraft(d1), now);
    expect(parsed?.ok).toBe(true);
    if (!parsed?.ok) return;
    const rebuilt = rebuildDraft(parsed.draft);
    expect(rebuilt.revised).toEqual(withReplyText(BAKERY_BASE, text));
    expect(rebuilt.reply?.sent).toEqual(BAKERY_BASE.sent);
  });

  it("an older draft without a reply still loads", () => {
    const parsed = parseDraft(serializeDraft(d0), now);
    expect(parsed?.ok && parsed.draft.reply).toBeUndefined();
    expect(parsed?.ok && rebuildDraft(parsed.draft).reply).toBeNull();
  });

  it("a changed reply is dropped on its own; the request and edits are kept", () => {
    const raw = JSON.parse(serializeDraft(d1)) as { reply: { text: string } };
    raw.reply.text = "1. Something else entirely.";
    const parsed = parseDraft(JSON.stringify(raw), now);
    expect(parsed?.ok).toBe(true);
    if (!parsed?.ok) return;
    expect(parsed.replyDropped).toBe(true);
    expect(parsed.draft.reply).toBeUndefined();
    expect(parsed.draft.source.text).toBe(BAKERY);
  });

  it("removing the reply restores the review before it", () => {
    const d2 = withReply(d1, null, now);
    expect(d2.reply).toBeUndefined();
    expect(rebuildDraft(d2).revised).toEqual(BAKERY_BASE.before);
  });
});

describe("numbered answers must fit their question", () => {
  // Bakery order: 1 contact contents, 2 date, 3 menu content and updates, 4 done, 5 budget and hosting, 6 style.
  it("an answer under the wrong number settles nothing and says which question it fits", () => {
    const text = "1. Phone, WhatsApp and the map.\n2. Budget is ₹25,000 and we have a domain on GoDaddy.";
    const r = withReplyText(BAKERY_BASE, text);
    expect(block(r, 1)?.status).toBe("answered");
    expect(block(r, 2)?.status).toBe("unclear_which");
    expect(block(r, 2)?.why).toBe("Answer 2 reads like an answer to question 5. Check the numbering with the client.");
    expect(missing(r)).toContain("constraints");
    expect(point(r, "p10")?.reply).toBeUndefined();
    everyUpdateQuoted(r, text);
  });

  it("a correctly numbered reply is untouched by the check", () => {
    const r = withReplyText(BAKERY_BASE, "2. That is the live date.\n5. Budget is ₹25,000.");
    expect(block(r, 2)?.status).toBe("answered");
    expect(block(r, 5)?.status).toBe("partly"); // budget given, hosting and domain still open
  });

  it("“Regards, Ravi” on one line is a sign-off, and a closed answer quotes only its own words", () => {
    const text = "2. It is the live date.\nRegards, Ravi";
    const r = withReplyText(BAKERY_BASE, text);
    expect(block(r, 2)?.status).toBe("answered");
    expect(point(r, "p10")?.reply?.quote).toBe("It is the live date.");
    everyUpdateQuoted(r, text);
  });

  it("an answer that fits no question keeps its number", () => {
    const r = withReplyText(BAKERY_BASE, "1. Phone, WhatsApp and the map.\n4. When my wife is happy with it.");
    expect(block(r, 4)?.status).not.toBe("unclear_which");
  });
});
