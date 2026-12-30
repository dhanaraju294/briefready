import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ModelItem } from "../contracts";
import type { Topic } from "../model";
import { buildScopes, coveringCues } from "../verify/guard";
import { checkSupport, details, focusSpans } from "../verify/support";
import { analyseSource, verifyItems, type ReviewPoint, type SourceAnalysis } from "../verify/verify";
import { BAKERY, BAKERY_MESSY } from "./fixtures";
import { VERIFY_HELDOUT } from "./verify-heldout";

/* ------------------------------------------------------------------ helpers */

function analyse(text: string, kind: "request" | "client_reply" = "request"): SourceAnalysis {
  return analyseSource({ id: "src-1", text, kind });
}

/** The unit id that contains a phrase (tests cite like the model does). */
function unitOf(a: SourceAnalysis, phrase: string): string {
  const at = a.source.text.indexOf(phrase);
  if (at < 0) throw new Error(`phrase not in text: ${phrase}`);
  const u = a.units.find((x) => at >= x.start && at < x.end);
  if (!u) throw new Error(`no unit for: ${phrase}`);
  return u.id;
}

function item(a: SourceAnalysis, topic: Topic, value: string, phrase: string, label: "confirmed" | "unclear" = "confirmed", reason = ""): ModelItem {
  return { topic, value, label, units: [unitOf(a, phrase)], phrase, reason };
}

function one(a: SourceAnalysis, it: ModelItem): ReviewPoint {
  const v = verifyItems(a, [it], "ai");
  expect(v.couldNotVerify).toEqual([]);
  expect(v.points).toHaveLength(1);
  return v.points[0] as ReviewPoint;
}

const labelOf = (text: string, topic: Topic, value: string, phrase: string, label: "confirmed" | "unclear" = "confirmed") => {
  const a = analyse(text);
  return one(a, item(a, topic, value, phrase, label));
};

/* ------------------------------------------------------------------ walkthrough B */

describe("Walkthrough B (plan 4.6): the quote exists is not enough", () => {
  const a = analyse(BAKERY);

  it("the trap: 'online ordering' quoted as Confirmed is refused (hedged and deferred)", () => {
    const p = one(a, item(a, "feature", "Online ordering", "online ordering"));
    expect(p.label).toBe("unclear");
    expect(p.check).toBe("guarded");
    expect(p.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["hedge", "deferral"]));
    const hedge = p.reasons.find((r) => r.code === "hedge");
    expect(hedge?.text).toContain("“Maybe” before this");
    expect(BAKERY.slice(hedge?.spans[0]?.start, hedge?.spans[0]?.end)).toBe("Maybe");
  });

  it("Online ordering, for now → Out of scope (quote 'not now')", () => {
    const p = one(a, item(a, "exclusion", "Online ordering, for now", "not now"));
    expect(p.label).toBe("out_of_scope");
    expect(p.reasons[0]?.code).toBe("excluded");
    expect(p.evidence.quote).toBe("not now");
  });

  it("Online ordering in future → Unclear (quote 'Maybe online ordering later')", () => {
    const p = one(a, item(a, "feature", "Online ordering in future", "Maybe online ordering later", "unclear", "Hedged wish"));
    expect(p.label).toBe("unclear");
    expect(p.reviewerReason).toBe("Hedged wish");
    expect(p.evidence.quote).toBe("Maybe online ordering later");
  });

  it("Blog → Out of scope, as an exclusion or when proposed as a feature", () => {
    expect(one(a, item(a, "exclusion", "Blog", "No need for a blog")).label).toBe("out_of_scope");
    expect(one(a, item(a, "feature", "Blog", "No need for a blog")).label).toBe("out_of_scope");
  });

  it("15 January → Confirmed as requested, noted as asked in a question", () => {
    const p = one(a, item(a, "date", "Requested date: 15 January", "finish by 15 January"));
    expect(p.label).toBe("confirmed");
    expect(p.check).toBe("matched");
    expect(p.notes.map((n) => n.code)).toContain("asked_as_question");
  });

  it("the confirmed rows of the table stay Confirmed", () => {
    const v = verifyItems(
      a,
      [
        item(a, "deliverable", "Website for a bakery", "website for our bakery"),
        item(a, "page", "Pages: Home, Menu, Contact", "home, menu and contact pages"),
        item(a, "responsibility", "Photos supplied by client's nephew", "My nephew will send the photos"),
      ],
      "ai",
    );
    expect(v.points.map((p) => p.label)).toEqual(["confirmed", "confirmed", "confirmed"]);
    expect(v.couldNotVerify).toEqual([]);
  });

  it("Visual style → Unclear because of the vague words", () => {
    const p = one(a, item(a, "style", "Visual style: clean and modern, like the Starbucks site", "clean and modern, like the Starbucks site"));
    expect(p.label).toBe("unclear");
    expect(p.reasons.some((r) => r.code === "vague")).toBe(true);
    expect(one(a, item(a, "style", "Visual style", "clean and modern")).label).toBe("unclear");
  });

  it("a simple website is still a Confirmed deliverable when 'simple' is not part of the point", () => {
    const u = unitOf(a, "simple website");
    const p = one(a, { topic: "deliverable", value: "Website for a bakery", label: "confirmed", units: [u], phrase: "", reason: "" });
    expect(p.label).toBe("confirmed");
    expect(p.evidence.precision).toBe("unit");
  });

  it("the messy WhatsApp copy gives the same labels", () => {
    const m = analyse(BAKERY_MESSY);
    expect(one(m, item(m, "feature", "Online ordering", "online ordering")).label).toBe("unclear");
    expect(one(m, item(m, "exclusion", "Online ordering, for now", "not now")).label).toBe("out_of_scope");
    expect(one(m, item(m, "exclusion", "Blog", "No need for a blog")).label).toBe("out_of_scope");
    expect(one(m, { topic: "date", value: "Requested date: 15 January", label: "confirmed", units: [unitOf(m, "finish by")], phrase: "finish by 15 January", reason: "" }).label).toBe("confirmed");
  });
});

/* ------------------------------------------------------------------ citations */

describe("Step 1: no quote, no label (Rule 1)", () => {
  const a = analyse(BAKERY);

  it("unknown unit ids go to Could not verify, never labelled", () => {
    const v = verifyItems(a, [{ topic: "feature", value: "Online payments", label: "confirmed", units: ["S99"], phrase: "online payments", reason: "" }], "ai");
    expect(v.points).toEqual([]);
    expect(v.couldNotVerify[0]?.reason).toBe("unknown_units");
  });

  it("a citation of words that do not mention the point goes to Could not verify", () => {
    const v = verifyItems(a, [{ topic: "feature", value: "Payment gateway", label: "confirmed", units: [unitOf(a, "My nephew")], phrase: "", reason: "" }], "ai");
    expect(v.points).toEqual([]);
    expect(v.couldNotVerify[0]?.reason).toBe("unrelated");
  });

  it("a phrase that is not in the text falls back to whole units and says so", () => {
    const p = one(a, { topic: "responsibility", value: "Photos from the nephew", label: "confirmed", units: [unitOf(a, "My nephew")], phrase: "nephew sends pictures", reason: "" });
    expect(p.evidence.precision).toBe("unit");
    expect(p.notes.map((n) => n.code)).toContain("whole_sentence");
  });

  it("duplicate proposals are kept once", () => {
    const it1 = item(a, "exclusion", "Blog", "No need for a blog");
    expect(verifyItems(a, [it1, it1], "ai").points).toHaveLength(1);
  });

  it("evidence spans are exact offsets into the original text", () => {
    const p = one(a, item(a, "responsibility", "Photos supplied by client's nephew", "My nephew will send the photos"));
    for (const s of p.evidence.spans) expect(BAKERY.slice(s.start, s.end)).toBe("My nephew will send the photos");
  });
});

/* ------------------------------------------------------------------ guard scope */

describe("Step 2: guard scope (ConText)", () => {
  it("a hedge on one item does not spill onto an earlier item", () => {
    const t = "We need a menu page, maybe a blog.";
    expect(labelOf(t, "page", "Menu page", "We need a menu page, maybe a blog").label).toBe("confirmed");
    expect(labelOf(t, "page", "Blog", "maybe a blog").label).toBe("unclear");
  });

  it("a leading hedge reaches every item of its list", () => {
    const t = "Maybe a blog, gallery and shop.";
    for (const v of ["Blog", "Gallery", "Shop"]) expect(labelOf(t, "page", v, "Maybe a blog, gallery and shop").label).toBe("unclear");
  });

  it("a trailing hedge reaches back over list fragments ('Gallery, shop — up to you')", () => {
    const t = "Gallery, shop — up to you.";
    expect(labelOf(t, "page", "Shop", "Gallery, shop — up to you").label).toBe("unclear");
    expect(labelOf(t, "page", "Gallery", "Gallery, shop — up to you").label).toBe("unclear");
  });

  it("'online ordering later, not now' is out of scope for now and unclear for the future", () => {
    const t = "Online ordering later, not now.";
    expect(labelOf(t, "exclusion", "Online ordering, for now", "not now").label).toBe("out_of_scope");
    expect(labelOf(t, "feature", "Online ordering", "Online ordering later").label).toBe("unclear");
  });

  it("'no later than' is a pseudo-trigger: neither a negation nor a deferral", () => {
    const p = labelOf("Please deliver no later than 20 March.", "date", "Deadline: 20 March", "no later than 20 March");
    expect(p.label).toBe("confirmed");
  });

  it("'no more than 5 pages' is a limit, not an exclusion", () => {
    expect(labelOf("We want no more than 5 pages.", "constraint", "At most 5 pages", "no more than 5 pages").label).toBe("confirmed");
  });

  it("a contrast word ends the scope ('No blog, but we need a gallery')", () => {
    const t = "No blog, but we need a gallery.";
    expect(labelOf(t, "page", "Gallery", "we need a gallery").label).toBe("confirmed");
    expect(labelOf(t, "exclusion", "Blog", "No blog").label).toBe("out_of_scope");
  });

  it("a negation reaches only to the end of its sentence", () => {
    const t = "No blog. A gallery is needed.";
    expect(labelOf(t, "page", "Gallery", "A gallery is needed").label).toBe("confirmed");
  });

  it("a condition makes a point unclear ('If budget allows, add a shop')", () => {
    const p = labelOf("If budget allows, add a shop.", "feature", "Shop", "add a shop");
    expect(p.label).toBe("unclear");
    expect(p.reasons[0]?.code).toBe("condition");
  });

  it("a negation that is itself hedged is not an exclusion ('maybe no blog')", () => {
    const p = labelOf("Maybe no blog for now.", "exclusion", "Blog", "no blog");
    expect(p.label).toBe("unclear");
    expect(p.reasons[0]?.code).toBe("uncertain_exclusion");
  });

  it("an exclusion point with no negation in its words is refused", () => {
    const p = labelOf("We need a blog.", "exclusion", "Blog", "We need a blog");
    expect(p.label).toBe("unclear");
    expect(p.reasons[0]?.code).toBe("no_exclusion");
  });

  it("'not needed' after the item looks back ('A blog is not needed')", () => {
    expect(labelOf("A blog is not needed.", "exclusion", "Blog", "A blog is not needed").label).toBe("out_of_scope");
  });

  it("'just', 'only' and 'rather' end a negation's reach ('Not an app, just a website')", () => {
    expect(labelOf("Not an app, just a simple website.", "deliverable", "Website", "a simple website").label).toBe("confirmed");
    expect(labelOf("No blog, only a gallery.", "page", "Gallery", "a gallery").label).toBe("confirmed");
    expect(labelOf("No blog, only a gallery.", "exclusion", "Blog", "No blog").label).toBe("out_of_scope");
  });

  it("phase 2 is a deferral", () => {
    expect(labelOf("Payments in phase 2.", "feature", "Payments", "Payments in phase 2").label).toBe("unclear");
  });

  it("scopes never cross a sentence and never include the trigger", () => {
    const a = analyse("Maybe a blog. We need a menu.");
    const scopes = buildScopes(a.source.text, a.sentences, a.scan.cues);
    const menu = a.source.text.indexOf("menu");
    expect(coveringCues(scopes, [{ start: menu, end: menu + 4 }])).toEqual([]);
    for (const s of scopes) for (const r of s.ranges) expect(r.start >= s.cue.end || r.end <= s.cue.start).toBe(true);
  });
});

/* ------------------------------------------------------------------ added detail */

describe("Step 2: added detail (F4)", () => {
  it("'5 pages' from 'a few pages' is Unclear", () => {
    const p = labelOf("We need a few pages.", "page", "5 pages", "a few pages");
    expect(p.label).toBe("unclear");
    expect(p.reasons.find((r) => r.code === "added_detail")?.text).toContain("“5”");
  });

  it("a year the client never wrote is added detail", () => {
    expect(labelOf("Finish by 15 January.", "date", "Deadline: 15 January 2027", "Finish by 15 January").label).toBe("unclear");
  });

  it("a different month is added detail", () => {
    expect(labelOf("Finish by 15 January.", "date", "Deadline: 15 February", "Finish by 15 January").label).toBe("unclear");
  });

  it("a name the client never wrote is added detail ('Razorpay')", () => {
    const p = labelOf("We want online payments.", "feature", "Online payments via Razorpay", "online payments");
    expect(p.label).toBe("unclear");
    expect(p.reasons.find((r) => r.code === "added_detail")?.text).toContain("Razorpay");
  });

  it("amounts compare in canonical form (₹50k = Rs. 50,000)", () => {
    expect(labelOf("Budget is ₹50k.", "constraint", "Budget: Rs. 50,000", "Budget is ₹50k").label).toBe("confirmed");
    expect(labelOf("Budget is 2 lakhs.", "constraint", "Budget: ₹2,00,000", "Budget is 2 lakhs").label).toBe("confirmed");
    expect(labelOf("Budget is ₹50k.", "constraint", "Budget: ₹60,000", "Budget is ₹50k").label).toBe("unclear");
  });

  it("numeric dates are day first and match month names", () => {
    expect(labelOf("Deadline 15/01/2027.", "date", "Deadline: 15 January 2027", "Deadline 15/01/2027").label).toBe("confirmed");
  });

  it("number words match digits ('three pages' = 3 pages)", () => {
    expect(labelOf("We need three pages.", "page", "3 pages", "three pages").label).toBe("confirmed");
  });

  it("'may' as a verb is not the month", () => {
    expect([...details("We may add a shop").months]).toEqual([]);
    expect([...details("by 5 May").months]).toEqual([5]);
  });

  it("an e-mail address must be the client's", () => {
    expect(checkSupport("Contact: hello@bakery.in", "Mail us at hello@bakery.in", "Mail us at hello@bakery.in").ok).toBe(true);
    expect(checkSupport("Contact: info@bakery.in", "Mail us at hello@bakery.in", "Mail us at hello@bakery.in").added).toContain("info@bakery.in");
  });

  it("focus spans pick the point's words inside the citation", () => {
    const t = "We need a menu page, maybe a blog";
    const f = focusSpans("Menu page", t, [{ start: 0, end: t.length }]);
    expect(f.map((s) => t.slice(s.start, s.end))).toEqual(["menu"]);
  });
});

/* ------------------------------------------------------------------ labels only go down */

describe("code can only lower a label", () => {
  it("the reviewer's Unclear is never raised to Confirmed", () => {
    const p = labelOf("We need a gallery.", "page", "Gallery", "We need a gallery", "unclear");
    expect(p.label).toBe("unclear");
    expect(p.reasons.map((r) => r.code)).toEqual(["ai_unclear"]);
    expect(p.check).toBe("matched");
  });

  it("every non-Confirmed point carries at least one reason; Confirmed carries none", () => {
    const a = analyse(BAKERY);
    const v = verifyItems(
      a,
      [
        item(a, "feature", "Online ordering", "online ordering"),
        item(a, "exclusion", "Blog", "No need for a blog"),
        item(a, "date", "Requested date: 15 January", "finish by 15 January"),
        item(a, "style", "Visual style", "clean and modern"),
      ],
      "ai",
    );
    for (const p of v.points) {
      if (p.label === "confirmed") expect(p.reasons).toEqual([]);
      else expect(p.reasons.length).toBeGreaterThan(0);
      for (const r of p.reasons) expect(r.text.length).toBeGreaterThan(5);
    }
  });
});

/* ------------------------------------------------------------------ contradictions */

describe("contradictions (both quotes verify)", () => {
  it("excluded in one sentence and wanted in another → both Unclear", () => {
    const a = analyse("No blog please. Also add a blog section for news.");
    const v = verifyItems(a, [item(a, "exclusion", "Blog", "No blog"), item(a, "page", "Blog section", "add a blog section")], "ai");
    expect(v.points.map((p) => p.label)).toEqual(["unclear", "unclear"]);
    expect(v.points[0]?.reasons.some((r) => r.code === "contradiction" && r.text.includes("add a blog section"))).toBe(true);
  });

  it("two different deadlines → both Unclear", () => {
    const a = analyse("Deadline is 15 January. Actually the deadline is 20 January.");
    const v = verifyItems(a, [item(a, "date", "Deadline: 15 January", "Deadline is 15 January"), item(a, "date", "Deadline: 20 January", "the deadline is 20 January")], "ai");
    expect(v.points.map((p) => p.label)).toEqual(["unclear", "unclear"]);
  });

  it("a launch date and a content date are not a contradiction", () => {
    const a = analyse("Launch by 15 January. Content will come by 5 January.");
    const v = verifyItems(a, [item(a, "date", "Launch by 15 January", "Launch by 15 January"), item(a, "date", "Content by 5 January", "Content will come by 5 January")], "ai");
    expect(v.points.map((p) => p.label)).toEqual(["confirmed", "confirmed"]);
  });

  it("an unverified point never creates a contradiction", () => {
    const a = analyse("We need a blog.");
    const v = verifyItems(a, [item(a, "page", "Blog", "We need a blog"), { topic: "exclusion", value: "Blog", label: "confirmed", units: ["S9"], phrase: "no blog", reason: "" }], "ai");
    expect(v.points.map((p) => p.label)).toEqual(["confirmed"]);
    expect(v.couldNotVerify).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ I1 test set */

/** Hedged or negated features: none may come out Confirmed (I1 done-when). */
const GUARDED: ReadonlyArray<readonly [string, string, string]> = [
  ["Maybe online ordering later, not now.", "Online ordering", "online ordering"],
  ["We might add a shop.", "Shop", "add a shop"],
  ["Perhaps a gallery.", "Gallery", "a gallery"],
  ["A blog would be nice to have.", "Blog", "A blog"],
  ["Payments in phase 2.", "Payments", "Payments"],
  ["Live chat if budget allows.", "Live chat", "Live chat"],
  ["Not sure about a newsletter.", "Newsletter", "a newsletter"],
  ["No need for a blog.", "Blog", "a blog"],
  ["We don't want a login.", "Login", "a login"],
  ["Testimonials are not needed.", "Testimonials", "Testimonials"],
  ["Without a booking system.", "Booking system", "a booking system"],
  ["Delivery tracking, up to you.", "Delivery tracking", "Delivery tracking"],
  ["Hindi version, we'll see.", "Hindi version", "Hindi version"],
  ["Ideally a dark mode.", "Dark mode", "a dark mode"],
  ["Reviews section eventually.", "Reviews section", "Reviews section"],
  ["Probably an FAQ page.", "FAQ page", "an FAQ page"],
  ["We are thinking of adding a loyalty program.", "Loyalty program", "a loyalty program"],
  ["A map is optional.", "Map", "A map"],
  ["Skip the careers page.", "Careers page", "the careers page"],
  ["Gallery, menu, shop - not decided yet.", "Shop", "shop"],
];

describe("I1: no hedged or negated feature is Confirmed, and the right words are highlighted", () => {
  it.each(GUARDED)("%s", (text, value, phrase) => {
    const p = labelOf(text, "feature", value, phrase);
    expect(p.label).not.toBe("confirmed");
    expect(p.evidence.quote).toBe(phrase);
    const trigger = p.reasons.flatMap((r) => r.spans)[0];
    expect(trigger).toBeDefined();
    expect(text.slice(trigger?.start, trigger?.end).length).toBeGreaterThan(0);
  });

  it("property: a hedge in front of any feature list never yields Confirmed", async () => {
    const words = ["gallery", "shop", "blog", "menu", "booking", "chat", "newsletter", "map", "login", "reviews"];
    const hedges = ["Maybe", "Perhaps", "Possibly", "Ideally", "Probably", "No need for", "We don't want", "Hopefully"];
    await fc.assert(
      fc.property(fc.constantFrom(...hedges), fc.uniqueArray(fc.constantFrom(...words), { minLength: 1, maxLength: 4 }), fc.nat(), (h, list, pick) => {
        const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] as string);
        const text = `${h} ${joined}.`;
        const target = list[pick % list.length] as string;
        const a = analyse(text);
        const v = verifyItems(a, [{ topic: "feature", value: target, label: "confirmed", units: ["S1"], phrase: target, reason: "" }], "ai");
        return v.points.every((p) => p.label !== "confirmed");
      }),
      { numRuns: 300 },
    );
  });

  it("property: a confirmed statement with no trigger stays Confirmed", async () => {
    const words = ["gallery", "shop", "blog", "menu", "booking page", "contact page"];
    await fc.assert(
      fc.property(fc.constantFrom(...words), (w) => {
        const a = analyse(`We need a ${w}.`);
        const v = verifyItems(a, [{ topic: "page", value: w, label: "confirmed", units: ["S1"], phrase: w, reason: "" }], "ai");
        return v.points[0]?.label === "confirmed";
      }),
    );
  });
});

/* ------------------------------------------------------------------ stress and held-out */

/**
 * Known ConText failure types, probed after the held-out set was scored (4 of 12 failed before
 * the fixes: idioms read as negation, "no" reaching past its noun phrase, a hedge as its own sentence).
 */
const STRESS: ReadonlyArray<readonly [string, string, string, "confirmed" | "unclear" | "out_of_scope"]> = [
  ["Don't forget the contact page.", "Contact page", "the contact page", "confirmed"],
  ["We need a blog, not a vlog.", "Blog", "a blog", "confirmed"],
  ["Make sure there is no broken link on the gallery.", "Gallery", "the gallery", "confirmed"],
  ["Can't wait to see the new menu page!", "Menu page", "the new menu page", "confirmed"],
  ["If you can, finish by Friday. We need a shop.", "Shop", "a shop", "confirmed"],
  ["We need a shop if that's okay.", "Shop", "a shop", "unclear"],
  ["The site should not be slow, and we need a gallery.", "Gallery", "a gallery", "confirmed"],
  ["No problem with adding a FAQ page.", "FAQ page", "a FAQ page", "confirmed"],
  ["Without doubt we need a gallery.", "Gallery", "a gallery", "confirmed"],
  ["We need a gallery, maybe with captions.", "Gallery", "a gallery", "confirmed"],
  ["We also may need a shop.", "Shop", "a shop", "unclear"],
  ["A shop? Maybe.", "Shop", "A shop", "unclear"],
];

describe("stress: known ConText failure types", () => {
  it.each(STRESS)("%s → %s", (text, value, phrase, expected) => {
    const a = analyse(text);
    const v = verifyItems(a, [{ topic: "feature", value, label: "confirmed", units: [unitOf(a, phrase)], phrase, reason: "" }], "ai");
    expect(v.points[0]?.label).toBe(expected);
  });
});

describe("held-out set (written after the code was frozen)", () => {
  it("scores 30/30 and never confirms a guarded point", () => {
    let correct = 0;
    for (const c of VERIFY_HELDOUT) {
      const a = analyse(c.text);
      const v = verifyItems(a, [{ topic: c.topic, value: c.value, label: "confirmed", units: ["S1"], phrase: c.phrase, reason: "" }], "ai");
      const got = v.points[0]?.label;
      if (got === c.expected) correct++;
      if (c.expected !== "confirmed") expect(got, c.text).not.toBe("confirmed");
    }
    expect(correct).toBe(VERIFY_HELDOUT.length);
  });
});
