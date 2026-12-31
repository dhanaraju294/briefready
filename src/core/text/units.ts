/**
 * Evidence units: the numbered pieces of a source that every review point must cite.
 *
 * Method: the "custom content document" pattern used by grounded-citation APIs. The source
 * is cut into short units once, by code; the model sees them numbered ([S1], [S2] ...) and
 * cites unit ids, not free-text quotes. Code then maps ids back to exact text and offsets.
 *
 * Why this is better than asking the model to copy quotes:
 *   - a citation can never contain words the client did not write (the text comes from us)
 *   - fewer output tokens: "S3" instead of a 60-character quote
 *   - the response schema can list the valid ids, so constrained decoding rejects made-up ones
 *   - the same text always gives the same units, so re-running a review is stable
 *
 * A unit is one sentence (or one list item, or one line). A sentence longer than
 * `maxUnitChars` is packed into several units at clause boundaries, so a citation stays
 * specific enough for the interpretation guard and the highlight.
 */
import type { Span } from "../model.js";
import { splitClauses, trimmed } from "./segment.js";
import { splitSentences, type Sentence } from "./sentences.js";

export interface Unit extends Span {
  /** "S1", "S2" ... for the request; "R1", "R2" ... for a client reply. */
  readonly id: string;
  readonly sourceId: string;
  /** 0-based position in the source. */
  readonly index: number;
  readonly text: string;
  /** The sentence the unit came from (several units can share one long sentence). */
  readonly sentence: number;
  readonly paragraph: number;
}

export const UNIT_LIMITS = {
  /** A sentence longer than this is packed into several units at clause boundaries. */
  maxUnitChars: 240,
} as const;

export type UnitPrefix = "S" | "R";

interface Piece extends Span {
  readonly sentence: Sentence;
}

/** Cut one over-long sentence into pieces of at most `max` characters, at clause boundaries. */
function packSentence(text: string, s: Sentence, max: number): Piece[] {
  if (s.end - s.start <= max) return [{ start: s.start, end: s.end, sentence: s }];
  const clauses = splitClauses(text, s);
  const pieces: Piece[] = [];
  let start = s.start;
  let end = s.start;
  for (const c of clauses) {
    if (c.end - start > max && end > start) {
      pieces.push({ start, end, sentence: s });
      start = c.start;
    }
    end = c.end;
  }
  if (end > start) pieces.push({ start, end: s.end, sentence: s });

  // A single clause can still be too long (a run-on message with no punctuation): cut at spaces.
  const out: Piece[] = [];
  for (const p of pieces) {
    let a = p.start;
    while (p.end - a > max) {
      let cut = text.lastIndexOf(" ", a + max);
      if (cut <= a) cut = a + max;
      out.push({ start: a, end: cut, sentence: s });
      a = cut;
    }
    out.push({ start: a, end: p.end, sentence: s });
  }
  return out;
}

/** Number the units of a source. Same text in, same units out. */
export function buildUnits(
  source: { readonly id: string; readonly text: string },
  prefix: UnitPrefix = "S",
  maxUnitChars: number = UNIT_LIMITS.maxUnitChars,
): Unit[] {
  const units: Unit[] = [];
  for (const s of splitSentences(source.text)) {
    for (const p of packSentence(source.text, s, maxUnitChars)) {
      const seg = trimmed(source.text, p.start, p.end);
      if (!seg) continue;
      units.push({
        id: `${prefix}${units.length + 1}`,
        sourceId: source.id,
        index: units.length,
        start: seg.start,
        end: seg.end,
        text: seg.text,
        sentence: s.index,
        paragraph: s.paragraph,
      });
    }
  }
  return units;
}

/** Something inside the client's text that looks like one of our unit labels. */
const FAKE_LABEL = /\[(?=\s*[SR]\d)/gu;

/**
 * Render units for the model, one per line: "[S1] We need a simple website ...".
 *
 * Inside the text, line breaks become spaces and any "[S9]"-looking label is defused with
 * a full-width bracket, so a client message cannot pose as another unit. NFKC folds the
 * full-width bracket back, so phrases copied from the rendered text still match the source.
 */
export function renderUnits(units: ReadonlyArray<Pick<Unit, "id" | "text">>): string {
  return units.map((u) => `[${u.id}] ${u.text.replace(/\s+/gu, " ").replace(FAKE_LABEL, "［")}`).join("\n");
}

export function unitIndex(units: readonly Unit[]): ReadonlyMap<string, Unit> {
  return new Map(units.map((u) => [u.id, u]));
}

/** Units that overlap a span, in order. */
export function unitsOverlapping(units: readonly Unit[], span: Span): Unit[] {
  return units.filter((u) => u.start < span.end && span.start < u.end);
}
