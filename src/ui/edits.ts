/**
 * The user's corrections as pure updates on `ReviewEdits` (Module 9 data). Every control on the
 * screen goes through one of these, so each change is testable without a browser and every change
 * can be undone from the "Your changes" list.
 */
import type { ProjectType } from "../core/contracts";
import { EDIT_TEXT_MAX, REASON_MAX, REASON_MIN, type Change, type ReviewEdits } from "../core/brief/revise";
import type { PointLabel } from "../core/verify/verify";

type Rec<T> = Readonly<Record<string, T>>;

const ws = (s: string): string => s.replace(/\s+/gu, " ").trim();
const clip = (s: string): string => s.slice(0, EDIT_TEXT_MAX);

function without<T>(r: Rec<T> | undefined, id: string): Record<string, T> | undefined {
  if (!r) return undefined;
  const { [id]: _gone, ...rest } = r;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

const isEmptyRecord = (x: unknown): boolean => typeof x === "object" && x !== null && !Array.isArray(x) && Object.keys(x).length === 0;
/** Maps whose entries are records, where an empty record is a real entry ("not needed", no reason given). */
const ENTRY_MAPS = new Set(["notNeeded", "relabels", "dismissedFlags"]);

/** Drop empty sub-objects so a fully undone draft is `{}` again. */
function tidy(e: ReviewEdits): ReviewEdits {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e)) {
    if (v === undefined) continue;
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      const keepEmpty = ENTRY_MAPS.has(k);
      const inner = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && !(Array.isArray(x) && x.length === 0) && (keepEmpty || !isEmptyRecord(x))));
      if (Object.keys(inner).length > 0) out[k] = inner;
    } else out[k] = v;
  }
  return out as ReviewEdits;
}

/** Ids for lines the user adds. Short, unique enough for one draft, never derived from content. */
export function newEditId(prefix: "b" | "c" | "q"): string {
  const rnd = globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10);
  return `u${prefix}-${Date.now().toString(36)}-${rnd}`;
}

export function reasonProblem(reason: string): string | null {
  const r = ws(reason);
  if (r.length < REASON_MIN) return `Add a short reason (at least ${REASON_MIN} characters).`;
  if (r.length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  return null;
}

/* ------------------------------------------------------------------ review */

export const relabel = (e: ReviewEdits, pointId: string, label: PointLabel, reason: string): ReviewEdits =>
  tidy({ ...e, relabels: { ...e.relabels, [pointId]: { label, reason: ws(reason) } } });

export const dismissFlag = (e: ReviewEdits, flagId: string, reason: string): ReviewEdits =>
  tidy({ ...e, dismissedFlags: { ...e.dismissedFlags, [flagId]: { reason: ws(reason) } } });

export const markNotNeeded = (e: ReviewEdits, entryId: string, reason = ""): ReviewEdits =>
  tidy({ ...e, notNeeded: { ...e.notNeeded, [entryId]: ws(reason) ? { reason: ws(reason) } : {} } });

export function setUserType(e: ReviewEdits, type: Exclude<ProjectType, "not_a_request"> | null): ReviewEdits {
  const { userType: _old, ...rest } = e;
  return tidy(type ? { ...rest, userType: type } : rest);
}

/* ------------------------------------------------------------------ brief */

export const setBriefLine = (e: ReviewEdits, lineId: string, text: string): ReviewEdits =>
  tidy({ ...e, brief: { ...e.brief, lines: { ...e.brief?.lines, [lineId]: clip(ws(text)) } } });

export const removeBriefLine = (e: ReviewEdits, lineId: string): ReviewEdits => setBriefLine(e, lineId, "");

export function addBriefLine(e: ReviewEdits, fieldId: string, text: string, id: string = newEditId("b")): ReviewEdits {
  if (!ws(text)) return e;
  return tidy({ ...e, brief: { ...e.brief, added: [...(e.brief?.added ?? []), { id, fieldId, text: clip(ws(text)) }] } });
}

/** Edit or remove a line the user added (it has no client words to go back to). */
export function setAddedBriefLine(e: ReviewEdits, id: string, text: string): ReviewEdits {
  const added = (e.brief?.added ?? []).flatMap((a) => (a.id !== id ? [a] : ws(text) ? [{ ...a, text: clip(ws(text)) }] : []));
  return tidy({ ...e, brief: { ...e.brief, added } });
}

/* ------------------------------------------------------------------ checklist */

export const setChecklistRow = (e: ReviewEdits, rowId: string, text: string): ReviewEdits =>
  tidy({ ...e, checklist: { ...e.checklist, text: { ...e.checklist?.text, [rowId]: clip(ws(text)) } } });

export function removeChecklistRow(e: ReviewEdits, rowId: string): ReviewEdits {
  const removed = [...new Set([...(e.checklist?.removed ?? []), rowId])];
  return tidy({ ...e, checklist: { ...e.checklist, text: without(e.checklist?.text, rowId), removed } });
}

export function addChecklistRow(e: ReviewEdits, text: string, id: string = newEditId("c")): ReviewEdits {
  if (!ws(text)) return e;
  return tidy({ ...e, checklist: { ...e.checklist, added: [...(e.checklist?.added ?? []), { id, text: clip(ws(text)) }] } });
}

export function setAddedChecklistRow(e: ReviewEdits, id: string, text: string): ReviewEdits {
  const added = (e.checklist?.added ?? []).flatMap((a) => (a.id !== id ? [a] : ws(text) ? [{ ...a, text: clip(ws(text)) }] : []));
  return tidy({ ...e, checklist: { ...e.checklist, added } });
}

/* ------------------------------------------------------------------ questions */

export const setQuestion = (e: ReviewEdits, id: string, text: string): ReviewEdits =>
  tidy({ ...e, questions: { ...e.questions, text: { ...e.questions?.text, [id]: clip(ws(text)) } } });

export function removeQuestion(e: ReviewEdits, id: string): ReviewEdits {
  const removed = [...new Set([...(e.questions?.removed ?? []), id])];
  return tidy({ ...e, questions: { ...e.questions, text: without(e.questions?.text, id), removed } });
}

export function addQuestion(e: ReviewEdits, text: string, id: string = newEditId("q")): ReviewEdits {
  if (!ws(text)) return e;
  return tidy({ ...e, questions: { ...e.questions, added: [...(e.questions?.added ?? []), { id, text: clip(ws(text)) }] } });
}

export function setAddedQuestion(e: ReviewEdits, id: string, text: string): ReviewEdits {
  const added = (e.questions?.added ?? []).flatMap((a) => (a.id !== id ? [a] : ws(text) ? [{ ...a, text: clip(ws(text)) }] : []));
  return tidy({ ...e, questions: { ...e.questions, added } });
}

export const setOpening = (e: ReviewEdits, text: string): ReviewEdits => tidy({ ...e, opening: clip(text.replace(/\s+/gu, " ")) });

/* ------------------------------------------------------------------ undo */

/** Take one change back. The edit that produced it is removed; nothing else moves. */
export function undoChange(e: ReviewEdits, c: Pick<Change, "kind" | "id">): ReviewEdits {
  const id = c.id;
  switch (c.kind) {
    case "type":
      return setUserType(e, null);
    case "relabel":
      return tidy({ ...e, relabels: without(e.relabels, id) });
    case "flag_dismissed":
      return tidy({ ...e, dismissedFlags: without(e.dismissedFlags, id) });
    case "not_needed":
      return tidy({ ...e, notNeeded: without(e.notNeeded, id) });
    case "brief_edited":
    case "brief_removed":
      return tidy({ ...e, brief: { ...e.brief, lines: without(e.brief?.lines, id) } });
    case "brief_added":
      return tidy({ ...e, brief: { ...e.brief, added: (e.brief?.added ?? []).filter((a) => a.id !== id) } });
    case "checklist_edited":
      return tidy({ ...e, checklist: { ...e.checklist, text: without(e.checklist?.text, id) } });
    case "checklist_removed":
      return tidy({ ...e, checklist: { ...e.checklist, text: without(e.checklist?.text, id), removed: (e.checklist?.removed ?? []).filter((x) => x !== id) } });
    case "checklist_added":
      return tidy({ ...e, checklist: { ...e.checklist, added: (e.checklist?.added ?? []).filter((a) => a.id !== id) } });
    case "question_edited":
      return tidy({ ...e, questions: { ...e.questions, text: without(e.questions?.text, id) } });
    case "question_removed":
      return tidy({ ...e, questions: { ...e.questions, text: without(e.questions?.text, id), removed: (e.questions?.removed ?? []).filter((x) => x !== id) } });
    case "question_added":
      return tidy({ ...e, questions: { ...e.questions, added: (e.questions?.added ?? []).filter((a) => a.id !== id) } });
    case "opening_edited": {
      const { opening: _o, ...rest } = e;
      return tidy(rest);
    }
  }
}
