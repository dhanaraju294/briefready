import { splitParagraphs, splitSentences, splitClauses, splitWords, sentenceAt, sentencesOverlapping } from "../text/segment";
import { BAKERY, BAKERY_MESSY } from "./fixtures";

const texts = (t: string) => splitSentences(t).map((s) => s.text);
const clauses = (t: string) => {
  const [s] = splitSentences(t);
  return splitClauses(t, s!).map((c) => c.text);
};

describe("sentences", () => {
  it("splits the bakery request into its six sentences", () => {
    expect(texts(BAKERY)).toEqual([
      "Hi!",
      "We need a simple website for our bakery in Vizag — home, menu and contact pages.",
      "Maybe online ordering later, not now.",
      "No need for a blog.",
      "My nephew will send the photos.",
      "Can you finish by 15 January?",
      "It should look clean and modern, like the Starbucks site.",
    ]);
  });

  it("keeps exact offsets into the original", () => {
    for (const s of splitSentences(BAKERY_MESSY)) expect(BAKERY_MESSY.slice(s.start, s.end)).toBe(s.text);
  });

  it("treats every line as its own statement (chat and bullets)", () => {
    expect(texts("Need:\n- home page\n- menu page\n• contact form")).toEqual(["Need:", "- home page", "- menu page", "• contact form"]);
  });

  it("splits lower-case chat sentences", () => {
    expect(texts("hi. we need a site. thanks")).toEqual(["hi.", "we need a site.", "thanks"]);
  });

  it("does not split Indian money, dates, numbers, URLs or e-mails", () => {
    expect(texts("Budget is Rs. 50,000 only. Deadline 15 Jan. 2027 please.")).toEqual([
      "Budget is Rs. 50,000 only.",
      "Deadline 15 Jan. 2027 please.",
    ]);
    expect(texts("About 2.5 lakh. See bakery.in/menu or mail a.b@shop.co.in now.")).toEqual([
      "About 2.5 lakh.",
      "See bakery.in/menu or mail a.b@shop.co.in now.",
    ]);
    expect(texts("Call me on No. 5 street.")).toEqual(["Call me on No. 5 street."]);
  });

  it("does not split common abbreviations", () => {
    expect(texts("Add pages e.g. gallery, i.e. photos. Then stop.")).toEqual(["Add pages e.g. gallery, i.e. photos.", "Then stop."]);
    expect(texts("Ask Dr. Rao about it.")).toEqual(["Ask Dr. Rao about it."]);
    expect(texts("Menu, gallery etc. We also need SEO.")).toEqual(["Menu, gallery etc.", "We also need SEO."]);
    expect(texts("Menu, gallery etc. and more.")).toEqual(["Menu, gallery etc. and more."]);
  });

  it("handles ellipses, ?! and closing quotes", () => {
    expect(texts("I was thinking... maybe a blog. Done.... Next part")).toEqual(["I was thinking... maybe a blog.", "Done....", "Next part"]);
    // A three-dot ellipsis is not a boundary (Golden Rule 50): when unsure, keep text together.
    expect(texts("Done... Next part")).toEqual(["Done... Next part"]);
    expect(texts('Really?! Yes. He said "go." Then left.')).toEqual(["Really?!", "Yes.", 'He said "go."', "Then left."]);
  });

  it("numbers paragraphs", () => {
    const t = "First para. Still first.\n\nSecond para.\n \nThird.";
    expect(splitParagraphs(t).map((p) => p.text)).toEqual(["First para. Still first.", "Second para.", "Third."]);
    expect(splitSentences(t).map((s) => s.paragraph)).toEqual([0, 0, 1, 2]);
  });

  it("returns nothing for blank text", () => {
    expect(splitSentences("   \n\n  ")).toEqual([]);
  });
});

describe("clauses", () => {
  it("separates the hedge from the negation in the trap sentence", () => {
    expect(clauses("Maybe online ordering later, not now.")).toEqual(["Maybe online ordering later", "not now."]);
  });

  it("splits at commas but not inside numbers", () => {
    expect(clauses("Up to 8,000 characters, please")).toEqual(["Up to 8,000 characters", "please"]);
  });

  it("splits at contrast words and records them", () => {
    const t = "Simple but modern, however not flashy";
    const [s] = splitSentences(t);
    const cs = splitClauses(t, s!);
    expect(cs.map((c) => [c.text, c.boundary, c.marker ?? null])).toEqual([
      ["Simple", "start", null],
      ["but modern", "marker", "but"],
      ["however not flashy", "marker", "however"],
    ]);
  });

  it("does not split a word that merely starts with a marker, or a sentence-initial marker", () => {
    expect(clauses("But the button must be butter yellow")).toEqual(["But the button must be butter yellow"]);
  });

  it("splits at semicolons, colons, dashes and parentheses but not times, URLs or hyphens", () => {
    expect(clauses("Pages: home; menu — contact (and map)")).toEqual(["Pages", "home", "menu", "contact", "and map"]);
    expect(clauses("Open 10:30 at https://x.in on e-commerce")).toEqual(["Open 10:30 at https://x.in on e-commerce"]);
    expect(clauses("Phase one - design")).toEqual(["Phase one", "design"]);
  });

  it("keeps exact offsets", () => {
    for (const s of splitSentences(BAKERY_MESSY)) {
      for (const c of splitClauses(BAKERY_MESSY, s)) expect(BAKERY_MESSY.slice(c.start, c.end)).toBe(c.text);
    }
  });
});

describe("words", () => {
  it("tokenises with offsets and normalised forms", () => {
    const t = "Client\u2019s ＷＥＢ site, ASAP!";
    const ws = splitWords(t);
    expect(ws.map((w) => w.norm)).toEqual(["client's", "web", "site", "asap"]);
    for (const w of ws) expect(t.slice(w.start, w.end)).toBe(w.text);
  });
});

describe("lookups", () => {
  const ss = splitSentences(BAKERY);
  it("finds the sentence holding an offset", () => {
    const at = BAKERY.indexOf("online ordering");
    expect(sentenceAt(ss, at)?.text).toBe("Maybe online ordering later, not now.");
    expect(sentenceAt(ss, BAKERY.indexOf("Hi") + 3)).toBeUndefined(); // the space after "Hi!"
  });

  it("finds every sentence a span overlaps", () => {
    const start = BAKERY.indexOf("blog");
    const end = BAKERY.indexOf("nephew") + 6;
    expect(sentencesOverlapping(ss, { start, end }).map((s) => s.index)).toEqual([3, 4]);
  });
});
