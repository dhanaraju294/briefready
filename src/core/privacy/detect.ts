/**
 * Sensitive-data recognisers (plan: "Emails, phone numbers, token URLs and password-like strings
 * become [PHONE-1]-style placeholders before the call").
 *
 * Method, as in Microsoft Presidio and Yelp detect-secrets: one small recogniser per kind,
 * each a pattern plus a validator (checksum, number plan or entropy) plus context words where
 * the pattern alone is ambiguous. Overlaps go to the higher-priority recogniser, then to the
 * longer match.
 *
 *   SECRET   private-key blocks, known key formats (AWS, GitHub, Slack, Google, Stripe, Razorpay,
 *            OpenAI/OpenRouter, SendGrid, Telegram, npm, JWT), values after a password/token/OTP
 *            keyword, and long high-entropy strings
 *   LINK     URLs with credentials, token-like query parameters, capability ids (Drive, Docs,
 *            Dropbox share links) or personal data inside (wa.me/91…, mailto:)
 *   EMAIL    WHATWG "valid e-mail address" shape, with a dotted domain
 *   PHONE    +CC numbers (E.164, 8–15 digits); Indian mobiles (10 digits starting 6–9, with +91, 91
 *            or 0); Indian landlines (0 + STD code, written with a separator); 1800 toll-free
 *   CARD     13–19 digits, a known IIN prefix, Luhn checksum
 *   AADHAAR  12 digits, first digit 2–9, Verhoeff checksum (as UIDAI issues them)
 *   PAN      AAAPA9999A with the holder-type letter in place 4; GSTIN (state code + PAN + Z)
 *   UPI      handle@psp with no dot in the PSP part
 *   ACCOUNT  9–18 digits right after an account-number keyword
 *
 * What is deliberately not masked: names, places, plain website links ("like www.starbucks.com"),
 * prices, dates and postal PIN codes. The review needs them, and they are not secrets.
 */
import type { Span } from "../model";

export const SENSITIVE_KINDS = ["SECRET", "LINK", "EMAIL", "PHONE", "CARD", "AADHAAR", "PAN", "GSTIN", "UPI", "ACCOUNT"] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

export interface Finding extends Span {
  readonly kind: SensitiveKind;
  readonly text: string;
  /** Same canonical value, same placeholder ("98480 22338" and "+91-9848022338"). */
  readonly canonical: string;
}

/* ------------------------------------------------------------------ checksums */

/** Luhn (ISO/IEC 7812-1) mod-10 check over a digit string. */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** Verhoeff dihedral-group check (the Aadhaar check digit). */
export function verhoeffValid(digits: string): boolean {
  let c = 0;
  const rev = [...digits].reverse();
  for (let i = 0; i < rev.length; i++) {
    const d = Number(rev[i]);
    if (!Number.isInteger(d)) return false;
    c = (VERHOEFF_D[c] as number[])[(VERHOEFF_P[i % 8] as number[])[d] as number] as number;
  }
  return digits.length > 0 && c === 0;
}

/** Shannon entropy in bits per character. */
export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/* ------------------------------------------------------------------ helpers */

const digitsOf = (s: string): string => s.replace(/\D/gu, "");

/** Trailing sentence punctuation is not part of a link, an e-mail or a value. */
function trimEnd(text: string, start: number, end: number, chars = /[.,;:!?'")\]}>]/u): number {
  let e = end;
  while (e > start && chars.test(text.charAt(e - 1))) {
    // keep a closing bracket that has its opening partner inside the match
    const ch = text.charAt(e - 1);
    const open = ch === ")" ? "(" : ch === "]" ? "[" : ch === "}" ? "{" : "";
    if (open) {
      const inner = text.slice(start, e - 1);
      if (inner.split(open).length - 1 > inner.split(ch).length - 1) break;
    }
    e--;
  }
  return e;
}

function* matches(re: RegExp, text: string): Generator<RegExpExecArray> {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (let m = g.exec(text); m; m = g.exec(text)) {
    yield m;
    if (m[0].length === 0) g.lastIndex++;
  }
}

/* ------------------------------------------------------------------ secrets */

/** Known credential formats (gitleaks / detect-secrets plugins), anchored on their fixed prefixes. */
const KEY_FORMATS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/u,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/u, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/u,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/u, // GitLab
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/u, // Slack
  /\bAIza[0-9A-Za-z_-]{35}\b/u, // Google API key
  /\b(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{16,}\b/u, // Stripe
  /\brzp_(?:live|test)_[0-9A-Za-z]{10,}\b/u, // Razorpay key id
  /\bsk-(?:or-v1-|proj-|ant-)?[A-Za-z0-9_-]{20,}\b/u, // OpenAI / OpenRouter / Anthropic style
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/u, // SendGrid
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/u, // Telegram bot token
  /\bnpm_[A-Za-z0-9]{36}\b/u,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u, // JWT
];

/**
 * A value after a credential keyword: "password: Bakery@2024", "pwd = x7#k", "OTP is 482913",
 * "username/password: ravi/abc123". The keyword stays visible; only the value is masked.
 * "is" as a separator needs a value that looks like a secret (digit, symbol or mixed case), so
 * "the password is required" is left alone. "PIN code" (postal) is not a credential.
 */
const KEYWORD =
  /\b(?:passwords?|passwd|pwd|pass ?code|passcode|pass|m?pin|upi pin|atm pin|otp|api[ _-]?key|secret(?:[ _-]?key)?|access[ _-]?(?:key|token)|auth[ _-]?token|token|credentials?|login code|security code|cvv)\b(?:\s*\/\s*\w+)?/giu;
/** Groups: 1 a strong separator (":", "="), 2 a spaced dash, 3 a verb ("is"). */
const SEPARATOR = /^\s*(?:(:|=|->|=>)|\s+([-–—])\s+|\s+(is|was|will be)\s+)\s*["'“‘`]?/iu;

function keywordSecrets(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(KEYWORD, text)) {
    const kw = m[0].toLowerCase();
    const after = text.slice(m.index + m[0].length);
    if (/^\s*code\b/iu.test(after) && /\bpin$/u.test(kw)) continue; // "PIN code 530001" is postal
    const sep = SEPARATOR.exec(after);
    if (!sep) continue;
    const start = m.index + m[0].length + sep[0].length;
    const val = /^[^\s"'”’`]{3,128}/u.exec(text.slice(start));
    if (!val) continue;
    let end = start + val[0].length;
    end = trimEnd(text, start, end, /[.,;:)\]]/u);
    const value = text.slice(start, end);
    if (value.length < 3) continue;
    const looksSecret = /\d/u.test(value) || /[^\p{L}\p{N}]/u.test(value) || (/\p{Lu}/u.test(value.slice(1)) && /\p{Ll}/u.test(value));
    const wordy = /^\p{Ll}+$/u.test(value);
    if ((sep[2] || sep[3]) && !looksSecret) continue; // "the password is required", "OTP - optional"
    if (wordy && ["reset", "recovery", "protected", "field", "page", "login", "feature", "option", "manager"].includes(value)) continue;
    out.push({ kind: "SECRET", start, end, text: value, canonical: value });
  }
  return out;
}

/**
 * A "user / password" pair a few words after a login keyword: "Our login for the old site is
 * admin / Tex@2024!", "credentials: ravi / Bakery#1". Only the second half is masked, and only
 * when it looks like a secret (digit, symbol or mixed case), so "login / signup pages" is left alone.
 */
const PAIR =
  /\b(?:log[ -]?ins?|sign[ -]?ins?|credentials?|user ?names?|user ?ids?|admin (?:login|panel|account))\b[^.\n]{0,60}?(?<![\w/])([^\s/]{2,64})\s*\/\s*([^\s"'”’`/]{4,128})/giu;

function pairSecrets(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(PAIR, text)) {
    const value0 = m[2] ?? "";
    const start = m.index + m[0].length - value0.length;
    const end = trimEnd(text, start, start + value0.length, /[.,;:)\]]/u);
    const value = text.slice(start, end);
    if (value.length < 4) continue;
    const looksSecret = /\d/u.test(value) || /[^\p{L}\p{N}]/u.test(value) || (/\p{Lu}/u.test(value.slice(1)) && /\p{Ll}/u.test(value));
    if (!looksSecret) continue;
    out.push({ kind: "SECRET", start, end, text: value, canonical: value });
  }
  return out;
}

const ENTROPY_TOKEN = /(?<![\w/@.-])[A-Za-z0-9+/_=-]{24,}(?![\w/@.-])/gu;

function entropySecrets(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(ENTROPY_TOKEN, text)) {
    const t = m[0];
    const hex = /^[0-9a-f]+$/iu.test(t);
    const mixed = /[A-Za-z]/u.test(t) && /\d/u.test(t);
    if (!mixed) continue;
    if (hex ? t.length >= 32 && entropy(t) >= 3.0 : entropy(t) >= 3.8) {
      out.push({ kind: "SECRET", start: m.index, end: m.index + t.length, text: t, canonical: t });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ links and e-mail */

const URL_RE = /\b(?:(?:https?|ftp):\/\/|www\.)[^\s<>"'`]+|\bmailto:[^\s<>"'`]+|\b(?:wa\.me|t\.me)\/[^\s<>"'`]+/giu;
const TOKEN_PARAM = /[?&#;](?:[\w.-]*(?:token|key|secret|sig|signature|auth|code|pass|pwd|session|sid|otp|access|credential|jwt|hash|reset|invite|ticket|nonce))=/iu;
const CAPABILITY_HOSTS = /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:drive\.google\.com|docs\.google\.com|dropbox\.com|dl\.dropboxusercontent\.com|wetransfer\.com|we\.tl|1drv\.ms|onedrive\.live\.com|sharepoint\.com|box\.com|icloud\.com|mega\.nz|figma\.com|meet\.google\.com|zoom\.us|wa\.me|t\.me|chat\.whatsapp\.com|calendly\.com\/d)\b/iu;

interface UrlHit extends Span {
  readonly text: string;
  readonly sensitive: boolean;
}

function urls(text: string): UrlHit[] {
  const out: UrlHit[] = [];
  for (const m of matches(URL_RE, text)) {
    const start = m.index;
    const end = trimEnd(text, start, start + m[0].length);
    const u = text.slice(start, end);
    const userinfo = /^[a-z]+:\/\/[^/\s@]+:[^/\s@]+@/iu.test(u);
    const longId = u
      .split(/[/?#&=]/u)
      .some((seg) => seg.length >= 16 && /[A-Za-z]/u.test(seg) && /\d/u.test(seg) && entropy(seg) >= 3.5);
    const sensitive = userinfo || TOKEN_PARAM.test(u) || CAPABILITY_HOSTS.test(u) || /^mailto:/iu.test(u) || longId;
    out.push({ start, end, text: u, sensitive });
  }
  return out;
}

const EMAIL_RE = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,63}\b/gu;

function emails(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(EMAIL_RE, text)) {
    let start = m.index;
    while (start < m.index + m[0].length && /[.!#$%&'*+/=?^_`{|}~-]/u.test(text.charAt(start))) start++;
    const end = m.index + m[0].length;
    const t = text.slice(start, end);
    if (!/^[^@]+@/u.test(t)) continue;
    out.push({ kind: "EMAIL", start, end, text: t, canonical: t.toLowerCase() });
  }
  return out;
}

const UPI_RE = /(?<![\w.@-])[A-Za-z0-9][A-Za-z0-9._-]{1,255}@[A-Za-z][A-Za-z0-9]{1,63}\b(?![.@][A-Za-z0-9])/gu;

function upis(text: string): Finding[] {
  return [...matches(UPI_RE, text)].map((m) => ({ kind: "UPI" as const, start: m.index, end: m.index + m[0].length, text: m[0], canonical: m[0].toLowerCase() }));
}

/* ------------------------------------------------------------------ numbers */

/** A run of digits with single separators, optionally starting with "+". */
const NUMBER_RUN = /(?<![\w+₹$€£@#]|\d[.,/-])\+?\(?\d(?:[\d]|[ .-](?=\(?\d)|\)\s?|\((?=\d))*\d(?![\w]|[.,/]\d)/gu;
const MONEY_BEFORE = /(?:₹|\brs\.?|\binr|\$|€|£|\busd|\beur)[ \t]*$/iu;
/** "5000 rs" is money; in "9848022338 Rs 5000" the "Rs" belongs to the amount after it. */
const MONEY_AFTER = /^[ \t]*(?:\/-|(?:rupees|rs|inr)\b(?![ \t.]*\d)|k\b|lakhs?\b|lacs?\b|crores?\b|cr\b|thousand\b|million\b|%)/iu;
const PHONE_CONTEXT = /\b(?:call|phone|mobile|mob|cell|contact|whatsapp|wa|tel|telephone|ph|number|no\.?|reach|ring|sms|text)\b[^.\n]{0,20}$/iu;
const AADHAAR_CONTEXT = /\b(?:aadhaa?r|uid|uidai)\b[^.\n]{0,25}$/iu;
const ACCOUNT_CONTEXT = /\b(?:a\/c|acc(?:ount)?|acct)\.?\s*(?:no\.?|number|num|#)?\s*[:\-#]?\s*$/iu;
const CARD_CONTEXT = /\b(?:card|visa|mastercard|rupay|amex|debit|credit)\b[^.\n]{0,25}$/iu;

function cardPrefix(d: string): boolean {
  return /^(?:4|5[1-5]|2(?:2[2-9]|[3-6]\d|7[01]|720)|3[47]|3[0689]|6(?:011|5|0|4[4-9])|8[12]|508)/u.test(d);
}

function classifyNumber(text: string, start: number, end: number): Finding | null {
  const raw = text.slice(start, end);
  const d = digitsOf(raw);
  const before = text.slice(Math.max(0, start - 30), start);
  const after = text.slice(end, end + 12);
  const grouped = /[ .()-]/u.test(raw);
  const plus = raw.startsWith("+");
  const f = (kind: SensitiveKind, canonical: string): Finding => ({ kind, start, end, text: raw, canonical });

  if (MONEY_BEFORE.test(before) || MONEY_AFTER.test(after)) return null;
  // Dates written with dots or hyphens ("15-01-2027", "15.01.2027") are not numbers to mask.
  if (/^\d{1,2}[.-]\d{1,2}[.-]\d{2,4}$/u.test(raw)) return null;

  if (ACCOUNT_CONTEXT.test(before) && d.length >= 9 && d.length <= 18 && !plus) return f("ACCOUNT", d);
  if (d.length >= 13 && d.length <= 19 && !plus && luhnValid(d) && (cardPrefix(d) || CARD_CONTEXT.test(before))) return f("CARD", d);
  if (d.length === 12 && !plus && /^[2-9]/u.test(d) && verhoeffValid(d)) {
    const fourGroups = /^\d{4}[ -]\d{4}[ -]\d{4}$/u.test(raw);
    const phoneShaped = /^91[6-9]/u.test(d);
    if (fourGroups || AADHAAR_CONTEXT.test(before) || (!phoneShaped && !grouped)) return f("AADHAAR", d);
  }
  // Next to the word "Aadhaar", a 12-digit number is masked even with a typo in it: privacy first.
  if (d.length === 12 && !plus && /^[2-9]/u.test(d) && AADHAAR_CONTEXT.test(before)) return f("AADHAAR", d);

  if (plus) {
    if (d.length < 8 || d.length > 15) return null;
    if (d.startsWith("91") && d.length !== 12) return null;
    return f("PHONE", `+${d}`);
  }
  const mobile = (n: string) => /^[6-9]\d{9}$/u.test(n);
  if (d.length === 10 && mobile(d)) return f("PHONE", `+91${d}`);
  if (d.length === 11 && d.startsWith("0") && mobile(d.slice(1))) return f("PHONE", `+91${d.slice(1)}`);
  if (d.length === 12 && d.startsWith("91") && mobile(d.slice(2))) return f("PHONE", `+${d}`);
  if (/^1800\d{6,7}$/u.test(d) && (grouped || PHONE_CONTEXT.test(before))) return f("PHONE", d);
  // Landline: 0 + STD code (2–4 digits) + subscriber number = 11 digits, written with a separator
  // after the code ("0891-2345678", "(040) 2345 6789") or next to a phone word.
  if (d.length === 11 && /^0[1-8]/u.test(d) && (/^\(?0\d{2,4}\)?[ -]/u.test(raw) || PHONE_CONTEXT.test(before))) return f("PHONE", `+91${d.slice(1)}`);
  if (d.length >= 8 && d.length <= 12 && PHONE_CONTEXT.test(before) && grouped) return f("PHONE", d);
  return null;
}

function numbers(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(NUMBER_RUN, text)) {
    let start = m.index;
    let end = m.index + m[0].length;
    // A bracket that opens before the run belongs to it only when it closes inside: "(040) 2345 6789".
    if (text.charAt(start) === "(" && !m[0].includes(")")) start++;
    while (end > start && /[)\s]/u.test(text.charAt(end - 1)) && !/\(/u.test(text.slice(start, end - 1))) end--;
    const hit = classifyNumber(text, start, end);
    if (hit) {
      out.push(hit);
      continue;
    }
    // Neighbouring numbers can run together ("9848022338 12000 visitors"): try the digit groups,
    // longest valid sub-run first, left to right.
    const groups = [...text.slice(start, end).matchAll(/\+?\(?\d+\)?/gu)].map((g) => ({ start: start + g.index, end: start + g.index + g[0].length }));
    for (let i = 0; i < groups.length; ) {
      let taken = 0;
      for (let j = groups.length; j > i && !taken; j--) {
        if (i === 0 && j === groups.length) continue;
        const sub = classifyNumber(text, (groups[i] as Span).start, (groups[j - 1] as Span).end);
        if (sub) {
          out.push(sub);
          taken = j - i;
        }
      }
      i += taken || 1;
    }
  }
  return out;
}

const PAN_RE = /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/gu;
const GSTIN_RE = /\b(?:0[1-9]|[1-3]\d)[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/gu;

function ids(text: string): Finding[] {
  const out: Finding[] = [];
  for (const m of matches(GSTIN_RE, text)) out.push({ kind: "GSTIN", start: m.index, end: m.index + 15, text: m[0], canonical: m[0] });
  for (const m of matches(PAN_RE, text)) out.push({ kind: "PAN", start: m.index, end: m.index + 10, text: m[0], canonical: m[0] });
  // Lower-case PAN only next to the word "PAN".
  for (const m of matches(/\bpan\b(?:\s*(?:no\.?|number|card))?\s*[:\-]?\s*([a-z]{3}[abcfghljpt][a-z]\d{4}[a-z])\b/giu, text)) {
    const v = m[1] as string;
    const s = m.index + m[0].length - v.length;
    out.push({ kind: "PAN", start: s, end: s + v.length, text: v, canonical: v.toUpperCase() });
  }
  return out;
}

/* ------------------------------------------------------------------ entry point */

/** Higher first; ties go to the longer match. A private link is masked whole, so it outranks what is inside it. */
const PRIORITY: Record<SensitiveKind, number> = { LINK: 10, SECRET: 9, EMAIL: 7, CARD: 6, AADHAAR: 6, GSTIN: 6, PAN: 5, ACCOUNT: 5, PHONE: 4, UPI: 3 };

export function detectSensitive(text: string): Finding[] {
  const keyFormats: Finding[] = [];
  for (const re of KEY_FORMATS) {
    for (const m of matches(re, text)) keyFormats.push({ kind: "SECRET", start: m.index, end: m.index + m[0].length, text: m[0], canonical: m[0] });
  }
  const inner = [...keyFormats, ...keywordSecrets(text), ...pairSecrets(text), ...emails(text), ...numbers(text), ...ids(text), ...upis(text), ...entropySecrets(text)];

  // Links: a sensitive URL is masked whole; so is any URL with personal data inside (wa.me/91…).
  const links: Finding[] = [];
  for (const u of urls(text)) {
    const containsPii = inner.some((f) => f.start >= u.start && f.end <= u.end);
    if (u.sensitive || containsPii) links.push({ kind: "LINK", start: u.start, end: u.end, text: u.text, canonical: u.text });
  }
  // Plain links stay visible, and their parts are not masked separately ("www.site.com/9876543210" aside).
  const plain = urls(text).filter((u) => !links.some((l) => l.start === u.start));
  const candidates = [...links, ...inner.filter((f) => !plain.some((u) => f.start >= u.start && f.end <= u.end))];

  // A finding inside a larger one is dropped: masking the container hides more ("9848022338@ybl" is a UPI ID).
  const outer = candidates.filter((c) => !candidates.some((o) => o !== c && o.start <= c.start && o.end >= c.end && o.end - o.start > c.end - c.start));
  outer.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || b.end - b.start - (a.end - a.start) || a.start - b.start);
  const chosen: Finding[] = [];
  for (const c of outer) {
    if (chosen.some((x) => x.start < c.end && c.start < x.end)) continue;
    chosen.push(c);
  }
  return chosen.sort((a, b) => a.start - b.start);
}
