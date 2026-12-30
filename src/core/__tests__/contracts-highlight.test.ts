import { ModelReview, makeModelReview, modelReviewJsonSchema, LIMITS } from "../contracts";
import { buildHighlightSegments, isValidSpan } from "../text/highlight";
import { normalizeText } from "../text/normalize";
import { locateQuote } from "../text/locate";
import { BAKERY } from "./fixtures";

describe("ModelReview contract (plan 5.5, unit citations)", () => {
  const item = { topic: "deliverable", value: "A website", label: "confirmed", units: ["S2"], phrase: "simple website", reason: "" };
  const good = { projectType: "website", items: [item], vagueTerms: [{ term: "modern", category: "subjective", unit: "S7" }] };
  const withItem = (patch: Record<string, unknown>) => ({ ...good, items: [{ ...item, ...patch }] });
  const ok = (v: unknown, schema = ModelReview) => schema.safeParse(v).success;

  it("accepts a well-formed review", () => {
    expect(ok(good)).toBe(true);
  });

  it("does not let the model output Missing", () => {
    expect(ok(withItem({ label: "missing" }))).toBe(false);
  });

  it("rejects unknown topics, project types and vague categories", () => {
    expect(ok({ ...good, projectType: "blockchain" })).toBe(false);
    expect(ok(withItem({ topic: "budget" }))).toBe(false);
    expect(ok({ ...good, vagueTerms: [{ term: "nice", category: "vibes", unit: "S1" }] })).toBe(false);
  });

  it("requires one to four well-formed unit ids", () => {
    expect(ok(withItem({ units: [] }))).toBe(false);
    expect(ok(withItem({ units: ["S1", "S2", "S3", "S4", "S5"] }))).toBe(false);
    expect(ok(withItem({ units: ["the second sentence"] }))).toBe(false);
    expect(ok(withItem({ units: ["S0"] }))).toBe(false);
    expect(ok(withItem({ units: ["R3"] }))).toBe(true);
  });

  it("with the request's ids, rejects any id that does not exist", () => {
    const strict = makeModelReview(["S1", "S2", "S3", "S7"]);
    expect(ok(good, strict)).toBe(true);
    expect(ok(withItem({ units: ["S4"] }), strict)).toBe(false);
  });

  it("enforces phrase, reason and value lengths; empty phrase and reason are allowed", () => {
    expect(ok(withItem({ phrase: "", reason: "" }))).toBe(true);
    expect(ok(withItem({ phrase: "x".repeat(LIMITS.maxQuoteChars + 1) }))).toBe(false);
    expect(ok(withItem({ reason: "x".repeat(LIMITS.maxReasonChars + 1) }))).toBe(false);
    expect(ok(withItem({ value: "x".repeat(LIMITS.maxValueChars + 1) }))).toBe(false);
    expect(ok(withItem({ value: "" }))).toBe(false);
  });

  it("requires every field (strict structured output)", () => {
    const { phrase: _p, ...noPhrase } = item;
    expect(ok({ ...good, items: [noPhrase] })).toBe(false);
  });

  it("caps items at 40", () => {
    expect(ok({ ...good, items: Array.from({ length: 41 }, () => item) })).toBe(false);
  });

  it("strips fields the model has no right to set, such as spans or check results", () => {
    const r = ModelReview.safeParse(withItem({ check: "matched", span: { start: 0, end: 5 } }));
    expect(r.success).toBe(true);
    if (r.success) expect(Object.keys(r.data.items[0]!)).not.toContain("check");
  });

  it("exports a portable strict JSON Schema: no 'missing', ids as an enum, all fields required", () => {
    const schema = modelReviewJsonSchema(["S1", "S2"]);
    const text = JSON.stringify(schema);
    expect(text).toContain('"enum":["confirmed","unclear"]');
    expect(text).not.toContain('"missing"');
    expect(text).toContain('"enum":["S1","S2"]');
    expect(text).not.toMatch(/"\$schema"|"maxLength"|"minItems"|"pattern"/);
    const itemSchema = (schema as any).properties.items.items;
    expect(itemSchema.additionalProperties).toBe(false);
    expect([...itemSchema.required].sort()).toEqual(["label", "phrase", "reason", "topic", "units", "value"]);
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
