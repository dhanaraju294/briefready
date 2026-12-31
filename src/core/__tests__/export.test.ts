/**
 * Module 10: copy formats (plan F9, 4.3 "Two copy formats", Figure 5, Rule 6).
 */
import * as fc from "fast-check";
import { outcomeFromRules } from "../ai/assemble";
import { BRIEF_STATUS, fieldText, rowText } from "../brief/brief";
import { reviseReview, type ReviewEdits, type RevisedReview } from "../brief/revise";
import { cleanText, COPY_LABELS, escapeMarkdown, formatAll, formatBrief, formatChecklist, formatFor, formatQuestions, QUESTIONS_HEADING, TAGS } from "../export/format";
import { QUESTION_OPENING } from "../questions/questions";
import { reviewWithRules } from "../rules/review";
import { analyseSource } from "../verify/verify";
import { COVERAGE_DEV, COVERAGE_SECOND, COVERAGE_UNSEEN } from "./coverage-scenarios";
import { BAKERY, PS_EXAMPLE } from "./fixtures";
import { RULES_DEV, RULES_SECOND, RULES_UNSEEN } from "./rules-scenarios";

const revise = (text: string, edits: ReviewEdits = {}): RevisedReview => {
  const a = analyseSource({ id: "src", text, kind: "request" });
  const o = outcomeFromRules(a, reviewWithRules(a, { reason: "ai_failed" }), "unavailable");
  return reviseReview({ analysis: a, outcome: o }, edits);
};

const CORPUS: readonly string[] = [
  PS_EXAMPLE,
  BAKERY,
  ...[...COVERAGE_DEV, ...COVERAGE_SECOND, ...COVERAGE_UNSEEN].map((s) => s.text),
  ...[...RULES_DEV, ...RULES_SECOND, ...RULES_UNSEEN].map((s) => s.text),
];

/* ------------------------------------------------------------------ the copied questions */

describe("copy questions: the ready-to-send message (Figure 5)", () => {
  const r = revise(BAKERY);

  it("walkthrough B: the opening line, then the six numbered questions, nothing else", () => {
    expect(formatQuestions(r, "text")).toBe(
      [
        "Thanks! Before I send a quote, a few quick questions so we build exactly what you want:",
        "",
        "1. What should the Contact page show: phone, WhatsApp, map, opening hours, a message form?",
        "2. Is 15 January the date the site must be live, or the date for a first look?",
        "3. Who will send the menu items and prices, and how often do they change?",
        "4. What should we check together before you call the site finished?",
        "5. Do you have a budget range in mind, and do you already have a domain name and hosting?",
        "6. What do you like about the Starbucks site: the colours, the photos, the layout? Do you have a logo and brand colours we should use?",
      ].join("\n"),
    );
  });

  it("the grey ranking notes are left out", () => {
    const notes = r.questions.questions.map((q) => q.note).filter((n) => n.length > 0);
    expect(notes.length).toBeGreaterThan(0);
    for (const fmt of ["text", "markdown"] as const) for (const n of notes) expect(formatQuestions(r, fmt)).not.toContain(n);
  });

  it("is the same message the review shows (one composer, no drift)", () => {
    for (const text of CORPUS) {
      const x = revise(text);
      expect(formatQuestions(x, "text")).toBe(x.message);
    }
  });

  it("the opening line is the user's template when edited, and can be removed", () => {
    const edited = revise(BAKERY, { opening: "Hello! Quick questions before I quote:" });
    expect(formatQuestions(edited, "text").split("\n")[0]).toBe("Hello! Quick questions before I quote:");
    const none = revise(BAKERY, { opening: "" });
    expect(formatQuestions(none, "text").split("\n")[0]).toMatch(/^1\. /u);
    expect(QUESTION_OPENING).toBe("Thanks! Before I send a quote, a few quick questions so we build exactly what you want:");
  });

  it("an edited or added question goes to the client without a ✎ tag; Copy all keeps the tag", () => {
    const q0 = r.questions.questions[0];
    const x = revise(BAKERY, { questions: { text: { [q0?.id ?? ""]: "What should the Contact page show?" }, added: [{ id: "uq1", text: "Do you need Telugu text too?" }] } });
    const msg = formatQuestions(x, "text");
    expect(msg).toContain("1. What should the Contact page show?\n");
    expect(msg).not.toContain("✎");
    const all = formatAll(x, "text");
    expect(all).toContain(`1. What should the Contact page show? (${TAGS.edited})`);
    expect(all).toMatch(new RegExp(`\\d\\. Do you need Telugu text too\\? \\(${TAGS.added}\\)`, "u"));
  });

  it("Markdown keeps the numbering and escapes the text", () => {
    const x = revise(BAKERY, { questions: { added: [{ id: "uq1", text: "Is *this* [ok]?" }] } });
    const md = formatQuestions(x, "markdown");
    expect(md).toMatch(/^\d\. Is \\\*this\\\* \\\[ok\\\]\?$/mu);
    expect(md.split("\n").filter((l) => /^\d\. /u.test(l))).toHaveLength(x.questions.questions.length);
  });

  it("no questions, nothing to copy", () => {
    const x = revise("Thank you so much for the lovely cake yesterday!");
    expect(x.notARequest).toBe(true);
    expect(formatQuestions(x, "text")).toBe("");
    expect(formatAll(x, "markdown")).toBe("");
  });
});

/* ------------------------------------------------------------------ brief and checklist */

describe("copy brief and checklist", () => {
  it("plain text is exactly what the screen shows, field by field and row by row", () => {
    for (const text of CORPUS) {
      const x = revise(text);
      if (!x.brief || !x.checklist) continue;
      const lines = formatBrief(x, "text").split("\n");
      expect(lines.slice(0, 3)).toEqual([x.brief.title, `${BRIEF_STATUS} · ${x.brief.subtitle}`, ""]);
      expect(lines.slice(3)).toEqual(x.brief.fields.map((f) => `${f.label}: ${fieldText(f)}`));
      expect(formatChecklist(x, "text").split("\n").slice(1)).toEqual(x.checklist.rows.map((row) => `☐ ${rowText({ ...row, state: row.state === "tbc" ? "tbc" : "confirmed" })}`));
    }
  });

  it("always opens with “Draft, not yet confirmed by client”, in both formats and in Copy all", () => {
    const x = revise(PS_EXAMPLE);
    expect(formatBrief(x, "text").split("\n")[1]).toBe("Draft, not yet confirmed by client · Confirmed details only");
    expect(formatBrief(x, "markdown").split("\n").slice(0, 3)).toEqual(["## Draft brief", "", "*Draft, not yet confirmed by client · Confirmed details only*"]);
    expect(formatAll(x, "text").startsWith("Draft brief\nDraft, not yet confirmed by client")).toBe(true);
  });

  it("walkthrough A: To be confirmed fields keep the client's words", () => {
    const x = revise(PS_EXAMPLE);
    const t = formatBrief(x, "text");
    expect(t).toContain("Style: To be confirmed · client wrote “modern”");
    expect(t).toContain("Deadline: To be confirmed · client wrote “quickly”");
    expect(formatBrief(x, "markdown")).toContain("- **Deadline:** *To be confirmed* · client wrote “quickly”");
  });

  describe("Rule 6: the user's lines keep their ✎ tag in copied text", () => {
    const x = revise(BAKERY, {
      brief: { lines: { "pages:p4": "Menu with prices" }, added: [{ id: "u1", fieldId: "constraints", text: "Budget about ₹20,000" }] },
      checklist: { added: [{ id: "c1", text: "Google Business profile" }] },
    });
    const pages = x.brief?.fields.find((f) => f.id === "pages");

    it("the edit applied (guards the line id used here)", () => {
      expect(pages?.lines.map((l) => [l.text, l.provenance])).toContainEqual(["Menu with prices", "edited"]);
    });

    it("plain text", () => {
      const b = formatBrief(x, "text");
      expect(b).toContain(`Pages: Home, Menu with prices (${TAGS.edited}), Contact`);
      expect(b).toContain(`Budget, hosting: Budget about ₹20,000 (${TAGS.added})`);
      const c = formatChecklist(x, "text");
      expect(c).toContain(`☐ Menu with prices (${TAGS.edited})`);
      expect(c).toContain(`☐ Google Business profile (${TAGS.added})`);
    });

    it("Markdown", () => {
      expect(formatBrief(x, "markdown")).toContain(`- **Pages:** Home, Menu with prices *(${TAGS.edited})*, Contact`);
      expect(formatChecklist(x, "markdown")).toContain(`- [ ] Google Business profile *(${TAGS.added})*`);
    });

    it("client lines never carry a tag", () => {
      expect(formatBrief(x, "text")).toContain("Content from: My nephew will send the photos; Text: To be confirmed\n");
      const untouched = revise(BAKERY);
      expect(formatAll(untouched, "text")).not.toContain("✎");
    });
  });

  it("Markdown structure: headings, bold labels, a task list", () => {
    const md = formatAll(revise(BAKERY), "markdown");
    expect(md).toContain("## Draft brief");
    expect(md).toContain("## Deliverables checklist");
    expect(md).toContain(`## ${QUESTIONS_HEADING}`);
    expect(md).toMatch(/^- \*\*Pages:\*\* Home, Menu, Contact$/mu);
    expect(md).toMatch(/^- \[ \] Home page$/mu);
  });

  it("plain text has no Markdown symbols to show up in WhatsApp", () => {
    for (const text of CORPUS) {
      const t = formatAll(revise(text), "text");
      expect(t).not.toMatch(/\*\*|^#+ |^- \[ \]|\\[*_[\]]/mu);
    }
  });

  it("Copy all: brief, checklist, questions, in that order, blank line between", () => {
    const x = revise(BAKERY);
    const all = formatAll(x, "text");
    expect(all.indexOf("Draft brief")).toBe(0);
    expect(all.indexOf("Deliverables checklist")).toBeGreaterThan(0);
    expect(all.indexOf(QUESTIONS_HEADING)).toBeGreaterThan(all.indexOf("Deliverables checklist"));
    expect(all).toContain(`\n\n${QUESTIONS_HEADING}\n1. `);
    expect(all).not.toContain(QUESTION_OPENING); // the opening is for the client, not the user's records
  });

  it("formatFor dispatches; labels for the copy announcement", () => {
    const x = revise(BAKERY);
    expect(formatFor("questions", x, "text")).toBe(formatQuestions(x, "text"));
    expect(formatFor("brief", x, "markdown")).toBe(formatBrief(x, "markdown"));
    expect(formatFor("checklist", x, "text")).toBe(formatChecklist(x, "text"));
    expect(formatFor("all", x, "markdown")).toBe(formatAll(x, "markdown"));
    expect(Object.keys(COPY_LABELS)).toEqual(["questions", "brief", "checklist", "all"]);
  });
});

/* ------------------------------------------------------------------ safety */

describe("pasted text cannot change the copied output", () => {
  it("removes direction overrides and control characters", () => {
    expect(cleanText("abc\u202Edef\u2066x\u2069\u0007\uFEFF")).toBe("abcdefx");
    expect(cleanText("line\nnext\ttab")).toBe("line\nnext\ttab");
  });

  it("escapes Markdown that could make a link, image, heading or HTML", () => {
    expect(escapeMarkdown("[click](http://x.io) ![i](y) <b>hi</b> # h *a* _b_ `c` |t| ~s~")).toBe(
      "\\[click\\](http://x.io) !\\[i\\](y) \\<b\\>hi\\</b\\> \\# h \\*a\\* \\_b\\_ \\`c\\` \\|t\\| \\~s\\~",
    );
  });

  it("a user line with markup and a direction override copies as inert text", () => {
    const x = revise(BAKERY, { checklist: { added: [{ id: "c1", text: "See [site](https://evil.example) \u202Eexe.txt" }] } });
    expect(formatChecklist(x, "markdown")).toContain("See \\[site\\](https://evil.example) exe.txt");
    expect(formatChecklist(x, "text")).toContain("See [site](https://evil.example) exe.txt");
  });

  it("property: escaped Markdown never contains an unescaped special character", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (s) => {
        const e = escapeMarkdown(s);
        // Remove escaped pairs; nothing special may remain.
        expect(e.replace(/\\[\\`*_{}[\]<>#|~]/gu, "")).not.toMatch(/[\\`*_{}[\]<>#|~]/u);
      }),
    );
  });

  it("property: copying is pure (same review, same text)", () => {
    const x = revise(BAKERY);
    expect(formatAll(x, "markdown")).toBe(formatAll(x, "markdown"));
    expect(formatAll(revise(BAKERY), "text")).toBe(formatAll(x, "text"));
  });
});
