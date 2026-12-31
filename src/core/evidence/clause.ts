/**
 * The words to quote for a point: its evidence plus the words that make it unclear ("Maybe",
 * "if budget allows"), kept inside the units the evidence sits in.
 * "client wrote “Maybe a blog later”" tells the reader what is unsettled; "“blog”" does not.
 * Used by the questions (Module 8) and the brief hints (Module 9).
 */
import type { Span } from "../model";
import type { ReasonCode, ReviewPoint } from "../verify/verify";

export const UNSETTLED_CODES: ReadonlySet<ReasonCode> = new Set<ReasonCode>(["hedge", "deferral", "condition", "uncertain_exclusion"]);
export const UNCLEAR_CODES: ReadonlySet<ReasonCode> = new Set<ReasonCode>([...UNSETTLED_CODES, "vague"]);

export function clauseSpan(p: Pick<ReviewPoint, "evidence" | "reasons">, units: readonly Span[], codes: ReadonlySet<string>): Span {
  const inUnits = units.filter((u) => p.evidence.spans.some((s) => s.start < u.end && u.start < s.end));
  const inside = (s: Span): boolean => inUnits.some((u) => s.start >= u.start && s.end <= u.end);
  const spans = [...p.evidence.spans, ...p.reasons.filter((r) => codes.has(r.code)).flatMap((r) => r.spans).filter(inside)];
  return { start: Math.min(...spans.map((x) => x.start)), end: Math.max(...spans.map((x) => x.end)) };
}
