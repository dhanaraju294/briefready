/**
 * Turn a text plus a set of marked spans into flat, non-overlapping segments for rendering.
 *
 * The source pane renders these segments as plain text nodes, never as HTML, so the
 * client's message can never inject markup. Overlapping marks are allowed: a segment
 * lists every mark that covers it.
 */
import type { Span } from "../model";

export interface Mark extends Span {
  readonly id: string;
}

export interface HighlightSegment extends Span {
  readonly text: string;
  /** Ids of every mark covering this segment, in the order the marks were given. */
  readonly markIds: readonly string[];
}

export interface HighlightResult {
  readonly segments: readonly HighlightSegment[];
  /** Marks that were out of range, empty, or split a surrogate pair. */
  readonly rejected: readonly Mark[];
}

function splitsSurrogate(text: string, i: number): boolean {
  if (i <= 0 || i >= text.length) return false;
  const a = text.charCodeAt(i - 1);
  const b = text.charCodeAt(i);
  return a >= 0xd800 && a <= 0xdbff && b >= 0xdc00 && b <= 0xdfff;
}

export function isValidSpan(text: string, s: Span): boolean {
  return (
    Number.isInteger(s.start) &&
    Number.isInteger(s.end) &&
    s.start >= 0 &&
    s.end <= text.length &&
    s.start < s.end &&
    !splitsSurrogate(text, s.start) &&
    !splitsSurrogate(text, s.end)
  );
}

export function buildHighlightSegments(text: string, marks: readonly Mark[]): HighlightResult {
  const valid: Mark[] = [];
  const rejected: Mark[] = [];
  for (const m of marks) (isValidSpan(text, m) ? valid : rejected).push(m);

  const cuts = new Set<number>([0, text.length]);
  for (const m of valid) {
    cuts.add(m.start);
    cuts.add(m.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];
  for (let k = 0; k < points.length - 1; k++) {
    const start = points[k] as number;
    const end = points[k + 1] as number;
    if (start === end) continue;
    const markIds = valid.filter((m) => m.start <= start && m.end >= end).map((m) => m.id);
    segments.push({ start, end, text: text.slice(start, end), markIds });
  }
  return { segments, rejected };
}
