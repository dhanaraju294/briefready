import * as fc from "fast-check";
import { PhraseMatcher, compilePattern } from "../scan/matcher";
import { tokenize } from "../scan/tokens";
import { buildFlags, mergeModelVagueTerms, scanCues, scanSource, scanVague, type VagueHit } from "../scan/scan";
import { TRIGGER_LEXICON, VAGUE_LEXICON, adverbOf } from "../lexicon";
import { VAGUE_CATEGORIES } from "../contracts";
import { buildUnits, unitIndex } from "../text/units";
import { normalizeText } from "../text/normalize";
import { BAKERY, BAKERY_MESSY, PS_EXAMPLE } from "./fixtures";
import { VAGUE_DEVSET, VAGUE_SECOND, VAGUE_UNSEEN_2, type DevCase } from "./vague-devset";

const vagueOf = (t: string) => scanVague(t).map((h) => [h.text, h.category]);
const cuesOf = (t: string) => scanCues(t).map((c) => [c.text, c.category, c.direction]);

describe("tokens", () => {
  it("keeps words whole, punctuation separate, and drops intra-word hyphens", () => {
    const t = "User-friendly e.g. don’t 8,000 ASAP!! user - friendly";
    expect(tokenize(t).map((k) => k.norm)).toEqual(["user", "friendly", "e.g", ".", "don't", "8,000", "asap", "!", "!", "user", "-", "friendly"]);
    for (const k of tokenize(t)) expect(t.slice(k.start, k.end)).toBe(k.text);
  });

  it("marks numbers and line breaks", () => {
    const ts = tokenize("about 30k\nfifty 2.5 x");
    expect(ts.map((k) => k.isNumber)).toEqual([false, true, true, true, false]);
    expect(ts.map((k) => k.newlineBefore)).toEqual([false, false, true, false, false]);
  });
});

describe("phrase matcher", () => {
  it("compiles placeholders and punctuation", () => {
    expect(compilePattern("around {num}")).toEqual([{ kind: "lit", value: "around" }, { kind: "num" }]);
    expect(compilePattern("no ,")).toEqual([{ kind: "lit", value: "no" }, { kind: "lit", value: "," }]);
    expect(compilePattern("user-friendly")).toEqual(compilePattern("user friendly"));
  });

  it("rejects empty and placeholder-only patterns", () => {
    const m = new PhraseMatcher<string>();
    expect(() => m.add("  ", "x")).toThrow();
    expect(() => m.add("{num} {any}", "x")).toThrow();
  });

  it("longest match wins; exceptions win then disappear", () => {
    const m = new PhraseMatcher<string>({ isException: (p) => p === "EXC" });
    m.add("no", "NEG");
    m.add("no later than", "EXC");
    m.add("best", "SUP");
    m.add("all the best", "EXC");
    const out = (t: string) => m.match(tokenize(t)).map((x) => [t.slice(x.start, x.end), x.payload]);
    expect(out("no later than Friday, no blog")).toEqual([["no", "NEG"]]);
    expect(out("All the best! We want the best site")).toEqual([["best", "SUP"]]);
  });

  it("never matches across punctuation or a line break", () => {
    const m = new PhraseMatcher<string>();
    m.add("easy to use", "X");
    expect(m.match(tokenize("easy. To use"))).toHaveLength(0);
    expect(m.match(tokenize("easy to\nuse"))).toHaveLength(0);
    expect(m.match(tokenize("Easy  to   use"))).toHaveLength(1);
  });

  it("returns non-overlapping matches in order, on random input", async () => {
    const m = new PhraseMatcher<number>();
    ["a", "a b", "b c", "a b c d", "c", "{num} b"].forEach((p, i) => m.add(p, i));
    await fc.assert(
      fc.property(fc.array(fc.constantFrom("a", "b", "c", "d", "5", ",", "\n"), { maxLength: 40 }), (ws) => {
        const ms = m.match(tokenize(ws.join(" ")));
        for (let k = 1; k < ms.length; k++) expect(ms[k]!.first).toBeGreaterThanOrEqual(ms[k - 1]!.last);
      }),
      { numRuns: 500 },
    );
  });
});

describe("lexicons", () => {
  it("cover all seven ISO 29148 categories with a reason and what to ask", () => {
    for (const c of VAGUE_CATEGORIES) {
      expect(VAGUE_LEXICON.entries.some((e) => e.category === c)).toBe(true);
      expect(VAGUE_LEXICON.categories[c].why.length).toBeGreaterThan(10);
    }
  });

  it("contain every hedge, negation and condition the plan names (5.3 Step 2)", () => {
    const has = (cat: string, term: string) => TRIGGER_LEXICON.rules.some((r) => r.category === cat && r.terms.includes(term));
    for (const t of ["maybe", "might", "possibly", "ideally", "probably", "if possible", "not sure"]) expect(has("HEDGE", t)).toBe(true);
    expect(has("DEFERRAL", "later")).toBe(true);
    for (const t of ["no", "not", "don't", "without", "no need for"]) expect(has("NEGATION", t)).toBe(true);
    for (const t of ["if", "unless", "depending on"]) expect(has("CONDITION", t)).toBe(true);
  });

  it("have no duplicate patterns (a pattern means one thing)", () => {
    const seen = new Map<string, string>();
    const key = (p: string) => JSON.stringify(compilePattern(p));
    for (const r of TRIGGER_LEXICON.rules) {
      for (const t of r.terms) {
        expect(seen.get(key(t)), `trigger "${t}" listed twice`).toBeUndefined();
        seen.set(key(t), r.category);
      }
    }
    const vseen = new Set<string>();
    for (const t of [...VAGUE_LEXICON.entries.flatMap((e) => e.terms), ...VAGUE_LEXICON.exceptions]) {
      expect(vseen.has(key(t)), `vague term "${t}" listed twice`).toBe(false);
      vseen.add(key(t));
    }
  });

  it("every exception actually overrides a term (no dead entries)", () => {
    for (const ex of VAGUE_LEXICON.exceptions) {
      const sample = `${ex.replace("{num}", "5").replace("{any}", "nice")} pages`;
      const m = new PhraseMatcher<string>();
      for (const e of VAGUE_LEXICON.entries) for (const t of e.terms) m.add(t, t);
      expect(m.allMatches(tokenize(sample)).length, `exception "${ex}" overrides nothing`).toBeGreaterThan(0);
    }
  });
});

describe("vague terms: the plan's walkthroughs", () => {
  it("A: 'Build a modern website quickly.' → modern (subjective), quickly (time)", () => {
    expect(vagueOf(PS_EXAMPLE)).toEqual([
      ["modern", "subjective"],
      ["quickly", "time"],
    ]);
  });

  it("B: bakery → simple, and one flag for 'clean and modern'", () => {
    const units = buildUnits({ id: "s", text: BAKERY });
    const r = scanSource(BAKERY, units);
    expect(r.vague.map((h) => h.text)).toEqual(["simple", "clean", "modern"]);
    expect(r.flags.map((f) => [f.text, f.category, f.unitId])).toEqual([
      ["simple", "subjective", "S2"],
      ["clean and modern", "subjective", "S7"],
    ]);
    expect(r.flags[1]!.hits).toHaveLength(2);
  });

  it("every hit carries a reason and what to ask for", () => {
    for (const h of scanVague("Make it fast, all pages, etc. ASAP if possible, better than before.")) {
      expect(h.why.length).toBeGreaterThan(10);
      expect(h.ask.length).toBeGreaterThan(3);
    }
  });

  it("spans are exact on messy copy-paste text", () => {
    for (const h of scanVague(BAKERY_MESSY)) expect(BAKERY_MESSY.slice(h.start, h.end)).toBe(h.text);
    expect(scanVague(BAKERY_MESSY).map((h) => h.text)).toEqual(["simple", "clean", "modern"]);
  });
});

describe("vague terms: false alarms are cut", () => {
  it("exceptions", () => {
    expect(vagueOf("All the best, best regards. Good morning! Let us know any questions.")).toEqual([]);
    expect(vagueOf("Deliver by Friday at the latest. At least 5 pages, at most 8.")).toEqual([]);
    expect(vagueOf("Best before dates on fast food items. That's all, thanks a lot.")).toEqual([]);
    expect(vagueOf("Add a page with more info. Prices less than 500.")).toEqual([]);
  });

  it("business names are not descriptions", () => {
    expect(vagueOf("Site for Modern Bakery in Vizag.")).toEqual([]);
    expect(vagueOf("Clean Cakes Pvt Ltd needs a logo.")).toEqual([]);
    expect(vagueOf("It should look Clean and Modern.")).toEqual([
      ["Clean", "subjective"],
      ["Modern", "subjective"],
    ]);
    expect(vagueOf("Simple design please.")).toEqual([["Simple", "subjective"]]);
  });

  it("numbers make approximations, not every 'about'", () => {
    expect(vagueOf("About us page. Around 20 products, about 3 lakh budget.")).toEqual([
      ["Around 20", "quantity"],
      ["about 3", "quantity"],
    ]);
  });

  it("comparatives take their word along; bounded amounts stay quiet", () => {
    expect(vagueOf("Make it more modern and faster. No more than 5 pages.")).toEqual([
      ["more modern", "comparative"],
      ["faster", "comparative"],
    ]);
  });
});

function score(set: readonly DevCase[]) {
  const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;
  const results = set.map((c) => {
    const hits = scanVague(c.text);
    const gold = c.vague.map(([term, category]) => {
      const [word, nth] = term.split("#") as [string, string | undefined];
      let at = -1;
      for (let k = 0; k < Number(nth ?? 1); k++) at = c.text.indexOf(word, at + 1);
      if (at < 0) throw new Error(`label "${term}" not in text`);
      return { start: at, end: at + word.length, term, category };
    });
    const found = gold.filter((g) => hits.some((h) => overlaps(h, g)));
    const rightCategory = found.filter((g) => hits.some((h) => overlaps(h, g) && h.category === g.category));
    const falseAlarms = hits.filter((h) => !gold.some((g) => overlaps(h, g)));
    return { gold, found, rightCategory, falseAlarms, missed: gold.filter((g) => !found.includes(g)) };
  });
  const sum = (f: (r: (typeof results)[number]) => number) => results.reduce((a, r) => a + f(r), 0);
  const gold = sum((r) => r.gold.length);
  const found = sum((r) => r.found.length);
  const right = sum((r) => r.rightCategory.length);
  const fa = sum((r) => r.falseAlarms.length);
  return {
    results,
    gold,
    recall: found / gold,
    categoryRight: right / found,
    precision: found / (found + fa),
    summary:
      `${gold} labelled terms · recall ${((100 * found) / gold).toFixed(1)}% · category right ${((100 * right) / found).toFixed(1)}% · ` +
      `precision ${((100 * found) / (found + fa)).toFixed(1)}%\n` +
      `  missed: ${results.flatMap((r) => r.missed.map((m) => m.term)).join(", ") || "none"}\n` +
      `  false alarms: ${results.flatMap((r) => r.falseAlarms.map((h) => h.text)).join(", ") || "none"}`,
  };
}

describe("vague terms: general rules (lexicon v1.1)", () => {
  it("derives -ly adverbs by English spelling rules", () => {
    expect(["smooth", "easy", "simple", "basic", "full", "secure", "ok", "nicely"].map(adverbOf)).toEqual([
      "smoothly", "easily", "simply", "basically", "fully", "securely", null, null,
    ]);
    expect(vagueOf("It must run smoothly and securely.")).toEqual([
      ["smoothly", "subjective"],
      ["securely", "quantity"],
    ]);
    expect(vagueOf("We simply need a menu. Usually we open at 9.")).toEqual([]); // discourse adverbs are excluded
  });

  it("a degree word widens a known term and flags an unknown gradable word", () => {
    expect(vagueOf("Make it very simple and really youthful.")).toEqual([
      ["very simple", "subjective"],
      ["really youthful", "subjective"],
    ]);
    expect(scanVague("It should be super spacious.")[0]!.why).toBe(VAGUE_LEXICON.degreeWhy);
  });

  it("degree words before verbs and function words stay quiet", () => {
    expect(vagueOf("We really need a menu. Thanks very much, so that we can start. I am very happy to work with you.")).toEqual([]);
  });

  it("finds NASA ARM weak phrases", () => {
    expect(vagueOf("Provide adequate hosting and timely updates, as appropriate.").map((x) => x[0])).toEqual(["adequate", "timely", "as appropriate"]);
  });
});

describe("vague terms: development set (plan target ≥ 90% recall)", () => {
  const s = score(VAGUE_DEVSET);

  it("reports the numbers", () => {
    console.log(`vague DEV set: ${s.summary}`);
  });

  it("recall is at least 90%", () => {
    expect(s.recall).toBeGreaterThanOrEqual(0.9);
  });

  it("category is right for at least 90% of found terms", () => {
    expect(s.categoryRight).toBeGreaterThanOrEqual(0.9);
  });

  it("precision is at least 85% (keyword tools in the literature: 59%)", () => {
    expect(s.precision).toBeGreaterThanOrEqual(0.85);
  });

  it("requests with no vague terms produce no flags", () => {
    VAGUE_DEVSET.forEach((c, i) => {
      if (c.vague.length === 0) expect(s.results[i]!.falseAlarms.map((h) => h.text)).toEqual([]);
    });
  });
});

describe("vague terms: second set (baseline v1.0.0: recall 57.8%)", () => {
  const s = score(VAGUE_SECOND);
  it("reports the numbers", () => {
    console.log(`vague SECOND set: ${s.summary}`);
  });
  it("keeps precision high", () => {
    expect(s.precision).toBeGreaterThanOrEqual(0.9);
  });
});

describe("vague terms: unseen set (never used for tuning)", () => {
  const s = score(VAGUE_UNSEEN_2);
  it("reports the honest numbers", () => {
    console.log(`vague UNSEEN set: ${s.summary}`);
  });
  it("stays above a floor: rules alone find most terms; model flags (Module 7) add the rest", () => {
    expect(s.recall).toBeGreaterThanOrEqual(0.6);
    expect(s.precision).toBeGreaterThanOrEqual(0.8);
  });
});

describe("context cues (ConText triggers for the guard)", () => {
  it("bakery: Maybe (hedge), later (deferral), not now (negation, backward), No need for (negation, forward)", () => {
    expect(cuesOf(BAKERY)).toEqual([
      ["Maybe", "HEDGE", "BIDIRECTIONAL"],
      ["later", "DEFERRAL", "BIDIRECTIONAL"],
      ["not now", "NEGATION", "BACKWARD"],
      ["No need for", "NEGATION", "FORWARD"],
    ]);
  });

  it("pseudo-triggers are not negations or conditions", () => {
    expect(cuesOf("Deliver no later than 15 Jan. No more than 5 pages. No problem with that.")).toEqual([]);
    expect(cuesOf("Let me know if you can do it. Not only a site, a logo too.")).toEqual([]);
    expect(cuesOf("No, we need a menu page.")).toEqual([]);
  });

  it("the longest trigger wins", () => {
    expect(cuesOf("If possible add a blog.")).toEqual([["If possible", "HEDGE", "BIDIRECTIONAL"]]);
    expect(cuesOf("Not sure about the blog.")).toEqual([["Not sure about", "HEDGE", "FORWARD"]]);
    expect(cuesOf("A blog is not needed.")).toEqual([["is not needed", "NEGATION", "BACKWARD"]]);
    expect(cuesOf("We don't need a shop.")).toEqual([["don't need", "NEGATION", "FORWARD"]]);
  });

  it("May the month is not 'may' the hedge", () => {
    expect(cuesOf("Launch on 5 May. Deadline in May 2027.")).toEqual([]);
    expect(cuesOf("We may need a shop.")).toEqual([["may", "HEDGE", "FORWARD"]]);
  });

  it("covers exclusions, deferrals and conditions as clients write them", () => {
    expect(cuesOf("Without login. Everything except for payments.")).toEqual([
      ["Without", "NEGATION", "FORWARD"],
      ["except for", "NEGATION", "FORWARD"],
    ]);
    expect(cuesOf("Shop in phase 2, depending on budget. Colours TBD.")).toEqual([
      ["phase 2", "DEFERRAL", "BIDIRECTIONAL"],
      ["depending on", "CONDITION", "BIDIRECTIONAL"],
      ["TBD", "HEDGE", "BIDIRECTIONAL"],
    ]);
    expect(cuesOf("Colours are up to you.")).toEqual([["up to you", "HEDGE", "BACKWARD"]]);
    expect(cuesOf("We can't provide photos.")).toEqual([["can't", "NEGATION", "FORWARD"]]);
  });

  it("cue spans are exact and never cross punctuation", () => {
    const t = "Not. Needed, maybe!";
    const cs = scanCues(t);
    expect(cs.map((c) => c.text)).toEqual(["Not", "maybe"]);
    for (const c of cs) expect(t.slice(c.start, c.end)).toBe(c.text);
  });

  it("terminating terms are reported so the guard can end a scope", () => {
    const cs = scanCues("Not sure about the blog, but we need a menu. Everything except a shop.");
    expect(cs.map((c) => [c.text, c.category, c.terminates])).toEqual([
      ["Not sure about", "HEDGE", false],
      ["but", "TERMINATE", true],
      ["except", "NEGATION", true],
    ]);
  });

  it("each cue carries its effect for the guard", () => {
    const eff = Object.fromEntries(scanCues("Maybe later, if budget allows. No blog.").map((c) => [c.text, c.effect]));
    expect(eff).toEqual({ Maybe: "unclear", later: "unclear", "if budget allows": "unclear", No: "out_of_scope" });
  });

  it("assigns cues and flags to units", () => {
    const units = buildUnits({ id: "s", text: BAKERY });
    const r = scanSource(BAKERY, units);
    expect(r.cues.map((c) => c.unitId)).toEqual(["S3", "S3", "S3", "S4"]);
  });
});

describe("model flags (F5, model half)", () => {
  const units = buildUnits({ id: "s", text: BAKERY });
  const ctx = { text: BAKERY, normalized: normalizeText(BAKERY), byId: unitIndex(units) };
  const rule = scanVague(BAKERY, units);

  it("adds a verified model term, rejects unverifiable and duplicate ones", () => {
    const r = mergeModelVagueTerms(ctx, rule, [
      { term: "like the Starbucks site", category: "comparative", unit: "S7" },
      { term: "modern", category: "subjective", unit: "S7" },
      { term: "sleek", category: "subjective", unit: "S7" },
      { term: "simple", category: "subjective", unit: "S99" },
      { term: "Starbucks", category: "subjective", unit: "S2" },
    ]);
    expect(r.added.map((h) => [h.text, h.origin, h.unitId])).toEqual([["like the Starbucks site", "model", "S7"]]);
    expect(r.rejected.map((x) => [x.term.term, x.reason])).toEqual([
      ["modern", "already_flagged"],
      ["sleek", "not_in_unit"],
      ["simple", "unknown_unit"],
      ["Starbucks", "not_in_unit"],
    ]);
    expect(r.vague.map((h) => h.id)).toEqual(["v1", "v2", "v3", "v4"]);
    for (const h of r.vague) expect(BAKERY.slice(h.start, h.end)).toBe(h.text);
  });

  it("flags never merge across units or categories", () => {
    const t = "Make it fast and clean. Simple";
    const hits = scanVague(t, buildUnits({ id: "s", text: t }));
    expect(buildFlags(t, hits).map((f) => f.text)).toEqual(["fast", "clean", "Simple"]);
    const hs: VagueHit[] = hits;
    expect(hs.every((h) => h.origin === "rule")).toBe(true);
  });
});

describe("robustness", () => {
  it("never throws and keeps exact spans on random text", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 200 }), (t) => {
        const r = scanSource(t);
        for (const h of [...r.vague, ...r.cues]) expect(t.slice(h.start, h.end)).toBe(h.text);
      }),
      { numRuns: 500 },
    );
  });

  it("scans the longest allowed request quickly", () => {
    const t = (BAKERY_MESSY + " ").repeat(40).slice(0, 8000);
    scanSource(t); // warm up the lexicons
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) scanSource(t);
    expect((performance.now() - t0) / 10).toBeLessThan(60);
  });
});
