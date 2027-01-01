/**
 * Multi-provider AI routing (server-side only).
 *
 * Priority order when multiple keys are configured:
 *   1. Google Gemini (gemini-3-flash-preview, fallback gemini-3.1-flash-lite)
 *   2. Groq (openai/gpt-oss-120b)
 *   3. Cerebras (gpt-oss-120b)
 *   4. OpenRouter (nvidia/nemotron-3.5-super-vl:free)
 *
 * Nothing here logs or returns request or response text.
 */
import type { ChatMessage } from "../core/ai/prompt.js";
import {
  callOpenRouter,
  DEFAULT_MODEL,
  failureKind,
  MAX_OUTPUT_TOKENS,
  readCompletion,
  type CallOptions,
  type CompletionRequest,
  type CompletionResult,
} from "./openrouter.js";

export type ProviderKind = "gemini" | "groq" | "cerebras" | "openrouter";

export interface ProviderTarget {
  readonly kind: ProviderKind;
  readonly apiKey: string;
  readonly model: string;
}

export interface ProviderEnv {
  readonly GEMINI_API_KEY?: string;
  readonly GEMINI_MODEL?: string;
  readonly GROQ_API_KEY?: string;
  readonly GROQ_MODEL?: string;
  readonly CEREBRAS_API_KEY?: string;
  readonly CEREBRAS_MODEL?: string;
  readonly OPENROUTER_API_KEY?: string;
  readonly OPENROUTER_MODEL?: string;
}

export const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
export const FALLBACK_GEMINI_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_CEREBRAS_MODEL = "gpt-oss-120b";

export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const CEREBRAS_URL = "https://api.cerebras.ai/v1/chat/completions";
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

const clean = (s: string | undefined): string => (s ?? "").trim();

/** Build the ordered fallback chain from environment variables. */
export function providersFromEnv(env: ProviderEnv): ProviderTarget[] {
  const out: ProviderTarget[] = [];
  const geminiKey = clean(env.GEMINI_API_KEY);
  if (geminiKey) {
    const geminiModel = clean(env.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL;
    out.push({ kind: "gemini", apiKey: geminiKey, model: geminiModel });
    if (geminiModel !== FALLBACK_GEMINI_MODEL) {
      out.push({ kind: "gemini", apiKey: geminiKey, model: FALLBACK_GEMINI_MODEL });
    }
  }
  const groqKey = clean(env.GROQ_API_KEY);
  if (groqKey) {
    out.push({ kind: "groq", apiKey: groqKey, model: clean(env.GROQ_MODEL) || DEFAULT_GROQ_MODEL });
  }
  const cerebrasKey = clean(env.CEREBRAS_API_KEY);
  if (cerebrasKey) {
    out.push({ kind: "cerebras", apiKey: cerebrasKey, model: clean(env.CEREBRAS_MODEL) || DEFAULT_CEREBRAS_MODEL });
  }
  const openrouterKey = clean(env.OPENROUTER_API_KEY);
  if (openrouterKey) {
    out.push({ kind: "openrouter", apiKey: openrouterKey, model: clean(env.OPENROUTER_MODEL) || DEFAULT_MODEL });
  }
  return out;
}

function retryAfterSeconds(h: string | null): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}

function geminiThinkingConfig(model: string): Record<string, unknown> | undefined {
  if (model.startsWith("gemini-3-")) return { thinkingLevel: "minimal" };
  if (model.startsWith("gemini-")) return { thinkingBudget: 0 };
  return undefined;
}

export function buildGeminiBody(req: CompletionRequest): Record<string, unknown> {
  const sys = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = req.messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  const thinkingConfig = geminiThinkingConfig(req.model);
  return {
    ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
    contents,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      responseMimeType: "application/json",
      responseJsonSchema: req.schema,
      ...(thinkingConfig ? { thinkingConfig } : {}),
    },
  };
}

export function readGeminiCompletion(json: unknown, fallbackModel: string): CompletionResult {
  const fail = (status: number): CompletionResult => ({ ok: false, kind: failureKind(status), status, retryAfter: null });
  if (json === null || typeof json !== "object") return fail(502);
  const body = json as { error?: { code?: unknown }; candidates?: unknown };
  if (body.error && typeof body.error === "object") {
    const code = typeof body.error.code === "number" ? body.error.code : 502;
    return fail(code);
  }
  const candidate = Array.isArray(body.candidates) ? (body.candidates[0] as Record<string, unknown> | undefined) : undefined;
  if (!candidate) return fail(502);
  const finish = candidate.finishReason;
  if (finish === "MAX_TOKENS" || finish === "SAFETY" || finish === "RECITATION" || finish === "BLOCKLIST" || finish === "PROHIBITED_CONTENT") {
    return fail(502);
  }
  const parts = (candidate.content as { parts?: unknown } | undefined)?.parts;
  const text = Array.isArray(parts)
    ? parts.map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "")).join("")
    : "";
  if (text.trim().length === 0) return fail(502);
  return { ok: true, content: text, model: fallbackModel };
}

async function callGemini(req: CompletionRequest, opts: CallOptions): Promise<CompletionResult> {
  const doFetch = opts.fetch ?? fetch;
  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(req.model)}:generateContent?key=${encodeURIComponent(opts.apiKey)}`;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildGeminiBody(req)),
      signal: opts.signal,
    });
  } catch {
    return { ok: false, kind: opts.signal.aborted ? "timeout" : "unavailable", status: 0, retryAfter: null };
  }
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined);
    return { ok: false, kind: failureKind(res.status), status: res.status, retryAfter: retryAfterSeconds(res.headers.get("retry-after")) };
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, kind: opts.signal.aborted ? "timeout" : "unavailable", status: 502, retryAfter: null };
  }
  return readGeminiCompletion(json, req.model);
}

export function buildOpenAICompatBody(kind: "groq" | "cerebras", req: CompletionRequest): Record<string, unknown> {
  const isGptOss = req.model.includes("gpt-oss");
  return {
    model: req.model,
    messages: req.messages,
    response_format: { type: "json_schema", json_schema: { name: "brief_review", strict: true, schema: req.schema } },
    temperature: 0,
    stream: false,
    ...(kind === "cerebras" ? { max_completion_tokens: MAX_OUTPUT_TOKENS } : { max_tokens: MAX_OUTPUT_TOKENS }),
    ...(isGptOss ? { reasoning_effort: "low" } : {}),
  };
}

async function callOpenAICompat(kind: "groq" | "cerebras", req: CompletionRequest, opts: CallOptions): Promise<CompletionResult> {
  const doFetch = opts.fetch ?? fetch;
  const url = kind === "groq" ? GROQ_URL : CEREBRAS_URL;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildOpenAICompatBody(kind, req)),
      signal: opts.signal,
    });
  } catch {
    return { ok: false, kind: opts.signal.aborted ? "timeout" : "unavailable", status: 0, retryAfter: null };
  }
  if (!res.ok) {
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

export function callProvider(
  target: ProviderTarget,
  messages: readonly ChatMessage[],
  schema: Record<string, unknown>,
  opts: Omit<CallOptions, "apiKey">,
): Promise<CompletionResult> {
  const req: CompletionRequest = { model: target.model, messages, schema };
  const callOpts: CallOptions = { ...opts, apiKey: target.apiKey };
  switch (target.kind) {
    case "gemini":
      return callGemini(req, callOpts);
    case "groq":
      return callOpenAICompat("groq", req, callOpts);
    case "cerebras":
      return callOpenAICompat("cerebras", req, callOpts);
    case "openrouter":
      return callOpenRouter(req, callOpts);
  }
}
