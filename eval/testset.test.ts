/** The test set itself: well formed, phrases copied exactly, at least 20 requests (plan 3.3). No product code runs here. */
import { describe, expect, it } from "vitest";
import { TESTSET } from "./testset";

describe("test set", () => {
  it("has at least 20 requests with unique ids, covering every hard case of the plan", () => {
    expect(TESTSET.length).toBeGreaterThanOrEqual(20);
    expect(new Set(TESTSET.map((t) => t.id)).size).toBe(TESTSET.length);
    const cases = new Set(TESTSET.flatMap((t) => t.cases));
    for (const c of ["problem_statement", "very_short", "long_detailed", "hedges_negations", "contradiction"]) expect(cases.has(c as never), c).toBe(true);
    for (const type of ["website", "ecommerce", "mobile_app", "other", "not_a_request"]) expect(TESTSET.some((t) => t.type === type), type).toBe(true);
  });
  it.each(TESTSET.map((t) => [t.id, t]))("%s: every labelled phrase is in the text", (_, t) => {
    for (const [, , phrase] of t.expect) expect(t.text, phrase).toContain(phrase);
    for (const trap of t.traps) expect(t.text, trap).toContain(trap);
    for (const [term] of t.vague) expect(t.text, term).toContain(term);
    for (const s of t.secrets ?? []) expect(t.text, s).toContain(s);
    expect(t.annotators.length).toBeGreaterThan(0);
  });
});
