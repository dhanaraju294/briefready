/**
 * POST /api/review (plan F3, 6; REVIEW_DESIGN part 4). Web-standard Request → Response, so the
 * same code runs as a Vercel function, inside the Vite dev server and in tests.
 *
 * Order of checks: method → same-site → media type → body size → schema → key → rate limit →
 * model call (deadline) → Zod → one retry with the problems → answer or error code.
 *
 * Stateless and silent: nothing is stored, and no request or response text is logged. The only
 * observability is an optional `onEvent` hook that receives codes and counts, never text.
 */
import { buildMessages, buildRetryMessage, type ChatMessage } from "../core/ai/prompt.js";
import { parseModelReview } from "../core/ai/parse.js";
import { modelReviewJsonSchema } from "../core/contracts.js";
import { API_LIMITS, ReviewApiRequest, type ApiErrorCode } from "../service/contract.js";
import { callOpenRouter, DEFAULT_MODEL, type CompletionResult } from "./openrouter.js";
import { RateLimiter } from "./rateLimit.js";

/** Whole call, retry included. With the browser's timeout on top, paste to copyable questions stays under the plan's 15 s. */
export const REVIEW_DEADLINE_MS = 11_000;
/** A retry starts only if at least this much of the deadline is left. */
export const MIN_RETRY_MS = 4_000;

export interface ReviewEvent {
  readonly status: number;
  readonly code: ApiErrorCode | "ok";
  readonly attempts: number;
  readonly retried: "none" | "invalid_output" | "unavailable";
  readonly ms: number;
}

export interface ReviewDeps {
  readonly apiKey: string | undefined;
  readonly model?: string;
  readonly limiter: RateLimiter;
  readonly fetch?: typeof fetch;
  readonly deadlineMs?: number;
  /** Exact origins allowed to call (e.g. the production URL). Empty: same-site browsers only. */
  readonly allowedOrigins?: readonly string[];
  readonly clientIp?: (req: Request) => string;
  readonly now?: () => number;
  readonly onEvent?: (e: ReviewEvent) => void;
}

const BASE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extra } });
}

/** The platform sets these; the first X-Forwarded-For entry is the client the edge saw. */
export function headerIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "unknown";
}

/** Read at most `max` bytes as strict UTF-8; null if larger, throws on invalid UTF-8. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(all);
}

function crossSite(req: Request, allowed: readonly string[]): boolean {
  const origin = req.headers.get("origin");
  if (origin && allowed.includes(origin)) return false;
  // Browsers send Sec-Fetch-Site on every fetch; "cross-site" means another site's page is calling.
  if (req.headers.get("sec-fetch-site") === "cross-site") return true;
  return origin !== null && allowed.length > 0 && req.headers.get("sec-fetch-site") !== "same-origin";
}

export async function handleReview(req: Request, deps: ReviewDeps): Promise<Response> {
  const now = deps.now ?? Date.now;
  const started = now();
  let attempts = 0;
  let retried: ReviewEvent["retried"] = "none";
  const done = (status: number, code: ApiErrorCode | "ok", body: unknown, extra?: Record<string, string>): Response => {
    deps.onEvent?.({ status, code, attempts, retried, ms: now() - started });
    return json(status, body, extra);
  };
  const fail = (status: number, code: ApiErrorCode, extra?: Record<string, string>) => done(status, code, { error: code }, extra);

  if (req.method !== "POST") return fail(405, "method_not_allowed", { Allow: "POST" });
  if (crossSite(req, deps.allowedOrigins ?? [])) return fail(403, "forbidden_origin");
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return fail(415, "unsupported_media_type");
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > API_LIMITS.maxBodyBytes) return fail(413, "too_large");

  let raw: string | null;
  try {
    raw = await readCapped(req, API_LIMITS.maxBodyBytes);
  } catch {
    return fail(400, "bad_request");
  }
  if (raw === null) return fail(413, "too_large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail(400, "bad_request");
  }
  const input = ReviewApiRequest.safeParse(parsed);
  if (!input.success) return fail(400, "bad_request");

  if (!deps.apiKey) return fail(503, "ai_unconfigured");
  const gate = deps.limiter.take(deps.clientIp?.(req) ?? headerIp(req));
  if (!gate.ok) return fail(429, "rate_limited", { "Retry-After": String(gate.retryAfter) });

  const deadlineMs = deps.deadlineMs ?? REVIEW_DEADLINE_MS;
  const signal = AbortSignal.any([AbortSignal.timeout(deadlineMs), req.signal]);
  const model = deps.model || DEFAULT_MODEL;
  const ids = input.data.units.map((u) => u.id);
  const schema = modelReviewJsonSchema(ids);
  const timeLeft = () => deadlineMs - (now() - started);

  const call = (messages: readonly ChatMessage[]): Promise<CompletionResult> => {
    attempts++;
    return callOpenRouter({ model, messages, schema }, { apiKey: deps.apiKey as string, signal, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  };

  let messages: ChatMessage[] = buildMessages(input.data.units);
  let result = await call(messages);
  if (!result.ok && result.kind === "unavailable" && timeLeft() >= MIN_RETRY_MS) {
    retried = "unavailable";
    result = await call(messages);
  }
  if (!result.ok) {
    if (result.kind === "timeout") return fail(504, "timeout");
    if (result.kind === "rejected") return fail(502, "upstream_rejected");
    return fail(503, "upstream_unavailable", result.retryAfter !== null ? { "Retry-After": String(result.retryAfter) } : {});
  }

  let review = parseModelReview(result.content, ids);
  if (!review.ok && retried === "none" && timeLeft() >= MIN_RETRY_MS) {
    retried = "invalid_output";
    messages = [...messages, { role: "assistant", content: result.content }, { role: "user", content: buildRetryMessage(review.problems) }];
    const second = await call(messages);
    if (!second.ok) return fail(second.kind === "timeout" ? 504 : 502, second.kind === "timeout" ? "timeout" : "invalid_output");
    result = second;
    review = parseModelReview(second.content, ids);
  }
  if (!review.ok) return fail(502, "invalid_output");
  return done(200, "ok", { review: review.review, model: result.model });
}
