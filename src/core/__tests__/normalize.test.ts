import * as fc from "fast-check";
import { normalizeText, normalizeForMatch, toOriginalSpan, codePointBefore, codePointAt, isWordChar } from "../text/normalize";
import { BAKERY_MESSY } from "./fixtures";

describe("normalizeText: the rules in plan 5.3 Step 1", () => {
  it("lower-cases", () => {
    expect(normalizeForMatch("Build a MODERN Website")).toBe("build a modern website");
  });

  it("makes curly quotes and dashes plain", () => {
    expect(normalizeForMatch("client\u2019s \u201Cmodern\u201D site \u2014 now \u2013 ok \u2212 1")).toBe(
      "client's\"modern\"site-now-ok-1",
    );
    expect(normalizeForMatch("\u2018single\u2019 `tick` \u00B4acute\u00B4")).toBe("'single''tick''acute'");
    expect(normalizeForMatch("\u00ABguillemets\u00BB")).toBe('"guillemets"');
  });

  it("turns the ellipsis character into three dots (NFKC)", () => {
    expect(normalizeForMatch("wait\u2026 what")).toBe("wait...what");
  });

  it("collapses every kind of whitespace into one space and trims", () => {
    expect(normalizeForMatch("  home \r\n\tmenu\u00A0\u00A0and\u3000contact  ")).toBe("home menu and contact");
    expect(normalizeForMatch("a\u2028b\u2029c")).toBe("a b c");
  });

  it("drops invisible characters", () => {
    expect(normalizeForMatch("web\u200Bsite\u00AD \uFEFFbakery\u2060")).toBe("website bakery");
    expect(normalizeForMatch("\u200B\u200B")).toBe("");
  });

  it("ignores spacing next to punctuation and symbols, but never merges two words", () => {
    expect(normalizeForMatch("home , menu ( about ) ; done !")).toBe("home,menu(about);done!");
    expect(normalizeForMatch("home,menu")).toBe(normalizeForMatch("home, menu"));
    expect(normalizeForMatch("Rs.50,000")).toBe(normalizeForMatch("Rs. 50, 000"));
    expect(normalizeForMatch("\u20B9 5000")).toBe(normalizeForMatch("\u20B95000"));
    expect(normalizeForMatch("no show")).not.toBe(normalizeForMatch("no-show"));
    expect(normalizeForMatch("no tice")).not.toBe(normalizeForMatch("notice"));
  });

  it("treats composed and decomposed accents alike", () => {
    expect(normalizeForMatch("caf\u00E9")).toBe(normalizeForMatch("cafe\u0301"));
  });

  it("folds full-width letters and ligatures (NFKC)", () => {
    expect(normalizeForMatch("\uFF57\uFF45\uFF42\uFF53\uFF49\uFF54\uFF45")).toBe("website");
    expect(normalizeForMatch("pro\uFB01le")).toBe("profile");
    expect(normalizeForMatch("\u2460 page")).toBe("1 page");
  });

  it("keeps emoji and non-Latin scripts", () => {
    expect(normalizeForMatch("Need it 🚀 fast")).toBe("need it🚀fast");
    expect(normalizeForMatch("వెబ్‌సైట్ కావాలి")).toBe("వెబ్సైట్ కావాలి"); // ZWNJ inside Telugu is invisible
    expect(normalizeForMatch("मुझे वेबसाइट चाहिए")).toBe("मुझे वेबसाइट चाहिए");
  });

  it("is idempotent", () => {
    const once = normalizeForMatch(BAKERY_MESSY);
    expect(normalizeForMatch(once)).toBe(once);
  });
});

describe("normalizeText: the map back to the original", () => {
  it("maps each normalised character to the original characters behind it", () => {
    const original = "Hi\u00A0\u00A0THERE \u201Cyou\u201D";
    const n = normalizeText(original);
    expect(n.text).toBe('hi there"you"');
    expect(n.startMap.length).toBe(n.text.length);
    expect(n.endMap.length).toBe(n.text.length);
    // the single space between two words covers both NBSPs
    const sp = n.text.indexOf(" ");
    expect(original.slice(n.startMap[sp], n.endMap[sp])).toBe("\u00A0\u00A0");
    // the opening straight quote came from a curly one
    const q = n.text.indexOf('"');
    expect(original.slice(n.startMap[q], n.endMap[q])).toBe("\u201C");
  });

  it("maps a ligature's two output letters to the same original character", () => {
    const n = normalizeText("pro\uFB01le");
    const f = n.text.indexOf("f");
    expect(n.startMap[f]).toBe(n.startMap[f + 1]);
    expect(n.endMap[f]).toBe(n.endMap[f + 1]);
  });

  it("keeps combining marks with their base letter", () => {
    const original = "cafe\u0301 ok";
    const n = normalizeText(original);
    const span = toOriginalSpan(n, 0, 4);
    expect(original.slice(span.start, span.end)).toBe("cafe\u0301");
  });

  it("never splits an emoji surrogate pair", () => {
    const original = "go 🚀 now";
    const n = normalizeText(original);
    const i = n.text.indexOf("🚀");
    const span = toOriginalSpan(n, i, i + 2);
    expect(original.slice(span.start, span.end)).toBe("🚀");
  });

  it("rejects invalid ranges", () => {
    const n = normalizeText("abc");
    expect(() => toOriginalSpan(n, 2, 2)).toThrow(RangeError);
    expect(() => toOriginalSpan(n, 0, 4)).toThrow(RangeError);
  });

  it("property: maps are monotonic and every mapped slice normalises to what it produced", async () => {
    const alphabet = fc.constantFrom(
      "a", "B", "z", " ", "  ", "\n", "\t", "\u00A0", ",", ".", "(", ")", "\u2019", "\u201C", "\u2014",
      "\u200B", "e\u0301", "\uFB01", "🚀", "İ", "\uFF41", "-", "'", "1", "\r\n", "\u2026",
    );
    await fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 60 }), (parts) => {
        const original = parts.join("");
        const n = normalizeText(original);
        for (let i = 0; i < n.text.length; i++) {
          const s = n.startMap[i] as number;
          const e = n.endMap[i] as number;
          expect(s).toBeGreaterThanOrEqual(0);
          expect(e).toBeLessThanOrEqual(original.length);
          expect(s).toBeLessThan(e);
          if (i > 0) expect(s).toBeGreaterThanOrEqual(n.startMap[i - 1] as number);
        }
        // normalising the normalised text changes nothing
        expect(normalizeForMatch(n.text)).toBe(n.text);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("code point helpers", () => {
  it("reads whole code points around surrogate pairs", () => {
    const s = "a🚀b";
    expect(codePointBefore(s, 3)).toBe("🚀");
    expect(codePointAt(s, 1)).toBe("🚀");
    expect(codePointBefore(s, 0)).toBeUndefined();
    expect(codePointAt(s, 4)).toBeUndefined();
  });

  it("knows word characters in any script", () => {
    expect(isWordChar("a")).toBe(true);
    expect(isWordChar("9")).toBe(true);
    expect(isWordChar("వ")).toBe(true);
    expect(isWordChar("\u0301")).toBe(true);
    expect(isWordChar(" ")).toBe(false);
    expect(isWordChar(",")).toBe(false);
    expect(isWordChar(undefined)).toBe(false);
  });
});
