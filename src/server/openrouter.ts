/**
 * OpenRouter Chat Completions, server side only (the API key never reaches the browser).
 *
 * Request (REVIEW_DESIGN part 4):
 *  - response_format json_schema, strict, with the per-request schema (unit ids as an enum);
 *  - provider.require_parameters: only endpoints that support every parameter we send;
 *  - provider.zdr: only zero-data-retention endpoints for paid models (:free endpoints do not support ZDR);
 *  - temperature 0 where the model supports it; reasoning off or minimal where it can be set;
 *  - no tools, no streaming, a max_tokens cap.
 *
 * Failures are classified from the documented error shape {error:{code,message}}, which can also
 * arrive inside an HTTP 200 (top-level `error`, or `choices[0].error` mid-generation).
 * Nothing here logs or returns the request or response text.
 */
import type { ChatMessage } from "../core/ai/prompt.js";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/**
 * The default model until Module 13 measures the candidates. Chosen from the live endpoint list
 * (Dec 2026): many ZDR endpoints that support structured outputs and temperature, low price,
 * and reasoning that can be switched off.
 */
export const DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl:free";

export interface ModelProfile {
  /** Send temperature 0. Models with mandatory reasoning do not accept it, and require_parameters would exclude them. */
  readonly temperature: boolean;
  /** Reasoning effort to request, or null to leave the model's default. */
  readonly effort: "none" | "minimal" | "low" | null;
}

/** Known candidates (from /api/v1/models). Unknown models get temperature 0 and their default reasoning. */
export const MODEL_PROFILES: Readonly<Record<string, ModelProfile>> = {
  "nvidia/nemotron-3.5-super-vl:free": { temperature: true, effort: "none" },
  "nvidia/nemotron-3.5-lightning:free": { temperature: true, effort: "low" },
  "deepseek/deepseek-v4.1-flash": { temperature: true, effort: "none" },
  "deepseek/deepseek-v4-flash": { temperature: true, effort: "none" },
  "google/gemini-3.1-flash-lite": { temperature: true, effort: "none" },
  "openai/gpt-oss-120b": { temperature: true, effort: "low" },
  "openai/gpt-4.1-nano": { temperature: true, effort: null },
  "openai/gpt-4o-mini": { temperature: true, effort: null },
  "mistralai/mistral-small-2603": { temperature: true, effort: null },
  "qwen/qwen4-35b-a3b": { temperature: true, effort: "none" },
  "openai/gpt-5.4-nano": { temperature: false, effort: "minimal" },
  "openai/gpt-6-luna": { temperature: false, effort: "minimal" },
  "anthropic/claude-haiku-5.5": { temperature: false, effort: null },
};

export function profileFor(model: string): ModelProfile {
  return MODEL_PROFILES[model] ?? { temperature: true, effort: null };
}

export const MAX_OUTPUT_TOKENS = 4000;

export interface CompletionRequest {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly schema: Record<string, unknown>;
}

export function buildBody(req: CompletionRequest): Record<string, unknown> {
  const p = profileFor(req.model);
  const isFree = req.model.endsWith(":free") || req.model === "openrouter/free";
  return {
    model: req.model,
    messages: req.messages,
    response_format: { type: "json_schema", json_schema: { name: "brief_review", strict: true, schema: req.schema } },
    provider: isFree ? { require_parameters: true } : { require_parameters: true, zdr: true, data_collection: "deny" },
    max_tokens: MAX_OUTPUT_TOKENS,
    stream: false,
    ...(p.temperature ? { temperature: 0 } : {}),
    ...(p.effort ? { reasoning: { effort: p.effort, exclude: true } } : {}),
  };
}

/** What went wrong, in terms the handler can act on. */
export type FailureKind =
  /** 401, 402, 403 key/credits/guardrail, or 400: our configuration or request; retrying will not help. */
  | "rejected"
  /** 429: rate limited upstream. */
  | "rate_limited"
  /** 408 or our own deadline. */
  | "timeout"
  /** 502, 503, 5xx, network errors, empty or cut answers: may work on a second try. */
  | "unavailable";

export type CompletionResult =
  | { readonly ok: true; readonly content: string; readonly model: string }
  | { readonly ok: false; readonly kind: FailureKind; readonly status: number; readonly retryAfter: number | null };

export function failureKind(status: number): FailureKind {
  if (status === 408) return "timeout";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 401 || status === 402 || status === 403 || status === 404 || status === 413) return "rejected";
  return "unavailable";
}

function retryAfterSeconds(h: string | null): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}

function errorCode(e: unknown): number | null {
  if (e === null || typeof e !== "object") return null;
  const code = (e as { code?: unknown }).code;
  return typeof code === "number" ? code : typeof code === "string" && /^\d{3}$/u.test(code) ? Number(code) : 502;
}

/** Read a parsed 200 body. Exported for tests. */
export function readCompletion(json: unknown, fallbackModel: string): CompletionResult {
  const fail = (status: number): CompletionResult => ({ ok: false, kind: failureKind(status), status, retryAfter: null });
  if (json === null || typeof json !== "object") return fail(502);
  const body = json as { error?: unknown; model?: unknown; choices?: unknown };
  const top = errorCode(body.error);
  if (top !== null) return fail(top);
  const choice = Array.isArray(body.choices) ? (body.choices[0] as Record<string, unknown> | undefined) : undefined;
  if (!choice) return fail(502);
  const mid = errorCode(choice.error);
  if (mid !== null) return fail(mid);
  // "length": cut off at max_tokens; "content_filter"/"error": no usable answer.
  const finish = choice.finish_reason ?? choice.native_finish_reason;
  if (finish === "length" || finish === "content_filter" || finish === "error") return fail(502);
  const message = choice.message as { content?: unknown; refusal?: unknown } | undefined;
  if (message && typeof message.refusal === "string" && message.refusal.length > 0) return fail(502);
  const content = message?.content;
  if (typeof content !== "string" || content.trim().length === 0) return fail(502);
  return { ok: true, content, model: typeof body.model === "string" ? body.model : fallbackModel };
}

export interface CallOptions {
  readonly apiKey: string;
  readonly signal: AbortSignal;
  readonly fetch?: typeof fetch;
  /** Sent as HTTP-Referer for OpenRouter app attribution (optional). */
  readonly referer?: string;
}

export async function callOpenRouter(req: CompletionRequest, opts: CallOptions): Promise<CompletionResult> {
  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "BriefReady",
        ...(opts.referer ? { "HTTP-Referer": opts.referer } : {}),
      },
      body: JSON.stringify(buildBody(req)),
      signal: opts.signal,
    });
  } catch {
    return { ok: false, kind: opts.signal.aborted ? "timeout" : "unavailable", status: 0, retryAfter: null };
  }
  if (!res.ok) {
    // Release the connection without reading the body (the status is all we use). Not awaited:
    // a cancel can wait on other readers of the same stream, and nothing depends on it.
    void res.body?.cancel().catch(() => undefined);
    return { ok: false, kind: failureKind(res.status), status: res.status, retryAfter: retryAfterSeconds(res.headers.get("retry-after")) };
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, kind: opts.signal.aborted ? "timeout" : "unavailable", status: 502, retryAfter: null };
  }
  return readCompletion(json, req.model);
}
