/**
 * Resolve a model citation into exact evidence (plan Rule 1, redesigned).
 *
 * A citation is { units: ["S3"], phrase: "home, menu and contact pages" }.
 *   - `units` is the proof. The ids come from our own numbering, so the cited text is always
 *     the client's real words. Unknown ids are rejected.
 *   - `phrase` is optional precision: the exact words inside the cited units that carry the
 *     point. It is checked with the strict quote locator (normalised exact match, whole words).
 *     When it matches inside the cited units, the highlight and the guard use it; when it
 *     does not, the whole units are used and the reason is recorded. A wrong phrase never
 *     makes evidence up, it only makes the highlight wider.
 *
 * The phrase can also rescue a wrong id: if the phrase occurs exactly once in the source,
 * outside the cited units, the citation is moved there and marked "relocated".
 */
import type { Span } from "../model";
import { locateQuote, type QuoteMatch } from "../text/locate";
import type { NormalizedText } from "../text/normalize";
import { unitsOverlapping, type Unit } from "../text/units";

export interface Citation {
  readonly units: readonly string[];
  readonly phrase?: string;
}

/** How precise the evidence is: the cited phrase, or whole units. */
export type Precision = "phrase" | "unit";

export type CitationNote =
  | "phrase_not_found" // the phrase is not in the source: whole units are used
  | "phrase_outside_units" // the phrase is in the source, but not in the cited units, and not unique
  | "relocated" // the ids were wrong; the phrase occurs once elsewhere and was used instead
  | "unknown_units_dropped"; // some ids were unknown and ignored; the rest were valid

export interface ResolvedCitation {
  readonly ok: true;
  readonly sourceId: string;
  /** The units the evidence sits in, in source order. */
  readonly unitIds: readonly string[];
  /** Exact spans in the source text (one per phrase fragment, or one per unit). */
  readonly spans: readonly Span[];
  /** The exact source text behind the spans, joined by " … " when there are several. */
  readonly quote: string;
  readonly precision: Precision;
  readonly notes: readonly CitationNote[];
}

export type CitationFailure = "no_units" | "unknown_units";

export interface FailedCitation {
  readonly ok: false;
  readonly reason: CitationFailure;
  readonly unknown: readonly string[];
}

export type CitationResult = ResolvedCitation | FailedCitation;

export interface CitationContext {
  readonly sourceId: string;
  readonly text: string;
  readonly normalized: NormalizedText;
  readonly units: readonly Unit[];
  readonly byId: ReadonlyMap<string, Unit>;
}

const inside = (s: Span, u: Span): boolean => s.start >= u.start && s.end <= u.end;

function quoteOf(text: string, spans: readonly Span[]): string {
  return spans.map((s) => text.slice(s.start, s.end)).join(" … ");
}

function byUnits(ctx: CitationContext, units: readonly Unit[], notes: CitationNote[]): ResolvedCitation {
  const spans = units.map((u) => ({ start: u.start, end: u.end }));
  return {
    ok: true,
    sourceId: ctx.sourceId,
    unitIds: units.map((u) => u.id),
    spans,
    quote: quoteOf(ctx.text, spans),
    precision: "unit",
    notes,
  };
}

function byPhrase(ctx: CitationContext, spans: readonly Span[], notes: CitationNote[]): ResolvedCitation {
  const ids = new Set<string>();
  for (const s of spans) for (const u of unitsOverlapping(ctx.units, s)) ids.add(u.id);
  return {
    ok: true,
    sourceId: ctx.sourceId,
    unitIds: ctx.units.filter((u) => ids.has(u.id)).map((u) => u.id),
    spans,
    quote: quoteOf(ctx.text, spans),
    precision: "phrase",
    notes,
  };
}

/** Phrase placements that sit fully inside the cited units. */
function placementsIn(match: QuoteMatch & { status: "matched" }, units: readonly Unit[]): Span[][] {
  const fits = (s: Span): boolean => units.some((u) => inside(s, u));
  if (match.fragments.length === 1) return match.occurrences.filter(fits).map((s) => [s]);
  return match.spans.every(fits) ? [[...match.spans]] : [];
}

export function resolveCitation(ctx: CitationContext, citation: Citation): CitationResult {
  const ids = [...new Set(citation.units.map((id) => id.trim().toUpperCase()))];
  const known = ids.map((id) => ctx.byId.get(id)).filter((u): u is Unit => u !== undefined);
  const unknown = ids.filter((id) => !ctx.byId.has(id));
  known.sort((a, b) => a.index - b.index);

  const phrase = citation.phrase?.trim() ?? "";
  const match = phrase ? locateQuote(ctx.normalized, phrase) : undefined;
  const notes: CitationNote[] = known.length > 0 && unknown.length > 0 ? ["unknown_units_dropped"] : [];

  if (known.length === 0) {
    // Only a unique, exact phrase can stand in for missing ids.
    if (match?.status === "matched" && match.occurrences.length === 1) {
      return byPhrase(ctx, match.spans, ["relocated"]);
    }
    return { ok: false, reason: ids.length === 0 ? "no_units" : "unknown_units", unknown };
  }

  if (!match) return byUnits(ctx, known, notes);
  if (match.status === "not_found") return byUnits(ctx, known, [...notes, "phrase_not_found"]);

  const placements = placementsIn(match, known);
  if (placements.length > 0) return byPhrase(ctx, placements[0] as Span[], notes);
  if (match.fragments.length === 1 && match.occurrences.length === 1) {
    return byPhrase(ctx, match.spans, [...notes, "relocated"]);
  }
  return byUnits(ctx, known, [...notes, "phrase_outside_units"]);
}

/** Build the context once per source; resolve every citation of a review against it. */
export function citationContext(
  source: { readonly id: string; readonly text: string },
  normalized: NormalizedText,
  units: readonly Unit[],
): CitationContext {
  return { sourceId: source.id, text: source.text, normalized, units, byId: new Map(units.map((u) => [u.id, u])) };
}
