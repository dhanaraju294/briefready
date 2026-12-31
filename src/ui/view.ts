/**
 * What the screen shows, computed from the revised review. Pure functions, tested in Node:
 * components only lay these out.
 */
import type { ProjectType } from "../core/contracts";
import type { RevisedPoint, RevisedReview } from "../core/brief/revise";
import type { MissingItem } from "../core/gaps/coverage";
import { countChars } from "../core/intake/intake";
import { LIMITS } from "../core/contracts";
import type { Label, Span, Topic } from "../core/model";
import type { VagueFlag } from "../core/scan/scan";
import { buildHighlightSegments, type Mark } from "../core/text/highlight";

/* ------------------------------------------------------------------ labels */

export type LabelKey = Label;

/** Words and symbols, never colour alone (plan 6.1). */
export const LABELS: Record<LabelKey, { readonly symbol: string; readonly word: string }> = {
  confirmed: { symbol: "✓", word: "Confirmed" },
  unclear: { symbol: "?", word: "Unclear" },
  missing: { symbol: "○", word: "Missing" },
  out_of_scope: { symbol: "⊘", word: "Out of scope" },
};
export const LABEL_ORDER: readonly LabelKey[] = ["confirmed", "unclear", "missing", "out_of_scope"];

export const TOPIC_WORDS: Record<Topic, string> = {
  deliverable: "Deliverable",
  page: "Page",
  feature: "Feature",
  content: "Content",
  date: "Date",
  responsibility: "Responsibility",
  constraint: "Constraint",
  acceptance: "Done when",
  style: "Style",
  exclusion: "Not included",
  other: "Other",
};

export type UserProjectType = Exclude<ProjectType, "not_a_request">;
export const TYPE_WORDS: Record<UserProjectType, string> = {
  website: "Website",
  ecommerce: "Online shop",
  mobile_app: "Mobile app",
  other: "Other project",
};
export const TYPE_ORDER: readonly UserProjectType[] = ["website", "ecommerce", "mobile_app", "other"];

/* ------------------------------------------------------------------ counts and list */

export type LabelCounts = Record<LabelKey, number>;

export function labelCounts(r: RevisedReview): LabelCounts {
  const c: LabelCounts = { confirmed: 0, unclear: 0, missing: r.coverage?.missing.length ?? 0, out_of_scope: 0 };
  for (const p of r.verification.points) c[p.label]++;
  return c;
}

export type ReviewItem =
  | { readonly kind: "point"; readonly key: string; readonly label: Exclude<LabelKey, "missing">; readonly point: RevisedPoint; readonly question: number | null }
  | { readonly kind: "missing"; readonly key: string; readonly label: "missing"; readonly item: MissingItem; readonly question: number | null };

/** Question number (1-based) that asks about each point, Missing item and vague word. */
export function questionLinks(r: RevisedReview): { points: Map<string, number>; missing: Map<string, number>; flags: Map<string, number> } {
  const points = new Map<string, number>();
  const missing = new Map<string, number>();
  const flags = new Map<string, number>();
  r.questions.questions.forEach((q, i) => {
    for (const id of q.covers.points) if (!points.has(id)) points.set(id, i + 1);
    for (const id of q.covers.missing) if (!missing.has(id)) missing.set(id, i + 1);
    for (const id of q.covers.flags) if (!flags.has(id)) flags.set(id, i + 1);
  });
  return { points, missing, flags };
}

const firstStart = (p: RevisedPoint): number => p.evidence.spans[0]?.start ?? Number.MAX_SAFE_INTEGER;

/** Confirmed, Unclear, Missing, Out of scope; points in the order the client wrote them, Missing by rank. */
export function reviewItems(r: RevisedReview, filter: LabelKey | "all" = "all"): ReviewItem[] {
  const links = questionLinks(r);
  const items: ReviewItem[] = [];
  for (const label of LABEL_ORDER) {
    if (filter !== "all" && filter !== label) continue;
    if (label === "missing") {
      for (const m of r.coverage?.missing ?? []) items.push({ kind: "missing", key: `m:${m.id}`, label, item: m, question: links.missing.get(m.id) ?? null });
      continue;
    }
    const pts = r.verification.points.filter((p) => p.label === label).sort((a, b) => firstStart(a) - firstStart(b));
    for (const p of pts) items.push({ kind: "point", key: `p:${p.id}`, label, point: p, question: links.points.get(p.id) ?? null });
  }
  return items;
}

/** The one-line reason under a point (plan I1: "each downgrade shows a one-line reason"). */
export function pointReason(p: RevisedPoint): string | null {
  if (p.label === "confirmed") return null;
  const code = p.reasons.find((r) => r.code !== "ai_unclear") ?? p.reasons[0];
  return code?.text ?? p.reviewerReason ?? null;
}

/** "Matched" means the quote was found at exact positions in the request. */
export function matchText(p: RevisedPoint): string {
  return p.evidence.precision === "unit" ? "Matched · whole sentence" : "Matched";
}

/* ------------------------------------------------------------------ source highlight */

export type MarkKind = "confirmed" | "unclear" | "out_of_scope" | "trigger" | "vague";

export interface SourcePiece extends Span {
  readonly text: string;
  /** Strongest kind covering the piece, or null for plain text. */
  readonly kind: MarkKind | null;
  /** Part of the selected point (its quote or the words that changed its label). */
  readonly selected: boolean;
  /** Points whose quote covers this piece (clicking selects the first). */
  readonly pointIds: readonly string[];
}

const PRIORITY: readonly MarkKind[] = ["trigger", "out_of_scope", "unclear", "vague", "confirmed"];
const TRIGGER_CODES = new Set(["hedge", "deferral", "condition", "excluded", "uncertain_exclusion", "contradiction"]);

/**
 * Marks for the source pane, as in the plan's review screen: each point's quote in its label's
 * tint, the words that changed a label (“Maybe”, “not now”), and vague words.
 */
export function sourcePieces(text: string, r: RevisedReview, selectedPointId: string | null): SourcePiece[] {
  const marks: (Mark & { kind: MarkKind; pointId?: string; sel: boolean })[] = [];
  for (const p of r.verification.points) {
    const sel = p.id === selectedPointId;
    p.evidence.spans.forEach((s, i) => marks.push({ id: `p:${p.id}:${i}`, start: s.start, end: s.end, kind: p.label, pointId: p.id, sel }));
    if (p.label === "confirmed") continue;
    p.reasons.forEach((reason, j) => {
      if (!TRIGGER_CODES.has(reason.code) && !(sel && reason.code === "vague")) return;
      reason.spans.forEach((s, i) => marks.push({ id: `t:${p.id}:${j}:${i}`, start: s.start, end: s.end, kind: reason.code === "vague" ? "vague" : "trigger", sel }));
    });
  }
  for (const f of r.flags) marks.push({ id: `f:${f.id}`, start: f.start, end: f.end, kind: "vague", sel: false });
  const byId = new Map(marks.map((m) => [m.id, m]));
  return buildHighlightSegments(text, marks).segments.map((seg) => {
    const ms = seg.markIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => m !== undefined);
    const kind = PRIORITY.find((k) => ms.some((m) => m.kind === k)) ?? null;
    return {
      start: seg.start,
      end: seg.end,
      text: seg.text,
      kind,
      selected: ms.some((m) => m.sel),
      pointIds: [...new Set(ms.flatMap((m) => (m.pointId ? [m.pointId] : [])))],
    };
  });
}

/** Text equivalent of the highlight, announced to screen readers (plan 6.1). */
export function highlightAnnouncement(p: RevisedPoint): string {
  return `Highlighted in the request: “${p.evidence.quote}”. ${matchText(p)}.`;
}

/* ------------------------------------------------------------------ vague words */

export interface FlagView {
  readonly flag: VagueFlag;
  readonly question: number | null;
}

export function flagViews(r: RevisedReview): FlagView[] {
  const links = questionLinks(r);
  return [...r.flags].sort((a, b) => a.start - b.start).map((flag) => ({ flag, question: links.flags.get(flag.id) ?? null }));
}

/* ------------------------------------------------------------------ intake */

const nf = new Intl.NumberFormat("en-IN");

export function counterText(text: string): { readonly text: string; readonly over: boolean; readonly near: boolean } {
  const n = countChars(text);
  return { text: `${nf.format(n)} / ${nf.format(LIMITS.maxRequestChars)}`, over: n > LIMITS.maxRequestChars, near: n > LIMITS.maxRequestChars * 0.9 };
}

/* ------------------------------------------------------------------ changes */

const CHANGE_WORDS: Record<string, string> = {
  type: "Project type changed",
  relabel: "Label changed",
  flag_dismissed: "Vague word dismissed",
  not_needed: "Marked not needed",
  brief_edited: "Brief line edited",
  brief_removed: "Brief line removed",
  brief_added: "Brief line added",
  checklist_edited: "Checklist row edited",
  checklist_removed: "Checklist row removed",
  checklist_added: "Checklist row added",
  question_edited: "Question edited",
  question_removed: "Question removed",
  question_added: "Question added",
  opening_edited: "Opening line edited",
};

export function changeText(kind: string): string {
  return CHANGE_WORDS[kind] ?? "Change";
}

/** A short title for the header: the deliverable in the client's words, else the project type. */
export function requestTitle(r: RevisedReview): string {
  const d = r.verification.points.find((p) => p.topic === "deliverable" && p.label === "confirmed");
  if (d) return d.value.length > 60 ? `${d.value.slice(0, 57)}…` : d.value;
  return r.projectType && r.projectType !== "not_a_request" ? `${TYPE_WORDS[r.projectType]} request` : "Client request";
}
