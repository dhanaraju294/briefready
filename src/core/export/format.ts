/**
 * Copy formats (plan F9, 4.3 "Two copy formats", 6 "User changes keep their tag in copied text").
 *
 *   text      plain text for WhatsApp and chat: no markup that would show as symbols
 *   markdown  for e-mail and docs: headings, bold labels, task-list checklist
 *
 * What is copied:
 *   questions  the ready-to-send message: opening line + numbered questions, ranking notes left out.
 *              No ✎ tags: this is the user's own message to the client (plan Figure 5).
 *   brief      "Draft, not yet confirmed by client" first; To be confirmed fields with the client's
 *              words; every user line keeps "(✎ Edited by you)" or "(✎ Added by you)", and a line the
 *              client's reply confirmed reads "(✓ client reply)".
 *   checklist  one line per row, the same tags.
 *   all        brief, checklist, then the questions, for the user's own records: here an edited or
 *              added question keeps its ✎ tag like every other user line.
 *
 * Client and user text is cleaned of invisible direction-control characters (they can reorder what
 * the reader sees) and, for Markdown, escaped so a "*" or "[" in a message cannot change formatting.
 * Pure functions: the same review always copies the same text.
 */
import { BRIEF_TEMPLATE, fieldText, LIST_SUFFIX, rowText, type BriefField, type BriefLine, type BriefTemplate } from "../brief/brief";
import type { RevisedChecklistRow, RevisedReview } from "../brief/revise";

export type CopyFormat = "text" | "markdown";
export type CopyTarget = "questions" | "brief" | "checklist" | "all";

export const TAGS = { edited: "✎ Edited by you", added: "✎ Added by you", reply: "✓ client reply" } as const;
export const QUESTIONS_HEADING = "Questions for the client";

/** Bidi embeddings, overrides and isolates; C0/C1 controls except tab and newline; BOM. */
const UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/gu;

/** Remove characters that are invisible but change what the reader sees. */
export function cleanText(s: string): string {
  return s.replace(UNSAFE, "");
}

/** CommonMark: backslash-escape the punctuation that can start formatting, links or HTML. */
export function escapeMarkdown(s: string): string {
  return cleanText(s).replace(/[\\`*_{}[\]<>#|~]/gu, "\\$&");
}

const inline = (s: string): string => cleanText(s).replace(/\s+/gu, " ").trim();

/* ------------------------------------------------------------------ brief */

function tagOf(l: Pick<BriefLine, "provenance">): string {
  return l.provenance === "edited" ? TAGS.edited : l.provenance === "added" ? TAGS.added : l.provenance === "reply" ? TAGS.reply : "";
}

/** A field as one line of copied text, with tags on the user's lines. */
function fieldValue(f: BriefField, fmt: CopyFormat, t: BriefTemplate): string {
  const esc = fmt === "markdown" ? escapeMarkdown : inline;
  const em = (s: string): string => (fmt === "markdown" ? `*${s}*` : s);
  if (f.state !== "filled") {
    const base = fieldText(f, t);
    if (f.state === "excluded") return em(base);
    const hint = f.hints.length > 0 ? ` · ${t.clientWrote} ${f.hints.map((h) => esc(h.quote)).join(", ")}` : "";
    return `${em(t.tbc)}${hint}`;
  }
  const items = f.lines.map((l) => {
    const text = f.list ? l.text.replace(LIST_SUFFIX, "") : l.text;
    const note = l.note ? ` (${l.note})` : "";
    const tag = tagOf(l);
    return `${esc(text)}${note}${tag ? ` ${em(`(${tag})`)}` : ""}`;
  });
  const parts = f.missingParts.map((p) => `${esc(p.label)}: ${em(t.tbc)}`);
  return [f.list ? items.join(", ") : items.join("; "), ...parts].join("; ");
}

export function formatBrief(r: RevisedReview, fmt: CopyFormat, t: BriefTemplate = BRIEF_TEMPLATE): string {
  const b = r.brief;
  if (!b) return "";
  if (fmt === "text") {
    return [b.title, `${b.status} · ${b.subtitle}`, "", ...b.fields.map((f) => `${inline(f.label)}: ${fieldValue(f, fmt, t)}`)].join("\n");
  }
  return [`## ${b.title}`, "", `*${b.status} · ${b.subtitle}*`, "", ...b.fields.map((f) => `- **${escapeMarkdown(f.label)}:** ${fieldValue(f, fmt, t)}`)].join("\n");
}

/* ------------------------------------------------------------------ checklist */

function rowValue(row: RevisedChecklistRow, fmt: CopyFormat, t: BriefTemplate): string {
  const esc = fmt === "markdown" ? escapeMarkdown : inline;
  const em = (s: string): string => (fmt === "markdown" ? `*${s}*` : s);
  const tagged = (s: string, p: RevisedChecklistRow["provenance"]): string => {
    const tag = tagOf({ provenance: p });
    return tag ? `${s} ${em(`(${tag})`)}` : s;
  };
  if (row.state === "tbc") return `${esc(row.label)}: ${em(t.tbc)}`;
  if (row.lines.length === 0) return tagged(esc(row.label), row.provenance);
  const text = rowText({ ...row, state: "confirmed" }, t);
  if (text === row.label) return tagged(esc(row.label), row.provenance);
  const values = row.lines.map((l) => tagged(`${esc(l.text)}${l.note ? ` (${l.note})` : ""}`, l.provenance));
  const parts = (row.missingParts ?? []).map((p) => `${esc(p.label)}: ${em(t.tbc)}`);
  return `${esc(row.label)}: ${[...values, ...parts].join("; ")}`;
}

export function formatChecklist(r: RevisedReview, fmt: CopyFormat, t: BriefTemplate = BRIEF_TEMPLATE): string {
  const c = r.checklist;
  if (!c) return "";
  if (fmt === "text") return [c.title, ...c.rows.map((row) => `☐ ${rowValue(row, fmt, t)}`)].join("\n");
  return [`## ${c.title}`, "", ...c.rows.map((row) => `- [ ] ${rowValue(row, fmt, t)}`)].join("\n");
}

/* ------------------------------------------------------------------ questions */

/** The message for the client. Markdown escapes the text; the numbering is the same. */
export function formatQuestions(r: RevisedReview, fmt: CopyFormat, opts: { readonly opening?: boolean; readonly tags?: boolean } = {}): string {
  const qs = r.questions.questions;
  if (qs.length === 0) return "";
  const esc = fmt === "markdown" ? escapeMarkdown : inline;
  const tag = (e: (typeof qs)[number]["edit"]): string => {
    if (!opts.tags || e === "none") return "";
    const t = `(${e === "edited" ? TAGS.edited : TAGS.added})`;
    return ` ${fmt === "markdown" ? `*${t}*` : t}`;
  };
  const list = qs.map((q, i) => `${i + 1}. ${esc(q.text)}${tag(q.edit)}`).join("\n");
  const opening = opts.opening === false ? "" : inline(r.opening);
  return opening ? `${esc(opening)}\n\n${list}` : list;
}

/* ------------------------------------------------------------------ all */

export function formatAll(r: RevisedReview, fmt: CopyFormat, t: BriefTemplate = BRIEF_TEMPLATE): string {
  const qs = formatQuestions(r, fmt, { opening: false, tags: true });
  const questions = qs ? (fmt === "text" ? `${QUESTIONS_HEADING}\n${qs}` : `## ${QUESTIONS_HEADING}\n\n${qs}`) : "";
  return [formatBrief(r, fmt, t), formatChecklist(r, fmt, t), questions].filter(Boolean).join("\n\n");
}

export function formatFor(target: CopyTarget, r: RevisedReview, fmt: CopyFormat): string {
  switch (target) {
    case "questions":
      return formatQuestions(r, fmt);
    case "brief":
      return formatBrief(r, fmt);
    case "checklist":
      return formatChecklist(r, fmt);
    case "all":
      return formatAll(r, fmt);
  }
}

/** Screen-reader and toast text after a copy (plan 6.1: copy confirmations are announced). */
export const COPY_LABELS: Record<CopyTarget, string> = {
  questions: "Questions",
  brief: "Brief",
  checklist: "Checklist",
  all: "Everything",
};
