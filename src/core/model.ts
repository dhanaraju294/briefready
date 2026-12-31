/**
 * Central data model shared by every module.
 *
 * Following the strategy's rule "do not combine all concepts into one status field",
 * label, verification check, origin and human review are separate fields.
 */

/** A half-open range of UTF-16 offsets into a Source's original text: text.slice(start, end). */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Where a piece of text came from. Later client messages are new sources, never edits of the original. */
export type SourceKind = "request" | "client_reply";

/** An immutable record of exactly what the user pasted. */
export interface Source {
  readonly id: string;
  readonly kind: SourceKind;
  /** The text exactly as pasted. Never modified after creation. */
  readonly text: string;
  /** ISO 8601 creation time. */
  readonly createdAt: string;
  /** Length in Unicode code points (what the user sees as characters). */
  readonly charCount: number;
  /** Content fingerprint, used to prove the original is unchanged and to match saved drafts. */
  readonly fingerprint: string;
}

/** The four labels a point can carry in the review (plan 4.2). */
export type Label = "confirmed" | "unclear" | "missing" | "out_of_scope";

/** Topics the model and the rules may assign (plan 5.5). */
export const TOPICS = [
  "deliverable",
  "page",
  "feature",
  "content",
  "date",
  "responsibility",
  "constraint",
  "acceptance",
  "style",
  "exclusion",
  "other",
] as const;
export type Topic = (typeof TOPICS)[number];

/** Result of the deterministic quote check, added by code, never by the model (plan 5.5). */
export type CheckResult = "matched" | "not_found" | "guarded";

/** Who a point comes from (plan 5.5). */
export type Origin = "request" | "client_reply" | "user";

/** Proof for a point: the quote and where it sits in a source. Multiple spans are allowed. */
export interface Evidence {
  readonly sourceId: string;
  readonly quote: string;
  readonly spans: readonly Span[];
  /** The numbered units the spans sit in ("S3"). */
  readonly unitIds: readonly string[];
  /** "phrase": the exact cited words; "unit": whole sentences (the phrase was missing or did not match). */
  readonly precision: "phrase" | "unit";
}

/** How a client reply settles an Unclear point of the request (Module 12). */
export type ResolutionEffect = "confirmed" | "excluded" | "kept" | "clarified" | "replaced";

export interface PointReply {
  readonly effect: ResolutionEffect;
  /** The reply words that settle it. */
  readonly quote: string;
  /** Offsets in the reply. */
  readonly spans: readonly Span[];
  readonly unitIds: readonly string[];
  /** The number of the question it answers, as sent. */
  readonly question: number;
  /** For "clarified": the answer point that now carries the detail. */
  readonly answerPointId?: string;
}

/** Who proposed a point before verification: the AI review or the rule-based reviewer. */
export type ProposedBy = "ai" | "rules";
