/**
 * Read the model's answer: text → JSON → the per-request review schema (Zod, with the real
 * unit ids as an enum). Used on the server (to decide on the retry) and again in the browser
 * (which trusts nothing it has not checked itself).
 */
import type { z } from "zod";
import { makeModelReview, type ModelReview } from "../contracts.js";

export type ParseResult =
  | { readonly ok: true; readonly review: ModelReview }
  | { readonly ok: false; readonly kind: "not_json" | "schema"; readonly problems: readonly string[] };

const MAX_PROBLEM_CHARS = 200;

/**
 * Strict structured output returns bare JSON; a few endpoints still wrap it in a code fence or
 * add a line of text around it. Take the outermost object and nothing else.
 */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start < 0 || end <= start) throw new SyntaxError("no JSON object in the answer");
    return JSON.parse(t.slice(start, end + 1));
  }
}

function pathOf(path: ReadonlyArray<PropertyKey>): string {
  let out = "";
  for (const p of path) out += typeof p === "number" ? `[${p}]` : out ? `.${String(p)}` : String(p);
  return out || "(root)";
}

/** One short line per issue, e.g. `items[2].units[0]: Invalid option`. Enum lists are cut. */
export function describeIssues(issues: readonly z.core.$ZodIssue[]): string[] {
  return issues.map((i) => {
    const line = `${pathOf(i.path)}: ${i.message}`;
    return line.length > MAX_PROBLEM_CHARS ? `${line.slice(0, MAX_PROBLEM_CHARS - 1)}…` : line;
  });
}

/** Parse text (or an already parsed value) against the review schema for these unit ids. */
export function parseModelReview(answer: unknown, unitIds: readonly string[]): ParseResult {
  let value: unknown = answer;
  if (typeof answer === "string") {
    try {
      value = extractJson(answer);
    } catch (e) {
      return { ok: false, kind: "not_json", problems: [`The answer is not valid JSON (${e instanceof Error ? e.message : "parse error"}).`] };
    }
  }
  const r = makeModelReview(unitIds).safeParse(value);
  if (r.success) return { ok: true, review: r.data };
  return { ok: false, kind: "schema", problems: describeIssues(r.error.issues) };
}
