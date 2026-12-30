import * as fc from "fast-check";
import { splitSentences } from "../text/sentences";
import { CHAT_RULES, GOLDEN_RULES } from "./golden-rules";
import { BAKERY_MESSY } from "./fixtures";

const texts = (t: string) => splitSentences(t).map((s) => s.text);

describe("Golden Rules (pragmatic_segmenter / pySBD benchmark, English)", () => {
  for (const rule of GOLDEN_RULES.filter((r) => !r.pdfOnly)) {
    it(`${rule.id}. ${rule.name}${rule.holyGrail ? " (the hardest rule)" : ""}`, () => {
      expect(texts(rule.text)).toEqual(rule.expected);
    });
  }

  it("40-41. PDF-only rules: a line break is kept as a boundary, by design for chat text", () => {
    const pdf = GOLDEN_RULES.filter((r) => r.pdfOnly);
    expect(pdf.map((r) => r.id)).toEqual([40, 41]);
    expect(texts("This is a sentence\ncut off in the middle because pdf.")).toEqual([
      "This is a sentence",
      "cut off in the middle because pdf.",
    ]);
  });
});

describe("client-request rules (Indian money and dates, chat style, inline lists)", () => {
  CHAT_RULES.forEach((rule, i) => {
    it(`chat ${i + 1}: ${JSON.stringify(rule.text).slice(0, 60)}`, () => {
      expect(texts(rule.text)).toEqual(rule.expected);
    });
  });
});

describe("invariants on random text", () => {
  const pieces = [
    "Hi", "we", "need", "a", "site", "Dr.", "Rs.", "5", "2.5", "U.S.", "e.g.", "etc.", "a.m.", "p.m.", "x@y.in", "www.a.com",
    ".", "?", "!", "...", "…", ". . .", ",", ";", ":", "—", "(", ")", "[", "]", '"', "'", "“", "”", "1.", "2.", "a.", "b.",
    "•", "-", "\n", "\n\n", " ", "  ", "\t", "\u00A0", "Maybe", "No", "I", "J.", "Smith", "🙂", "é", "\r\n",
  ];
  const arbText = fc.array(fc.constantFrom(...pieces), { maxLength: 60 }).map((a) => a.join(" "));

  it("every sentence is an exact, trimmed, non-empty slice of the original", async () => {
    await fc.assert(
      fc.property(arbText, (t) => {
        for (const s of splitSentences(t)) {
          expect(t.slice(s.start, s.end)).toBe(s.text);
          expect(s.text.length).toBeGreaterThan(0);
          expect(s.text).toBe(s.text.trim());
        }
      }),
      { numRuns: 1500 },
    );
  });

  it("sentences are ordered, never overlap, and cover every visible character exactly once", async () => {
    await fc.assert(
      fc.property(arbText, (t) => {
        const ss = splitSentences(t);
        let last = 0;
        ss.forEach((s, i) => {
          expect(s.index).toBe(i);
          expect(s.start).toBeGreaterThanOrEqual(last);
          last = s.end;
        });
        const covered = new Uint8Array(t.length);
        for (const s of ss) for (let k = s.start; k < s.end; k++) covered[k] = (covered[k] ?? 0) + 1;
        for (let k = 0; k < t.length; k++) {
          if (!/\s/u.test(t[k] as string)) expect(covered[k]).toBe(1);
        }
      }),
      { numRuns: 1500 },
    );
  });

  it("never splits a surrogate pair", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 80 }), (t) => {
        for (const s of splitSentences(t)) {
          const a = t.charCodeAt(s.start);
          const b = t.charCodeAt(s.end - 1);
          expect(a >= 0xdc00 && a <= 0xdfff).toBe(false);
          expect(b >= 0xd800 && b <= 0xdbff).toBe(false);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("is fast on the longest allowed request", () => {
    const t = (BAKERY_MESSY + " ").repeat(Math.ceil(8000 / BAKERY_MESSY.length)).slice(0, 8000);
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) splitSentences(t);
    expect((performance.now() - t0) / 20).toBeLessThan(50);
  });
});
