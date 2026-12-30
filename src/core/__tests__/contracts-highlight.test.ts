import { ModelReview, ModelItem, modelReviewJsonSchema, LIMITS } from "../contracts";
import { buildHighlightSegments, isValidSpan } from "../text/highlight";
import { normalizeText } from "../text/normalize";
import { locateQuote } from "../text/locate";
import { BAKERY } from "./fixtures";

describe("ModelReview contract (plan 5.5)", () => {
  const good = {
    projectType: "website",
    items: [{ topic: "deliverable", value: "A website", label: "confirmed", quote: "website" }],
    vagueTerms: [{ term: "modern", category: "subjective", quote: "modern" }],
  };

  it("accepts a well-formed review", () => {
    expect(ModelReview.safeParse(good).success).toBe(true);
  });

  it("does not let the model output Missing", () => {
    const bad = { ...good, items: [{ ...good.items[0], label: "missing" }] };
    expect(ModelReview.safeParse(bad).success).toBe(false);
  });

  it("rejects unknown topics and project types", () => {
    expect(ModelReview.safeParse({ ...good, projectType: "blockchain" }).success).toBe(false);
    expect(ModelItem.safeParse({ ...good.items[0], topic: "budget" }).success).toBe(false);
  });

  it("enforces quote and value lengths", () => {
    expect(ModelItem.safeParse({ ...good.items[0], quote: "a" }).success).toBe(false);
    expect(ModelItem.safeParse({ ...good.items[0], quote: "x".repeat(LIMITS.maxQuoteChars + 1) }).success).toBe(false);
    expect(ModelItem.safeParse({ ...good.items[0], value: "x".repeat(LIMITS.maxValueChars + 1) }).success).toBe(false);
    expect(ModelItem.safeParse({ ...good.items[0], value: "" }).success).toBe(false);
  });

  it("caps items at 40", () => {
    const many = { ...good, items: Array.from({ length: 41 }, () => good.items[0]) };
    expect(ModelReview.safeParse(many).success).toBe(false);
  });

  it("strips fields the model has no right to set, such as spans or check results", () => {
    const sneaky = { ...good, items: [{ ...good.items[0], check: "matched", span: { start: 0, end: 5 } }] };
    const r = ModelReview.safeParse(sneaky);
    expect(r.success).toBe(true);
    if (r.success) expect(Object.keys(r.data.items[0]!)).not.toContain("check");
  });

  it("exports a JSON Schema whose label enum has no 'missing'", () => {
    const schema = JSON.stringify(modelReviewJsonSchema());
    expect(schema).toContain('"enum":["confirmed","unclear"]');
    expect(schema).not.toContain('"missing"');
    expect(schema).toContain('"not_a_request"');
  });
});

describe("highlight segments (the source pane renders these as text, never HTML)", () => {
  it("cuts the text into segments that rebuild it exactly", () => {
    const n = normalizeText(BAKERY);
    const marks = ["online ordering", "Maybe online ordering later", "not now"].map((q, i) => {
      const m = locateQuote(n, q);
      if (m.status !== "matched") throw new Error(q);
      return { id: `m${i}`, ...m.spans[0]! };
    });
    const { segments, rejected } = buildHighlightSegments(BAKERY, marks);
    expect(rejected).toEqual([]);
    expect(segments.map((s) => s.text).join("")).toBe(BAKERY);
    const covered = segments.filter((s) => s.markIds.length > 0);
    expect(covered.map((s) => [s.text, s.markIds])).toEqual([
      ["Maybe ", ["m1"]],
      ["online ordering", ["m0", "m1"]],
      [" later", ["m1"]],
      ["not now", ["m2"]],
    ]);
  });

  it("rejects out-of-range, empty, fractional and surrogate-splitting marks", () => {
    const t = "go 🚀 now";
    const { segments, rejected } = buildHighlightSegments(t, [
      { id: "a", start: -1, end: 2 },
      { id: "b", start: 3, end: 3 },
      { id: "c", start: 1.5, end: 2 },
      { id: "d", start: 4, end: 6 },
      { id: "e", start: 0, end: 99 },
      { id: "ok", start: 3, end: 5 },
    ]);
    expect(rejected.map((m) => m.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(segments.find((s) => s.markIds.includes("ok"))?.text).toBe("🚀");
    expect(isValidSpan(t, { start: 3, end: 5 })).toBe(true);
  });

  it("returns the whole text as one segment when there are no marks", () => {
    expect(buildHighlightSegments("abc", []).segments).toEqual([{ start: 0, end: 3, text: "abc", markIds: [] }]);
    expect(buildHighlightSegments("", []).segments).toEqual([]);
  });
});
