/**
 * Module 9: draft brief, deliverables checklist and the user's corrections (Rules 5–6, F7, F10).
 */
import * as fc from "fast-check";
import { outcomeFromModel, outcomeFromRules, type ReviewOutcome } from "../ai/assemble";
import { BRIEF_STATUS, BRIEF_TEMPLATE, buildBrief, buildChecklist, fieldText, lineText, rowText, TO_BE_CONFIRMED, type Brief } from "../brief/brief";
import { parseReviewEdits, relabelOptions, reviseReview, type ReviewEdits, type RevisedReview } from "../brief/revise";
import type { ModelReview } from "../contracts";
import { buildQuestions } from "../questions/questions";
import { reviewWithRules } from "../rules/review";
import { clientWordsOnly } from "../verify/support";
import { analyseSource, type SourceAnalysis } from "../verify/verify";
import { COVERAGE_DEV, COVERAGE_SECOND, COVERAGE_UNSEEN } from "./coverage-scenarios";
import { BAKERY, PS_EXAMPLE } from "./fixtures";
import { RULES_DEV, RULES_SECOND, RULES_UNSEEN } from "./rules-scenarios";

const WALKTHROUGH_B =
  "Hi! We need a simple website for our bakery in Vizag — home, menu and contact pages. Maybe online ordering later, not now. No need for a blog. My nephew will send the photos. Can you finish by 15 January? It should look clean and modern, like the Starbucks site.";

const analyse = (text: string): SourceAnalysis => analyseSource({ id: "src", text, kind: "request" });
function rules(text: string): { a: SourceAnalysis; o: ReviewOutcome } {
  const a = analyse(text);
  return { a, o: outcomeFromRules(a, reviewWithRules(a, { reason: "ai_failed" }), "unavailable") };
}
const revise = (text: string, edits: ReviewEdits = {}): RevisedReview => {
  const { a, o } = rules(text);
  return reviseReview({ analysis: a, outcome: o }, edits);
};
const table = (b: Brief): [string, string][] => b.fields.map((f) => [f.label, fieldText(f)]);
const rows = (r: RevisedReview): string[] => (r.checklist?.rows ?? []).map((x) => `${x.state === "tbc" ? "○" : x.state === "user" ? "✎" : "✓"} ${rowText({ ...x, state: x.state === "tbc" ? "tbc" : "confirmed" })}`);

/* ------------------------------------------------------------------ the plan's walkthroughs */

describe("walkthrough A: “Build a modern website quickly.”", () => {
  const r = revise(PS_EXAMPLE);
  const b = r.brief as Brief;

  it("opens as a draft, confirmed details only", () => {
    expect([b.title, b.subtitle, b.status]).toEqual(["Draft brief", "Confirmed details only", "Draft, not yet confirmed by client"]);
  });

  it("matches the plan's draft brief, plus a field for each extra Missing item (Step 3)", () => {
    expect(table(b)).toEqual([
      ["Deliverable", "Website"],
      ["Pages", TO_BE_CONFIRMED],
      ["Features", TO_BE_CONFIRMED],
      ["Style", "To be confirmed · client wrote “modern”"],
      ["Logo and brand colours", TO_BE_CONFIRMED],
      ["Deadline", "To be confirmed · client wrote “quickly”"],
      ["Content from", TO_BE_CONFIRMED],
      ["Responsibilities", TO_BE_CONFIRMED],
      ["Updates after launch", TO_BE_CONFIRMED],
      ["Budget, hosting", TO_BE_CONFIRMED],
      ["Done when", TO_BE_CONFIRMED],
    ]);
  });

  it("matches the plan's deliverables checklist", () => {
    expect(rows(r)).toEqual([
      "✓ Website",
      "○ Page list: To be confirmed",
      "○ Feature list: To be confirmed",
      "○ Text, images, logo and who sends them: To be confirmed",
      "○ Updates after launch: To be confirmed",
      "○ Live date: To be confirmed",
      "○ Sign-off conditions: To be confirmed",
    ]);
  });
});

describe("walkthrough B: the bakery", () => {
  const r = revise(WALKTHROUGH_B);
  const b = r.brief as Brief;

  it("fills only Confirmed details; the asked date reads “requested”, not agreed", () => {
    expect(table(b)).toEqual([
      ["Deliverable", "Website for our bakery in Vizag"],
      ["Pages", "Home, Menu, Contact"],
      ["Features", "To be confirmed · client wrote “Maybe online ordering later”"],
      ["Contact page contents", TO_BE_CONFIRMED],
      ["Style", "To be confirmed · client wrote “simple”, “clean and modern, like the Starbucks site”"],
      ["Logo and brand colours", TO_BE_CONFIRMED],
      ["Deadline", "By 15 January (requested, not yet agreed)"],
      ["Content from", "My nephew will send the photos; Text: To be confirmed"],
      ["Responsibilities", "My nephew will send the photos (also under Content from)"],
      ["Menu content and who sends it", TO_BE_CONFIRMED],
      ["Updates after launch", TO_BE_CONFIRMED],
      ["Budget, hosting", TO_BE_CONFIRMED],
      ["Done when", TO_BE_CONFIRMED],
      ["Not included", "Online ordering, for now; Blog"],
    ]);
  });

  it("online ordering never becomes a feature (the plan's trap)", () => {
    const features = b.fields.find((f) => f.id === "features");
    expect(features?.state).toBe("tbc");
    expect(features?.lines).toEqual([]);
  });

  it("every line links to the client's words", () => {
    for (const l of b.fields.flatMap((f) => f.lines)) {
      expect(l.provenance).toBe("client");
      expect(l.spans.length).toBeGreaterThan(0);
      expect(l.pointIds.length).toBeGreaterThan(0);
    }
    const pages = b.fields.find((f) => f.id === "pages");
    expect(pages?.lines.map((l) => WALKTHROUGH_B.slice(l.spans[0]?.start, l.spans[0]?.end))).toEqual(["home", "menu", "contact"]);
  });

  it("checklist", () => {
    expect(rows(r)).toEqual([
      "✓ Website for our bakery in Vizag",
      "✓ Home page",
      "✓ Menu page",
      "✓ Contact page",
      "○ Feature list: To be confirmed",
      "○ Contact page contents: To be confirmed",
      "✓ Text, images, logo and who sends them: My nephew will send the photos; Text: To be confirmed",
      "○ Menu content and who sends it: To be confirmed",
      "○ Updates after launch: To be confirmed",
      "✓ Live date: By 15 January (requested, not yet agreed)",
      "○ Sign-off conditions: To be confirmed",
    ]);
  });
});

/* ------------------------------------------------------------------ Rule 5: no model prose */

describe("Rule 5: the brief holds only template words and the client's words", () => {
  it("clientWordsOnly", () => {
    expect(clientWordsOnly("Website for our bakery", "We need a simple website for our bakery in Vizag").ok).toBe(true);
    expect(clientWordsOnly("Deadline: by 15 January", "Can you finish by 15 January?").ok).toBe(true);
    expect(clientWordsOnly("Home page", "home, menu and contact pages").ok).toBe(true);
    expect(clientWordsOnly("Responsive website with SEO", "We need a website").extra).toEqual(["responsive", "seo"]);
    expect(clientWordsOnly("Deadline: 15 January 2027", "finish by 15 January").extra).toEqual(["2027"]);
  });

  it("lineText", () => {
    expect(lineText("Deadline: by 15 January.")).toBe("By 15 January");
    expect(lineText("Visual style: clean and modern")).toBe("Clean and modern");
    expect(lineText("  website   for our clinic ")).toBe("Website for our clinic");
  });

  it("a model's paraphrase is replaced by the client's quote; Unclear and unverified items never fill a field", () => {
    const a = analyse(BAKERY);
    const r = reviewWithRules(a, { reason: "ai_failed" });
    const unit = (w: string) => a.units.find((u) => u.text.toLowerCase().includes(w))?.id ?? "S1";
    const review: ModelReview = {
      projectType: "website",
      items: [
        // Passes the support check (shares "website", no new number or name), so it is Confirmed:
        // the brief's own extractive check must keep "fast responsive" out.
        { topic: "deliverable", value: "Fast responsive website for the bakery", label: "confirmed", units: [unit("website")], phrase: "website", reason: "" },
        { topic: "page", value: "Menu page", label: "confirmed", units: [unit("menu")], phrase: "menu", reason: "" },
        { topic: "feature", value: "Loyalty programme with NFT rewards", label: "unclear", units: [unit("menu")], phrase: "menu", reason: "Suggest loyalty" },
        { topic: "feature", value: "Kubernetes hosting", label: "confirmed", units: ["S99"], phrase: "", reason: "" },
      ],
      vagueTerms: [],
    };
    const o = outcomeFromModel(a, review, r, "m");
    const rev = reviseReview({ analysis: a, outcome: o });
    const b = rev.brief as Brief;
    const text = b.fields.map((f) => fieldText(f)).join("\n");
    expect(o.verification.points.find((p) => p.topic === "deliverable")?.label).toBe("confirmed");
    expect(text).not.toMatch(/fast|responsive|NFT|Loyalty|Kubernetes/iu);
    const deliverable = b.fields.find((f) => f.id === "deliverable")?.lines[0];
    expect(deliverable?.wording).toBe("quote");
    expect(deliverable?.text.toLowerCase()).toBe("website");
    expect(b.fields.find((f) => f.id === "pages")?.lines.map((l) => [l.text, l.wording])).toEqual([["Menu page", "reviewer"]]);
  });
});

/* ------------------------------------------------------------------ corrections (Rule 6, F10) */

describe("relabel with a reason", () => {
  const point = (r: RevisedReview, value: RegExp) => r.verification.points.find((p) => value.test(p.value));

  it("Unclear → Confirmed: the line is tagged ✎ Edited by you with the reason, and coverage and questions follow", () => {
    const before = revise(PS_EXAMPLE);
    const id = point(before, /quickly/u)?.id ?? "";
    const r = revise(PS_EXAMPLE, { relabels: { [id]: { label: "confirmed", reason: "Client said end of March on the phone" } } });
    const deadline = r.brief?.fields.find((f) => f.id === "deadline");
    expect(deadline?.lines).toMatchObject([{ text: "Quickly", provenance: "edited", reason: "Client said end of March on the phone" }]);
    expect(point(r, /quickly/u)).toMatchObject({ label: "confirmed", edit: { from: "unclear", via: "relabel" } });
    expect(r.questions.questions.some((q) => q.id === "date")).toBe(false);
    expect(r.changes).toEqual([{ kind: "relabel", id, reason: "Client said end of March on the phone" }]);
  });

  it("Confirmed → Out of scope moves the line to Not included, tagged", () => {
    const before = revise(WALKTHROUGH_B);
    const id = point(before, /^Menu page$/u)?.id ?? "";
    const r = revise(WALKTHROUGH_B, { relabels: { [id]: { label: "out_of_scope", reason: "Menu goes on Swiggy instead" } } });
    expect(fieldText(r.brief?.fields.find((f) => f.id === "pages") as never)).toBe("Home, Contact");
    expect(r.brief?.fields.find((f) => f.id === "excluded")?.lines.find((l) => l.pointIds.includes(id))).toMatchObject({ provenance: "edited", reason: "Menu goes on Swiggy instead" });
    expect(r.questions.questions.some((q) => q.covers.missing.includes("menu_content"))).toBe(false);
  });

  it("Confirmed → Unclear: the field goes back to To be confirmed and a question is asked", () => {
    const before = revise(WALKTHROUGH_B);
    const id = point(before, /15 January/u)?.id ?? "";
    const r = revise(WALKTHROUGH_B, { relabels: { [id]: { label: "unclear", reason: "Might be a soft date" } } });
    expect(fieldText(r.brief?.fields.find((f) => f.id === "deadline") as never)).toBe("To be confirmed · client wrote “finish by 15 January”");
    expect(r.questions.questions.find((q) => q.id === "date")?.text).toBe("You wrote “finish by 15 January”. Is that date fixed, or could it move?");
  });

  it("needs a reason, a real point, a change, and an allowed label", () => {
    const before = revise(WALKTHROUGH_B);
    const blog = point(before, /^Blog$/u)?.id ?? "";
    const home = point(before, /^Home page$/u)?.id ?? "";
    const r = revise(WALKTHROUGH_B, {
      relabels: {
        [home]: { label: "unclear", reason: "  " },
        p999: { label: "unclear", reason: "gone" },
        [blog]: { label: "confirmed", reason: "they want it" },
      },
    });
    expect(r.ignored).toEqual([
      { kind: "relabel", id: home, why: "reason_required" },
      { kind: "relabel", id: "p999", why: "not_found" },
      { kind: "relabel", id: blog, why: "not_allowed" },
    ]);
    expect(r.changes).toEqual([]);
    expect(relabelOptions({ topic: "exclusion", label: "out_of_scope" })).toEqual(["unclear"]);
    expect(relabelOptions({ topic: "page", label: "confirmed" })).toEqual(["unclear", "out_of_scope"]);
  });
});

describe("dismiss a vague flag with a reason", () => {
  it("a point that is only the vague word becomes Confirmed (tagged); a point that says more stays Unclear", () => {
    const { o } = rules(WALKTHROUGH_B);
    const simple = o.flags.find((f) => f.text === "simple")?.id ?? "";
    const cm = o.flags.find((f) => f.text === "clean and modern")?.id ?? "";
    const r = revise(WALKTHROUGH_B, { dismissedFlags: { [simple]: { reason: "Plain look is what they want" }, [cm]: { reason: "Fine" } } });
    const style = r.brief?.fields.find((f) => f.id === "style");
    expect(style?.lines.map((l) => [l.text, l.provenance, l.reason])).toEqual([["Simple", "edited", "Plain look is what they want"]]);
    expect(style?.hints.map((h) => h.quote)).toEqual(["“clean and modern, like the Starbucks site”"]);
    expect(r.flags.map((f) => f.id)).toEqual([]);
    expect(r.dismissedFlags.map((d) => d.reason)).toEqual(["Plain look is what they want", "Fine"]);
    expect(r.questions.questions.find((q) => q.id === "style")?.text).toContain("Starbucks site");
  });

  it("needs a reason and a real flag", () => {
    const r = revise(PS_EXAMPLE, { dismissedFlags: { f1: { reason: "" }, f9: { reason: "nope" } } });
    expect(r.ignored).toEqual([
      { kind: "flag_dismissed", id: "f1", why: "reason_required" },
      { kind: "flag_dismissed", id: "f9", why: "not_found" },
    ]);
  });
});

describe("“Not needed” and the project type", () => {
  it("a dismissed item loses its field, its checklist row and its question; core topics cannot be dismissed", () => {
    const r = revise(WALKTHROUGH_B, { notNeeded: { contact_contents: { reason: "Same as their Google listing" }, constraints: {} } });
    expect(r.brief?.fields.some((f) => f.id === "item:contact_contents")).toBe(false);
    expect(r.checklist?.rows.some((x) => x.id === "item:contact_contents")).toBe(false);
    expect(r.questions.questions.some((q) => q.covers.missing.includes("contact_contents"))).toBe(false);
    expect(r.notNeeded.map((n) => [n.entry.id, n.reason])).toEqual([["contact_contents", "Same as their Google listing"]]);
    expect(r.ignored).toEqual([{ kind: "not_needed", id: "constraints", why: "not_allowed" }]);
  });

  it("changing the type swaps the pack and keeps every core topic", () => {
    const r = revise(WALKTHROUGH_B, { userType: "ecommerce" });
    expect(r.projectType).toBe("ecommerce");
    const ids = r.brief?.fields.map((f) => f.id) ?? [];
    expect(ids).toContain("item:store_policies");
    expect(ids).not.toContain("item:site_updates");
    for (const core of ["deliverable", "deadline", "content", "responsibilities", "constraints", "done"]) expect(ids).toContain(core);
    expect(r.changes).toEqual([{ kind: "type", id: "ecommerce" }]);
  });

  it("“No project request found” gives no brief, unless the user picks a type", () => {
    const text = "Thanks for the call yesterday, it was great.";
    expect(revise(text)).toMatchObject({ notARequest: true, brief: null, checklist: null, message: "" });
    const r = revise(text, { userType: "website" });
    expect(r.notARequest).toBe(false);
    expect(r.brief?.fields.find((f) => f.id === "deliverable")?.state).toBe("tbc");
  });
});

describe("editing the brief, the checklist and the questions", () => {
  it("lines can be edited (✎ Edited by you), removed, or added (✎ Added by you); a filled To be confirmed field stays the user's", () => {
    const r = revise(WALKTHROUGH_B, {
      brief: {
        lines: { "pages:p4": "Menu with prices", "deliverable:p2": "" },
        added: [
          { id: "u1", fieldId: "constraints", text: "Budget ₹20,000 (said on the phone)" },
          { id: "u2", fieldId: "nope", text: "x" },
        ],
      },
    });
    const b = r.brief as Brief;
    expect(fieldText(b.fields.find((f) => f.id === "pages") as never)).toBe("Home, Menu with prices, Contact");
    expect(b.fields.find((f) => f.id === "pages")?.lines[1]).toMatchObject({ provenance: "edited", wording: "user", pointIds: ["p4"] });
    expect(b.fields.find((f) => f.id === "deliverable")?.state).toBe("tbc");
    expect(b.fields.find((f) => f.id === "constraints")?.lines).toMatchObject([{ text: "Budget ₹20,000 (said on the phone)", provenance: "added", spans: [] }]);
    expect(r.ignored).toEqual([{ kind: "brief_added", id: "u2", why: "not_found" }]);
    expect(rows(r)).toContain("✎ Menu with prices");
  });

  it("brief text is not evidence: it never changes labels, coverage or questions", () => {
    const plain = revise(WALKTHROUGH_B);
    const r = revise(WALKTHROUGH_B, { brief: { added: [{ id: "u1", fieldId: "done", text: "All pages work on mobile" }] } });
    expect(r.coverage).toEqual(plain.coverage);
    expect(r.questions).toEqual(plain.questions);
  });

  it("checklist rows can be edited, removed and added", () => {
    const r = revise(PS_EXAMPLE, { checklist: { text: { pages: "Page list: Home, About, Contact" }, removed: ["signoff"], added: [{ id: "c1", text: "Google Business profile" }] } });
    expect(rows(r)).toEqual([
      "✓ Website",
      "✎ Page list: Home, About, Contact",
      "○ Feature list: To be confirmed",
      "○ Text, images, logo and who sends them: To be confirmed",
      "○ Updates after launch: To be confirmed",
      "○ Live date: To be confirmed",
      "✎ Google Business profile",
    ]);
  });

  it("question edits and the opening line flow into the message; stale ids are reported", () => {
    const r = revise(PS_EXAMPLE, { questions: { removed: ["style", "q-old"], text: { date: "When must the site be live?" } }, opening: "Hi Ravi, a few quick questions:" });
    expect(r.message.split("\n").slice(0, 4)).toEqual(["Hi Ravi, a few quick questions:", "", "1. Which pages do you need, and what should visitors be able to do on the site (for example contact you, book, or buy)?", "2. When must the site be live?"]);
    expect(r.questions.questions.some((q) => q.id === "style")).toBe(false);
    expect(r.ignored).toEqual([{ kind: "question_removed", id: "q-old", why: "not_found" }]);
  });

  it("no edits: the same coverage and questions as the review itself", () => {
    const { a, o } = rules(WALKTHROUGH_B);
    const r = reviseReview({ analysis: a, outcome: o });
    expect(r.coverage).toEqual(o.coverage);
    expect(r.questions.questions.map((q) => q.text)).toEqual(buildQuestions({ analysis: a, verification: o.verification, coverage: o.coverage, flags: o.flags }).questions.map((q) => q.text));
    expect(r.changes).toEqual([]);
    expect(r.ignored).toEqual([]);
  });

  it("stored edits are parsed safely", () => {
    expect(parseReviewEdits({ relabels: { p1: { label: "confirmed", reason: "ok then" } } })).not.toBeNull();
    expect(parseReviewEdits({ relabels: { p1: { label: "missing", reason: "x" } } })).toBeNull();
    expect(parseReviewEdits({ userType: "not_a_request" })).toBeNull();
    expect(parseReviewEdits("garbage")).toBeNull();
  });
});

/* ------------------------------------------------------------------ invariants */

const CORPUS = [WALKTHROUGH_B, BAKERY, PS_EXAMPLE, ...[...COVERAGE_DEV, ...COVERAGE_SECOND, ...COVERAGE_UNSEEN, ...RULES_DEV, ...RULES_SECOND, ...RULES_UNSEEN].map((s) => s.text)];

function briefInvariants(r: RevisedReview, a: SourceAnalysis): boolean {
  if (!r.brief || !r.coverage) return r.notARequest;
  const b = r.brief;
  const text = a.source.text;
  const lower = text.toLowerCase().replace(/\s+/gu, " ");
  const points = new Map(r.verification.points.map((p) => [p.id, p]));
  const fields = new Map(b.fields.map((f) => [f.id, f]));
  const lines = b.fields.flatMap((f) => f.lines.map((l) => ({ f, l })));
  const checks: Record<string, boolean> = {
    status: b.status === BRIEF_STATUS,
    clientLinesFromLabelledPoints: lines.every(({ f, l }) => l.provenance !== "client" || (l.pointIds.length > 0 && l.spans.length > 0 && l.pointIds.every((id) => points.get(id)?.label === (f.kind === "excluded" ? "out_of_scope" : "confirmed")))),
    quotedLinesVerbatim: lines.every(({ l }) => l.wording !== "quote" || lower.includes(l.text.toLowerCase().replace(/\s+/gu, " "))),
    hintsVerbatim: b.fields.every((f) => f.hints.every((h) => lower.includes(h.quote.slice(1, -1).replace(/…$/u, "").toLowerCase().replace(/\s+/gu, " ")))),
    missingHasField: r.coverage.missing.every((m) => {
      const core = BRIEF_TEMPLATE.fields.filter((f) => "core" in f && f.core === m.id).map((f) => fields.get(f.id));
      const item = fields.get(`item:${m.id}`);
      if (item) return item.state === "tbc";
      return core.length > 0 && core.every((f) => !!f && (f.state === "tbc" || f.missingParts.length > 0));
    }),
    everyConfirmedPointShown: r.verification.points.filter((p) => p.label === "confirmed").every((p) => lines.some(({ l }) => l.pointIds.includes(p.id))),
    coreShown: ["deliverable", "deadline", "content", "responsibilities", "constraints", "done"].every((id) => fields.has(id)),
    checklistAgrees: (r.checklist?.rows ?? []).every((row) => row.fieldId === "" || fields.has(row.fieldId)),
    uniqueFields: new Set(b.fields.map((f) => f.id)).size === b.fields.length,
  };
  const failed = Object.keys(checks).filter((k) => !checks[k]);
  const ok = failed.length === 0;
  if (!ok) console.log("FAILED", failed.join(","), JSON.stringify(r.coverage.missing.map((m) => [m.id, m.kind])), JSON.stringify(b.fields.map((f) => [f.id, f.state, f.missingParts.length])));
  if (!ok) console.log("FAIL", text.slice(0, 80), JSON.stringify(table(b)));
  return ok;
}

describe("invariants", () => {
  it.each(CORPUS.map((t) => [t.slice(0, 60), t]))("%s…", (_, text) => {
    const { a, o } = rules(text);
    expect(briefInvariants(reviseReview({ analysis: a, outcome: o }), a)).toBe(true);
  });

  it("hold under random relabels, dismissals and edits (property)", async () => {
    const sentences = CORPUS.flatMap((t) => analyse(t).sentences.map((s) => t.slice(s.start, s.end)));
    await fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...sentences), { minLength: 1, maxLength: 6 }),
        fc.array(fc.tuple(fc.nat(30), fc.constantFrom("confirmed", "unclear", "out_of_scope") as fc.Arbitrary<"confirmed" | "unclear" | "out_of_scope">), { maxLength: 4 }),
        fc.array(fc.nat(10), { maxLength: 3 }),
        fc.subarray(["brand_assets", "site_updates", "menu_content", "contact_contents", "store_policies", "delivery", "app_backend"]),
        (picked, relabels, flagIdx, notNeeded) => {
          const { a, o } = rules(picked.join(" "));
          const edits: ReviewEdits = {
            relabels: Object.fromEntries(relabels.map(([i, label]) => [o.verification.points[i % Math.max(1, o.verification.points.length)]?.id ?? "p1", { label, reason: "user said so" }])),
            dismissedFlags: Object.fromEntries(flagIdx.map((i) => [o.flags[i % Math.max(1, o.flags.length)]?.id ?? "f1", { reason: "fine here" }])),
            notNeeded: Object.fromEntries(notNeeded.map((id) => [id, {}])),
          };
          const r = reviseReview({ analysis: a, outcome: o }, edits);
          const again = reviseReview({ analysis: a, outcome: o }, edits);
          const edited = new Set(r.verification.points.filter((p) => p.edit && p.label !== "unclear").map((p) => p.id));
          const tagged = (r.brief?.fields ?? []).flatMap((f) => f.lines).filter((l) => l.pointIds.some((id) => edited.has(id)));
          return (
            briefInvariants(r, a) &&
            JSON.stringify(r) === JSON.stringify(again) &&
            r.questions.questions.length <= 6 &&
            tagged.every((l) => l.provenance === "edited" && typeof l.reason === "string")
          );
        },
      ),
      { numRuns: 200, seed: 9 },
    );
  });
});

describe("brief.json", () => {
  it("every field with a core topic names a real one, and ids are unique", () => {
    const ids = BRIEF_TEMPLATE.fields.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const r = revise(PS_EXAMPLE);
    const cores = new Set(r.coverage?.entries.filter((e) => e.kind === "core").map((e) => e.id));
    for (const f of BRIEF_TEMPLATE.fields) if ("core" in f && f.core) expect(cores.has(f.core), f.id).toBe(true);
    for (const row of BRIEF_TEMPLATE.checklist) if ("from" in row) expect(ids).toContain(row.from);
  });

  it("buildBrief and buildChecklist are pure", () => {
    const { a, o } = rules(WALKTHROUGH_B);
    const input = { analysis: a, verification: o.verification, coverage: o.coverage as NonNullable<typeof o.coverage> };
    expect(buildBrief(input)).toEqual(buildBrief(input));
    expect(buildChecklist(buildBrief(input), "website")).toEqual(buildChecklist(buildBrief(input), "website"));
  });
});

describe("Module 13: one statement in two fields, and partly settled content", () => {
  it("a statement that settles content and duties is in both fields, marked the second time", () => {
    const b = revise("A website for our gym with a classes page. Our trainer will send the photos.").brief as Brief;
    const content = b.fields.find((f) => f.id === "content");
    const duties = b.fields.find((f) => f.id === "responsibilities");
    expect(content?.lines[0]?.note).toBeUndefined();
    expect(duties?.lines[0]?.note).toBe("also under Content from");
  });
  it("content parts say what is still open without adding Missing items", () => {
    const photosOnly = revise("A website for our gym with a classes page. Our trainer will send the photos.");
    const both = revise("A website for our gym with a classes page. Our trainer will send the photos and the text.");
    const parts = (r: RevisedReview) => r.brief?.fields.find((f) => f.id === "content")?.missingParts.map((p) => p.id);
    expect(parts(photosOnly)).toEqual(["text"]);
    expect(parts(both)).toEqual([]);
    expect(photosOnly.coverage?.missing.map((m) => m.id)).toEqual(both.coverage?.missing.map((m) => m.id));
    expect(photosOnly.coverage?.missing.some((m) => m.id === "content")).toBe(false);
  });
  it("a checklist row the user rewrites drops the open parts with the client's lines", () => {
    const r = revise(BAKERY, { checklist: { text: { content: "Photos from the nephew; text by us" } } });
    const row = r.checklist?.rows.find((x) => x.id === "content");
    expect(row?.label).toBe("Photos from the nephew; text by us");
    expect(row?.missingParts).toBeUndefined();
  });
});
