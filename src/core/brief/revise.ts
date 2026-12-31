/**
 * The user's corrections, applied on top of a review (plan Rule 6, F10, workflow step 3 "Correct").
 *
 *   relabel a point, with a short reason   → its label changes, tagged ✎ Edited by you
 *   dismiss a vague flag, with a reason     → no question about it; a point that was Unclear only
 *                                             because of that word becomes Confirmed, tagged ✎
 *   "Not needed" on a detail or pack item   → no Missing item, no field, no question
 *   change the project type                 → the context pack changes; core topics stay
 *   edit, remove or add brief lines,        → tagged ✎ Edited by you / ✎ Added by you; the text
 *   checklist rows and questions              never passes as the client's
 *
 * Edits are plain data (saved by Module 10) and are re-applied to the stored review on every
 * render. An edit that no longer matches anything is reported in `ignored`, never applied blindly.
 * Brief and checklist text edits are not evidence: they never change labels or coverage.
 */
import { z } from "zod";
import { PROJECT_TYPES, type ProjectType } from "../contracts";
import type { ReviewOutcome } from "../ai/assemble";
import { computeCoverage, type CoverageEntry, type CoverageReport } from "../gaps/coverage";
import { applyQuestionEdits, buildQuestions, composeQuestionMessage, QUESTION_OPENING, type ShownQuestions } from "../questions/questions";
import type { VagueFlag } from "../scan/scan";
import type { PointLabel, ReviewPoint, SourceAnalysis, Verification } from "../verify/verify";
import { buildBrief, buildChecklist, type Brief, type BriefField, type BriefLine, type Checklist, type ChecklistRow } from "./brief";

/* ------------------------------------------------------------------ edits (stored data) */

export const REASON_MIN = 3;
export const REASON_MAX = 140;
export const EDIT_TEXT_MAX = 300;

const Text = z.string().max(EDIT_TEXT_MAX);
const Id = z.string().min(1).max(80);

export const ReviewEditsSchema = z.object({
  userType: z.enum(PROJECT_TYPES).exclude(["not_a_request"]).optional(),
  relabels: z.record(Id, z.object({ label: z.enum(["confirmed", "unclear", "out_of_scope"]), reason: z.string().max(REASON_MAX) })).optional(),
  dismissedFlags: z.record(Id, z.object({ reason: z.string().max(REASON_MAX) })).optional(),
  notNeeded: z.record(Id, z.object({ reason: z.string().max(REASON_MAX).optional() })).optional(),
  brief: z
    .object({
      lines: z.record(Id, Text).optional(),
      added: z.array(z.object({ id: Id, fieldId: Id, text: Text })).max(50).optional(),
    })
    .optional(),
  checklist: z
    .object({
      text: z.record(Id, Text).optional(),
      removed: z.array(Id).optional(),
      added: z.array(z.object({ id: Id, text: Text })).max(50).optional(),
    })
    .optional(),
  questions: z
    .object({
      text: z.record(Id, Text).optional(),
      removed: z.array(Id).optional(),
      added: z.array(z.object({ id: Id, text: Text })).max(10).optional(),
    })
    .optional(),
  opening: Text.optional(),
});
export type ReviewEdits = z.infer<typeof ReviewEditsSchema>;

/* ------------------------------------------------------------------ output */

export interface PointEdit {
  readonly from: PointLabel;
  readonly reason: string;
  /** "relabel": the user chose the label; "flag": the user dismissed the only vague word. */
  readonly via: "relabel" | "flag";
}

export type RevisedPoint = ReviewPoint & { readonly edit?: PointEdit };

export type ChangeKind =
  | "type"
  | "relabel"
  | "flag_dismissed"
  | "not_needed"
  | "brief_edited"
  | "brief_removed"
  | "brief_added"
  | "checklist_edited"
  | "checklist_removed"
  | "checklist_added"
  | "question_edited"
  | "question_removed"
  | "question_added"
  | "opening_edited";

/** One user change, for the "your changes" list (F10). */
export interface Change {
  readonly kind: ChangeKind;
  readonly id: string;
  readonly reason?: string;
}

export interface IgnoredEdit {
  readonly kind: ChangeKind;
  readonly id: string;
  readonly why: "not_found" | "no_change" | "reason_required" | "not_allowed";
}

export interface RevisedChecklistRow extends Omit<ChecklistRow, "state"> {
  /** "user": the row's words are the user's (✎). */
  readonly state: "confirmed" | "tbc" | "user";
}

export interface RevisedReview {
  readonly notARequest: boolean;
  readonly projectType: ProjectType | null;
  readonly verification: { readonly points: readonly RevisedPoint[]; readonly couldNotVerify: Verification["couldNotVerify"] };
  readonly coverage: CoverageReport | null;
  /** Vague flags still active. */
  readonly flags: readonly VagueFlag[];
  readonly dismissedFlags: readonly { readonly flag: VagueFlag; readonly reason: string }[];
  readonly notNeeded: readonly { readonly entry: CoverageEntry; readonly reason: string }[];
  readonly questions: ShownQuestions;
  /** The ready-to-send message (ranking notes left out). */
  readonly message: string;
  readonly opening: string;
  readonly brief: Brief | null;
  readonly checklist: { readonly title: string; readonly rows: readonly RevisedChecklistRow[] } | null;
  readonly changes: readonly Change[];
  readonly ignored: readonly IgnoredEdit[];
}

/* ------------------------------------------------------------------ helpers */

const ws = (s: string): string => s.replace(/\s+/gu, " ").trim();
const validReason = (r: string | undefined): r is string => r !== undefined && ws(r).length >= REASON_MIN;
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end;

/** The labels the user may choose for a point. An exclusion cannot become a Confirmed feature: add a line instead. */
export function relabelOptions(p: Pick<ReviewPoint, "topic" | "label">): PointLabel[] {
  const all: PointLabel[] = p.topic === "exclusion" ? ["out_of_scope", "unclear"] : ["confirmed", "unclear", "out_of_scope"];
  return all.filter((l) => l !== p.label);
}

/* ------------------------------------------------------------------ apply */

export interface ReviseInput {
  readonly analysis: SourceAnalysis;
  readonly outcome: ReviewOutcome;
}

export function reviseReview({ analysis: a, outcome }: ReviseInput, raw: ReviewEdits = {}): RevisedReview {
  const edits = ReviewEditsSchema.parse(raw);
  const changes: Change[] = [];
  const ignored: IgnoredEdit[] = [];

  /* 1. flags */
  const byFlag = new Map(outcome.flags.map((f) => [f.id, f]));
  const dismissedFlags: { flag: VagueFlag; reason: string }[] = [];
  for (const [id, { reason }] of Object.entries(edits.dismissedFlags ?? {})) {
    const flag = byFlag.get(id);
    if (!flag) ignored.push({ kind: "flag_dismissed", id, why: "not_found" });
    else if (!validReason(reason)) ignored.push({ kind: "flag_dismissed", id, why: "reason_required" });
    else {
      dismissedFlags.push({ flag, reason: ws(reason) });
      changes.push({ kind: "flag_dismissed", id, reason: ws(reason) });
    }
  }
  const dismissedSpans = dismissedFlags.map((d) => d.flag);
  const flags = outcome.flags.filter((f) => !dismissedFlags.some((d) => d.flag.id === f.id));

  /* 2. points: dismissed vague words, then relabels (an explicit relabel wins) */
  const points: RevisedPoint[] = outcome.verification.points.map((p) => {
    if (p.label !== "unclear" || dismissedSpans.length === 0) return p;
    const gone = p.reasons.filter((r) => r.code === "vague" && r.spans.length > 0 && r.spans.every((s) => dismissedSpans.some((f) => overlaps(s, f))));
    if (gone.length === 0) return p;
    let reasons = p.reasons.filter((r) => !gone.includes(r));
    // A point that is nothing but the dismissed word ("Visual style: simple") loses the
    // reviewer's doubt too; a point that says more ("…like the Starbucks site") keeps it.
    const onlyTheWord = p.evidence.spans.every((s) => dismissedSpans.some((f) => s.start >= f.start && s.end <= f.end));
    if (onlyTheWord) reasons = reasons.filter((r) => r.code !== "ai_unclear");
    if (reasons.length > 0) return { ...p, reasons };
    const reason = dismissedFlags.find((d) => gone.some((r) => r.spans.some((s) => overlaps(s, d.flag))))?.reason ?? "";
    return { ...p, label: "confirmed", reasons: [], edit: { from: "unclear", reason, via: "flag" } };
  });
  const index = new Map(points.map((p, i) => [p.id, i]));
  for (const [id, { label, reason }] of Object.entries(edits.relabels ?? {})) {
    const i = index.get(id);
    const p = i === undefined ? undefined : points[i];
    if (i === undefined || !p) ignored.push({ kind: "relabel", id, why: "not_found" });
    else if (!validReason(reason)) ignored.push({ kind: "relabel", id, why: "reason_required" });
    else if (label === p.label && !p.edit) ignored.push({ kind: "relabel", id, why: "no_change" });
    else if (!relabelOptions({ topic: p.topic, label: p.edit?.from ?? p.label }).concat(p.edit ? [p.label] : []).includes(label)) ignored.push({ kind: "relabel", id, why: "not_allowed" });
    else {
      const from = p.edit?.from ?? p.label;
      points[i] = { ...p, label, reasons: label === "confirmed" ? [] : p.reasons, edit: { from, reason: ws(reason), via: "relabel" } };
      changes.push({ kind: "relabel", id, reason: ws(reason) });
    }
  }
  const verification = { points, couldNotVerify: outcome.verification.couldNotVerify };

  /* 3. coverage, recomputed from the corrected points */
  const userType = edits.userType;
  if (userType && userType !== outcome.coverage?.projectType.type) changes.push({ kind: "type", id: userType });
  const notARequest = outcome.notARequest && userType === undefined;
  const wanted = Object.keys(edits.notNeeded ?? {});
  const coverage = notARequest
    ? null
    : computeCoverage({
        points,
        analysis: a,
        ...(outcome.mode === "ai" && outcome.proposedType !== "not_a_request" ? { modelType: outcome.proposedType } : {}),
        ...(userType ? { userType } : {}),
        dismissed: wanted,
      });
  const notNeeded: { entry: CoverageEntry; reason: string }[] = [];
  for (const id of wanted) {
    const entry = coverage?.entries.find((e) => e.id === id);
    if (!entry) ignored.push({ kind: "not_needed", id, why: "not_found" });
    else if (entry.status !== "not_needed") ignored.push({ kind: "not_needed", id, why: "not_allowed" });
    else {
      const reason = ws(edits.notNeeded?.[id]?.reason ?? "");
      notNeeded.push({ entry, reason });
      changes.push({ kind: "not_needed", id, ...(reason ? { reason } : {}) });
    }
  }

  /* 4. questions */
  const opening = edits.opening !== undefined ? ws(edits.opening) : QUESTION_OPENING;
  if (edits.opening !== undefined && opening !== QUESTION_OPENING) changes.push({ kind: "opening_edited", id: "opening" });
  // A vague word inside a point the user has labelled is settled by that label.
  const settled = points.filter((p) => p.edit).flatMap((p) => p.evidence.spans);
  const askFlags = flags.filter((f) => !settled.some((s) => overlaps(s, f)));
  const set = coverage ? buildQuestions({ analysis: a, verification, coverage, flags: askFlags }) : { questions: [], overflow: [], version: "" };
  const known = new Set([...set.questions, ...set.overflow].map((q) => q.id));
  const qe = edits.questions ?? {};
  for (const id of Object.keys(qe.text ?? {})) if (!known.has(id)) ignored.push({ kind: "question_edited", id, why: "not_found" });
  for (const id of qe.removed ?? []) if (!known.has(id)) ignored.push({ kind: "question_removed", id, why: "not_found" });
  const questions = coverage
    ? applyQuestionEdits(set, {
        ...(qe.text ? { text: Object.fromEntries(Object.entries(qe.text).filter(([id]) => known.has(id))) } : {}),
        ...(qe.removed ? { removed: qe.removed.filter((id) => known.has(id)) } : {}),
        ...(qe.added ? { added: qe.added } : {}),
      })
    : { questions: [], overflow: [] };
  for (const q of questions.questions) {
    if (q.edit === "edited") changes.push({ kind: "question_edited", id: q.id });
    if (q.edit === "added") changes.push({ kind: "question_added", id: q.id });
  }
  for (const id of qe.removed ?? []) if (known.has(id)) changes.push({ kind: "question_removed", id });
  for (const [id, text] of Object.entries(qe.text ?? {})) if (known.has(id) && ws(text) === "") changes.push({ kind: "question_removed", id });

  /* 5. brief and checklist */
  if (!coverage) {
    return { notARequest, projectType: null, verification, coverage, flags, dismissedFlags, notNeeded, questions, message: "", opening, brief: null, checklist: null, changes, ignored };
  }
  const relabelReasons = new Map(points.filter((p) => p.edit && p.label !== "unclear").map((p) => [p.id, p.edit?.reason ?? ""]));
  const built = buildBrief({ analysis: a, verification, coverage, relabelReasons });
  const brief = applyBriefEdits(built, edits.brief ?? {}, changes, ignored);
  const checklist = applyChecklistEdits(buildChecklist(brief, coverage.projectType.type), edits.checklist ?? {}, changes, ignored);

  return {
    notARequest,
    projectType: coverage.projectType.type,
    verification,
    coverage,
    flags,
    dismissedFlags,
    notNeeded,
    questions,
    message: composeQuestionMessage(questions.questions, opening),
    opening,
    brief,
    checklist,
    changes,
    ignored,
  };
}

/* ------------------------------------------------------------------ brief and checklist edits */

function applyBriefEdits(brief: Brief, e: NonNullable<ReviewEdits["brief"]>, changes: Change[], ignored: IgnoredEdit[]): Brief {
  const lineIds = new Set(brief.fields.flatMap((f) => f.lines.map((l) => l.id)));
  for (const id of Object.keys(e.lines ?? {})) if (!lineIds.has(id)) ignored.push({ kind: "brief_edited", id, why: "not_found" });
  const fieldIds = new Set(brief.fields.map((f) => f.id));
  for (const a of e.added ?? []) if (!fieldIds.has(a.fieldId)) ignored.push({ kind: "brief_added", id: a.id, why: "not_found" });

  const fields = brief.fields.map((f): BriefField => {
    const lines: BriefLine[] = [];
    for (const l of f.lines) {
      const t = e.lines?.[l.id];
      if (t === undefined) lines.push(l);
      else if (ws(t) === "") changes.push({ kind: "brief_removed", id: l.id });
      else if (ws(t) === l.text) {
        ignored.push({ kind: "brief_edited", id: l.id, why: "no_change" });
        lines.push(l);
      } else {
        changes.push({ kind: "brief_edited", id: l.id });
        const { note: _note, ...rest } = l;
        lines.push({ ...rest, text: ws(t), provenance: "edited", wording: "user" });
      }
    }
    for (const a of e.added ?? []) {
      if (a.fieldId !== f.id || ws(a.text) === "") continue;
      changes.push({ kind: "brief_added", id: a.id });
      lines.push({ id: a.id, text: ws(a.text), provenance: "added", pointIds: [], spans: [], quote: "", wording: "user" });
    }
    const state = f.state === "excluded" && lines.length === 0 ? "excluded" : lines.length > 0 ? "filled" : "tbc";
    return { ...f, lines, state, missingParts: lines.length > 0 ? f.missingParts : [] };
  });
  return { ...brief, fields };
}

function applyChecklistEdits(list: Checklist, e: NonNullable<ReviewEdits["checklist"]>, changes: Change[], ignored: IgnoredEdit[]): RevisedReview["checklist"] {
  const ids = new Set(list.rows.map((r) => r.id));
  for (const id of [...Object.keys(e.text ?? {}), ...(e.removed ?? [])]) if (!ids.has(id)) ignored.push({ kind: "checklist_edited", id, why: "not_found" });
  const removed = new Set(e.removed ?? []);
  const rows: RevisedChecklistRow[] = [];
  for (const r of list.rows) {
    const t = e.text?.[r.id];
    const userLines = r.lines.some((l) => l.provenance !== "client");
    const base: RevisedChecklistRow = { ...r, state: r.state === "confirmed" && userLines ? "user" : r.state };
    if (removed.has(r.id) || (t !== undefined && ws(t) === "")) {
      changes.push({ kind: "checklist_removed", id: r.id });
      continue;
    }
    if (t === undefined || ws(t) === r.label) rows.push(base);
    else {
      changes.push({ kind: "checklist_edited", id: r.id });
      rows.push({ ...base, label: ws(t), lines: [], hints: [], state: "user", provenance: "edited" });
    }
  }
  for (const a of e.added ?? []) {
    if (ws(a.text) === "") continue;
    changes.push({ kind: "checklist_added", id: a.id });
    rows.push({ id: a.id, label: ws(a.text), state: "user", lines: [], hints: [], provenance: "added", fieldId: "" });
  }
  return { title: list.title, rows };
}

/** Read edits saved in the browser: anything malformed is dropped, never trusted. */
export function parseReviewEdits(raw: unknown): ReviewEdits | null {
  const r = ReviewEditsSchema.safeParse(raw);
  return r.success ? r.data : null;
}
