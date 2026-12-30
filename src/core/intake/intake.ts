/**
 * Request intake and preservation (plan F1 and 4.3; strategy Module 1).
 *
 * - One pasted request, up to 8,000 characters, with clear errors.
 * - The original is stored exactly as pasted, frozen, and fingerprinted so any later
 *   step can prove it has not changed.
 * - Later client messages are separate sources (kind "client_reply"), never edits.
 * - Nothing here logs or sends text anywhere.
 */
import { LIMITS } from "../contracts";
import type { Source, SourceKind } from "../model";

export type IntakeErrorCode = "empty" | "too_long" | "no_text" | "binary";
export type IntakeWarningCode = "near_limit" | "control_chars" | "very_short";

export interface IntakeError {
  readonly code: IntakeErrorCode;
  readonly message: string;
}

export interface IntakeWarning {
  readonly code: IntakeWarningCode;
  readonly message: string;
}

export type IntakeResult =
  | { readonly ok: true; readonly source: Source; readonly warnings: readonly IntakeWarning[] }
  | { readonly ok: false; readonly error: IntakeError };

export type ValidationResult =
  | { readonly ok: true; readonly charCount: number; readonly warnings: readonly IntakeWarning[] }
  | { readonly ok: false; readonly charCount: number; readonly error: IntakeError };

/** Control characters other than tab, line feed and carriage return. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu;

/** Count characters the way a person does: by Unicode code point, so an emoji counts once. */
export function countChars(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

const fmt = (n: number): string => n.toLocaleString("en-IN");

/** Validate pasted text without creating a source. Safe to call on every keystroke. */
export function validateRequestText(text: string, kind: SourceKind = "request"): ValidationResult {
  const charCount = countChars(text);
  const what = kind === "request" ? "client request" : "client reply";

  if (text.trim().length === 0) {
    return { ok: false, charCount, error: { code: "empty", message: `Paste the ${what} to review it.` } };
  }
  if (charCount > LIMITS.maxRequestChars) {
    return {
      ok: false,
      charCount,
      error: {
        code: "too_long",
        message: `This text is ${fmt(charCount)} characters. The limit is ${fmt(LIMITS.maxRequestChars)}. Paste one request at a time, or remove signatures and earlier messages.`,
      },
    };
  }
  if (text.includes("\u0000")) {
    return { ok: false, charCount, error: { code: "binary", message: "This looks like a file, not text. Paste the message text itself." } };
  }
  const controls = text.match(CONTROL)?.length ?? 0;
  if (controls / Math.max(charCount, 1) > 0.05) {
    return { ok: false, charCount, error: { code: "binary", message: "This text contains many unusual control characters. Paste the message as plain text." } };
  }
  if (!/[\p{L}\p{N}]/u.test(text)) {
    return { ok: false, charCount, error: { code: "no_text", message: "There are no words to review. Paste the message text." } };
  }

  const warnings: IntakeWarning[] = [];
  if (charCount > LIMITS.maxRequestChars * 0.9) {
    warnings.push({ code: "near_limit", message: `${fmt(LIMITS.maxRequestChars - charCount)} characters left.` });
  }
  if (controls > 0) {
    warnings.push({ code: "control_chars", message: "Some invisible control characters were found. They are kept but ignored." });
  }
  const words = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  if (words < 3) {
    warnings.push({ code: "very_short", message: "This is very short, so most decisions will show as Missing." });
  }
  return { ok: true, charCount, warnings };
}

/**
 * cyrb53: a fast, well-distributed 53-bit string hash. Not cryptographic; used only to
 * fingerprint text so we can detect change and match saved drafts.
 */
export function fingerprint(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, "0");
}

export interface CreateSourceOptions {
  readonly kind?: SourceKind;
  readonly now?: Date;
  readonly id?: string;
}

function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `src-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Validate and store a pasted text as an immutable source record. */
export function createSource(text: string, options: CreateSourceOptions = {}): IntakeResult {
  const kind = options.kind ?? "request";
  const v = validateRequestText(text, kind);
  if (!v.ok) return { ok: false, error: v.error };
  const source: Source = Object.freeze({
    id: options.id ?? newId(),
    kind,
    text,
    createdAt: (options.now ?? new Date()).toISOString(),
    charCount: v.charCount,
    fingerprint: fingerprint(text),
  });
  return { ok: true, source, warnings: v.warnings };
}

/** True if the source text still matches the fingerprint taken at intake. */
export function isUnchanged(source: Source): boolean {
  return fingerprint(source.text) === source.fingerprint;
}
