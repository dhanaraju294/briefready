/**
 * Module 7, server: POST /api/review with a mocked OpenRouter. No test touches the network.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { SYSTEM_PROMPT, DATA_OPEN } from "../../core/ai/prompt";
import { REVIEW_API_PATH } from "../../service/contract";
import { serveReview } from "../devMiddleware";
import { buildBody, DEFAULT_MODEL, failureKind, OPENROUTER_URL, readCompletion } from "../openrouter";
import { buildGeminiBody, buildOpenAICompatBody, CEREBRAS_URL, DEFAULT_CEREBRAS_MODEL, DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, FALLBACK_GEMINI_MODEL, GROQ_URL, providersFromEnv, readGeminiCompletion } from "../providers";
import { RateLimiter } from "../rateLimit";
import { handleReview, MIN_RETRY_MS, REVIEW_DEADLINE_MS, type ReviewDeps, type ReviewEvent } from "../review";

/* ------------------------------------------------------------------ helpers */

const UNITS = [
  { id: "S1", text: "We need a website for our bakery." },
  { id: "S2", text: "Maybe online ordering later. Call [PHONE-1]." },
];
const REVIEW = {
  projectType: "website",
  items: [{ topic: "deliverable", value: "Website", label: "confirmed", units: ["S1"], phrase: "website", reason: "" }],
  vagueTerms: [],
};

const completion = (content: string, model = DEFAULT_MODEL) =>
  new Response(JSON.stringify({ id: "gen-1", model, choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message: "upstream says no" } }), { status: code, headers });

type Step = Response | Error | ((init: RequestInit) => Promise<Response>);

interface Fake {
  readonly fetch: typeof fetch;
  readonly calls: Array<{ url: string; init: RequestInit; body: Record<string, unknown> }>;
}

function fakeFetch(...steps: Step[]): Fake {
  const calls: Fake["calls"] = [];
  const f = async (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step === undefined) throw new Error("no step");
    if (step instanceof Error) throw step;
    if (typeof step === "function") return step(init);
    return step.clone();
  };
  return { fetch: f as typeof fetch, calls };
}

/** A fetch that never answers until it is aborted. */
const hang = (init: RequestInit): Promise<Response> =>
  new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));

function post(body: unknown, headers: Record<string, string> = {}, method = "POST"): Request {
  return new Request(`http://localhost${REVIEW_API_PATH}`, {
    method,
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.7", ...headers },
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

function deps(fake: Fake | null, extra: Partial<ReviewDeps> = {}): ReviewDeps & { events: ReviewEvent[] } {
  const events: ReviewEvent[] = [];
  return {
    apiKey: "sk-or-test-key",
    limiter: new RateLimiter(),
    ...(fake ? { fetch: fake.fetch } : {}),
    onEvent: (e) => events.push(e),
    ...extra,
    events,
  };
}

const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown>, headers: r.headers });

/* ------------------------------------------------------------------ request body */

describe("OpenRouter request body", () => {
  it("strict json_schema, ZDR-only for paid models and require_parameters for :free models, no tools", () => {
    const b = buildBody({ model: DEFAULT_MODEL, messages: [{ role: "user", content: "x" }], schema: { type: "object" } });
    expect(b).toMatchObject({
      model: DEFAULT_MODEL,
      response_format: { type: "json_schema", json_schema: { name: "brief_review", strict: true, schema: { type: "object" } } },
      provider: { require_parameters: true },
      temperature: 0,
      stream: false,
      reasoning: { effort: "none", exclude: true },
    });
    expect(b.provider).not.toHaveProperty("zdr");
    expect(b).not.toHaveProperty("tools");
    expect(b).not.toHaveProperty("tool_choice");
    expect(b).not.toHaveProperty("plugins");

    const paid = buildBody({ model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "x" }], schema: { type: "object" } });
    expect(paid).toMatchObject({
      provider: { require_parameters: true, zdr: true, data_collection: "deny" },
      reasoning: { effort: "none", exclude: true },
    });
  });

  it("does not send temperature to models that do not accept it (require_parameters would exclude them)", () => {
    const b = buildBody({ model: "openai/gpt-6-luna", messages: [], schema: {} });
    expect(b).not.toHaveProperty("temperature");
    expect(b).toMatchObject({ reasoning: { effort: "minimal" } });
    const unknown = buildBody({ model: "some/new-model", messages: [], schema: {} });
    expect(unknown).toMatchObject({ temperature: 0 });
    expect(unknown).not.toHaveProperty("reasoning");
  });
});

describe("reading a completion", () => {
  it("finds errors inside an HTTP 200 body, top-level or mid-generation", () => {
    expect(readCompletion({ error: { code: 429, message: "x" } }, "m")).toMatchObject({ ok: false, kind: "rate_limited" });
    expect(readCompletion({ choices: [{ error: { code: 502, message: "x" }, finish_reason: "error" }] }, "m")).toMatchObject({ ok: false, kind: "unavailable" });
    expect(readCompletion({ error: { code: "403", message: "x" } }, "m")).toMatchObject({ ok: false, kind: "rejected" });
  });

  it("a cut-off, filtered, refused or empty answer is not an answer", () => {
    const msg = (m: object, finish = "stop") => ({ choices: [{ message: m, finish_reason: finish }] });
    expect(readCompletion(msg({ content: '{"a":' }, "length"), "m").ok).toBe(false);
    expect(readCompletion(msg({ content: "{}" }, "content_filter"), "m").ok).toBe(false);
    expect(readCompletion(msg({ content: null, refusal: "I can't" }), "m").ok).toBe(false);
    expect(readCompletion(msg({ content: "  " }), "m").ok).toBe(false);
    expect(readCompletion({ choices: [] }, "m").ok).toBe(false);
    expect(readCompletion(null, "m").ok).toBe(false);
    expect(readCompletion({ model: "x/y", ...msg({ content: "{}" }) }, "m")).toEqual({ ok: true, content: "{}", model: "x/y" });
  });

  it("maps documented status codes", () => {
    expect([400, 401, 402, 403].map(failureKind)).toEqual(["rejected", "rejected", "rejected", "rejected"]);
    expect([408, 429, 502, 503, 500].map(failureKind)).toEqual(["timeout", "rate_limited", "unavailable", "unavailable", "unavailable"]);
  });
});

/* ------------------------------------------------------------------ handler: input checks */

describe("POST /api/review: input checks (no model call)", () => {
  const cases: Array<[string, number, string, Request]> = [
    ["GET", 405, "method_not_allowed", post(null, {}, "GET")],
    ["another site's page", 403, "forbidden_origin", post({ units: UNITS }, { "sec-fetch-site": "cross-site", origin: "https://evil.example" })],
    ["text/plain", 415, "unsupported_media_type", post({ units: UNITS }, { "content-type": "text/plain" })],
    ["declared too large", 413, "too_large", post({ units: UNITS }, { "content-length": String(200 * 1024) })],
    ["actually too large", 413, "too_large", post({ units: UNITS, pad: "x".repeat(140 * 1024) })],
    ["not JSON", 400, "bad_request", post("{units:")],
    ["unknown unit id", 400, "bad_request", post({ units: [{ id: "X1", text: "hi" }] })],
    ["duplicate ids", 400, "bad_request", post({ units: [UNITS[0], UNITS[0]] })],
    ["extra field", 400, "bad_request", post({ units: UNITS, model: "openai/gpt-6.1-terra" })],
    ["empty units", 400, "bad_request", post({ units: [] })],
    ["empty text", 400, "bad_request", post({ units: [{ id: "S1", text: "" }] })],
  ];

  it.each(cases)("%s → %i %s", async (_, code, error, request) => {
    const fake = fakeFetch(completion(JSON.stringify(REVIEW)));
    const r = await read(await handleReview(request, deps(fake)));
    expect(r.status).toBe(code);
    expect(r.body).toEqual({ error });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(fake.calls).toHaveLength(0);
  });

  it("405 names the allowed method", async () => {
    expect((await handleReview(post(null, {}, "GET"), deps(null))).headers.get("allow")).toBe("POST");
  });

  it("an allowed origin passes; with an allow-list, other origins are refused", async () => {
    const fake = fakeFetch(completion(JSON.stringify(REVIEW)));
    const d = deps(fake, { allowedOrigins: ["https://briefready.app"] });
    const ok = await handleReview(post({ units: UNITS }, { origin: "https://briefready.app", "sec-fetch-site": "cross-site" }), d);
    expect(ok.status).toBe(200);
    const no = await handleReview(post({ units: UNITS }, { origin: "https://other.app", "sec-fetch-site": "same-site" }), d);
    expect(no.status).toBe(403);
  });

  it("no API key → 503 ai_unconfigured, and nothing is sent anywhere", async () => {
    const fake = fakeFetch(completion("{}"));
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake, { apiKey: undefined })));
    expect(r).toMatchObject({ status: 503, body: { error: "ai_unconfigured" } });
    expect(fake.calls).toHaveLength(0);
  });

  it("per-IP rate limit → 429 with Retry-After; another address is unaffected", async () => {
    const fake = fakeFetch(completion(JSON.stringify(REVIEW)));
    const d = deps(fake, { limiter: new RateLimiter({ perIp: { burst: 1, perMinute: 1 }, global: { burst: 10, perMinute: 10 }, maxKeys: 10 }) });
    expect((await handleReview(post({ units: UNITS }), d)).status).toBe(200);
    const second = await handleReview(post({ units: UNITS }), d);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await handleReview(post({ units: UNITS }, { "x-real-ip": "198.51.100.9" }), d)).status).toBe(200);
    expect(fake.calls).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ handler: the call */

describe("POST /api/review: the model call", () => {
  it("sends the fixed system prompt, the data block and the per-request schema with the key; answers {review, model}", async () => {
    const fake = fakeFetch(completion(JSON.stringify(REVIEW)));
    const d = deps(fake);
    const r = await read(await handleReview(post({ units: UNITS }), d));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ review: REVIEW, model: DEFAULT_MODEL });

    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.url).toBe(OPENROUTER_URL);
    expect((call.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-or-test-key");
    const messages = call.body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]).toEqual({ role: "system", content: SYSTEM_PROMPT });
    expect(messages[1]?.content).toBe(`${DATA_OPEN}\n[S1] We need a website for our bakery.\n[S2] Maybe online ordering later. Call [PHONE-1].\n</client_message>`);
    expect(JSON.stringify(call.body.response_format)).toContain('"enum":["S1","S2"]');
    expect(d.events).toEqual([expect.objectContaining({ status: 200, code: "ok", attempts: 1, retried: "none" })]);
  });

  it("uses the configured model", async () => {
    const fake = fakeFetch(completion(JSON.stringify(REVIEW), "openai/gpt-oss-120b"));
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake, { model: "openai/gpt-oss-120b" })));
    expect(fake.calls[0]?.body.model).toBe("openai/gpt-oss-120b");
    expect(r.body.model).toBe("openai/gpt-oss-120b");
  });

  it("invalid output → exactly one retry that shows the model its answer and the problems", async () => {
    const bad = JSON.stringify({ ...REVIEW, items: [{ ...REVIEW.items[0], units: ["S9"] }] });
    const fake = fakeFetch(completion(bad), completion(JSON.stringify(REVIEW)));
    const d = deps(fake);
    const r = await read(await handleReview(post({ units: UNITS }), d));
    expect(r.status).toBe(200);
    expect(fake.calls).toHaveLength(2);
    const retry = fake.calls[1]!.body.messages as Array<{ role: string; content: string }>;
    expect(retry).toHaveLength(4);
    expect(retry[2]).toEqual({ role: "assistant", content: bad });
    expect(retry[3]?.role).toBe("user");
    expect(retry[3]?.content).toContain("items[0].units[0]");
    expect(d.events[0]).toMatchObject({ attempts: 2, retried: "invalid_output" });
  });

  it("invalid twice → 502 invalid_output after two calls, never three", async () => {
    const fake = fakeFetch(completion("not json at all"));
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake)));
    expect(r).toMatchObject({ status: 502, body: { error: "invalid_output" } });
    expect(fake.calls).toHaveLength(2);
  });

  it("an unavailable provider gets one retry; twice → 503", async () => {
    const once = fakeFetch(status(502), completion(JSON.stringify(REVIEW)));
    expect((await handleReview(post({ units: UNITS }), deps(once))).status).toBe(200);
    expect(once.calls).toHaveLength(2);

    const twice = fakeFetch(status(503));
    expect(await read(await handleReview(post({ units: UNITS }), deps(twice)))).toMatchObject({ status: 503, body: { error: "upstream_unavailable" } });
    expect(twice.calls).toHaveLength(2);

    const network = fakeFetch(new TypeError("fetch failed"), completion(JSON.stringify(REVIEW)));
    expect((await handleReview(post({ units: UNITS }), deps(network))).status).toBe(200);
  });

  it("multi-provider failover: Gemini 429 → Groq 200 → Cerebras 200 → OpenRouter", async () => {
    const targets = providersFromEnv({
      GEMINI_API_KEY: "gem-key",
      GROQ_API_KEY: "gsk-key",
      CEREBRAS_API_KEY: "cer-key",
      OPENROUTER_API_KEY: "or-key",
    });
    expect(targets.map((t) => [t.kind, t.model])).toEqual([
      ["gemini", DEFAULT_GEMINI_MODEL],
      ["gemini", FALLBACK_GEMINI_MODEL],
      ["groq", DEFAULT_GROQ_MODEL],
      ["cerebras", DEFAULT_CEREBRAS_MODEL],
      ["openrouter", DEFAULT_MODEL],
    ]);

    const gemOk = (content: string) =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: content }] }, finishReason: "STOP" }] }), { status: 200 });
    const fake = fakeFetch(status(429), status(429), completion(JSON.stringify(REVIEW), DEFAULT_GROQ_MODEL));
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake, { providers: targets })));
    expect(r.status).toBe(200);
    expect(r.body.model).toBe(DEFAULT_GROQ_MODEL);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[0]?.url).toContain(DEFAULT_GEMINI_MODEL);
    expect(fake.calls[1]?.url).toContain(FALLBACK_GEMINI_MODEL);
    expect(fake.calls[2]?.url).toBe(GROQ_URL);
    expect(fake.calls[2]?.body.reasoning_effort).toBe("low");

    const fakeCer = fakeFetch(status(503), status(503), status(429), completion(JSON.stringify(REVIEW), DEFAULT_CEREBRAS_MODEL));
    const rCer = await read(await handleReview(post({ units: UNITS }), deps(fakeCer, { providers: targets })));
    expect(rCer.status).toBe(200);
    expect(rCer.body.model).toBe(DEFAULT_CEREBRAS_MODEL);
    expect(fakeCer.calls[3]?.url).toBe(CEREBRAS_URL);

    const gemBody = buildGeminiBody({ model: DEFAULT_GEMINI_MODEL, messages: [{ role: "system", content: "sys" }, { role: "user", content: "u" }], schema: { type: "object" } });
    expect(gemBody).toMatchObject({ generationConfig: { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "minimal" } } });
    expect(readGeminiCompletion(await gemOk(JSON.stringify(REVIEW)).json(), DEFAULT_GEMINI_MODEL)).toMatchObject({ ok: true, model: DEFAULT_GEMINI_MODEL });
    expect(buildOpenAICompatBody("groq", { model: DEFAULT_GROQ_MODEL, messages: [], schema: {} }).reasoning_effort).toBe("low");
  });

  it("the retry budget is shared: an unavailable retry leaves no invalid-output retry", async () => {
    const fake = fakeFetch(status(502), completion("nope"));
    expect((await read(await handleReview(post({ units: UNITS }), deps(fake)))).body).toEqual({ error: "invalid_output" });
    expect(fake.calls).toHaveLength(2);
  });

  it("key, credit and guardrail errors are not retried", async () => {
    for (const code of [400, 401, 402, 403]) {
      const fake = fakeFetch(status(code));
      expect(await read(await handleReview(post({ units: UNITS }), deps(fake)))).toMatchObject({ status: 502, body: { error: "upstream_rejected" } });
      expect(fake.calls).toHaveLength(1);
    }
  });

  it("upstream rate limit is not retried and passes Retry-After on", async () => {
    const fake = fakeFetch(status(429, { "retry-after": "7" }));
    const r = await handleReview(post({ units: UNITS }), deps(fake));
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("7");
    expect(fake.calls).toHaveLength(1);
  });

  it("an error inside an HTTP 200 is handled like the status it carries", async () => {
    const fake = fakeFetch(new Response(JSON.stringify({ error: { code: 402, message: "no credits" } }), { status: 200 }));
    expect((await read(await handleReview(post({ units: UNITS }), deps(fake)))).body).toEqual({ error: "upstream_rejected" });
  });

  it("a slow model hits the deadline → 504 timeout", async () => {
    const fake = fakeFetch(hang);
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake, { deadlineMs: 60 })));
    expect(r).toMatchObject({ status: 504, body: { error: "timeout" } });
    expect(fake.calls).toHaveLength(1);
  });

  it("no retry when too little of the deadline is left", async () => {
    let t = 0;
    const slowBad = async () => {
      t += REVIEW_DEADLINE_MS - MIN_RETRY_MS + 1;
      return completion("nope");
    };
    const fake = fakeFetch(slowBad);
    const r = await read(await handleReview(post({ units: UNITS }), deps(fake, { now: () => t })));
    expect(r.body).toEqual({ error: "invalid_output" });
    expect(fake.calls).toHaveLength(1);
  });

  it("never logs: no console output in any path, and error bodies carry only a code", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    try {
      const secret = "Rahul's private note 98480 22338";
      const units = [{ id: "S1", text: secret }];
      const runs: Array<[Fake | null, Partial<ReviewDeps>]> = [
        [fakeFetch(completion(JSON.stringify(REVIEW))), {}],
        [fakeFetch(completion(`{"echo":"${secret}"}`)), {}],
        [fakeFetch(status(500)), {}],
        [fakeFetch(new Error(secret)), {}],
        [fakeFetch(hang), { deadlineMs: 30 }],
        [null, { apiKey: undefined }],
      ];
      for (const [fake, extra] of runs) {
        const res = await handleReview(post({ units }), deps(fake, extra));
        const text = await res.text();
        if (res.status !== 200) expect(text).not.toContain("98480");
      }
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ rate limiter */

describe("RateLimiter", () => {
  it("allows a burst, then refills over time", () => {
    let t = 0;
    const l = new RateLimiter({ perIp: { burst: 2, perMinute: 6 }, global: { burst: 100, perMinute: 100 }, maxKeys: 10 }, () => t);
    expect(l.take("a").ok).toBe(true);
    expect(l.take("a").ok).toBe(true);
    const no = l.take("a");
    expect(no).toEqual({ ok: false, retryAfter: 10 });
    t += 10_000;
    expect(l.take("a").ok).toBe(true);
  });

  it("the global bucket caps all addresses together", () => {
    const l = new RateLimiter({ perIp: { burst: 5, perMinute: 5 }, global: { burst: 3, perMinute: 3 }, maxKeys: 100 }, () => 0);
    expect(["a", "b", "c", "d"].map((k) => l.take(k).ok)).toEqual([true, true, true, false]);
  });

  it("keeps a bounded number of keys, dropping the least recently used", () => {
    let t = 0;
    const l = new RateLimiter({ perIp: { burst: 1, perMinute: 1 }, global: { burst: 1e6, perMinute: 1e6 }, maxKeys: 3 }, () => t);
    for (const k of ["a", "b", "c"]) l.take(k);
    l.take("a"); // a is now the most recently used (and limited)
    l.take("d"); // drops b
    expect(l.size).toBe(3);
    t += 1;
    expect(l.take("a").ok).toBe(false); // still remembered
    expect(l.take("b").ok).toBe(true); // forgotten, so a fresh bucket
  });
});

/* ------------------------------------------------------------------ dev server adapter */

describe("dev server adapter (Node request → handler → Node response)", () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    server = createServer((req, res) => void serveReview(req, res, {}));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const send = (body: string, headers: Record<string, string>) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const r = httpRequest({ host: "127.0.0.1", port, path: REVIEW_API_PATH, method: "POST", headers }, (res) => {
        let data = "";
        res.on("data", (c: Buffer) => (data += c.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
      });
      r.on("error", reject);
      r.end(body);
    });

  it("streams the body through and returns the handler's status, body and headers", async () => {
    const r = await send(JSON.stringify({ units: UNITS }), { "content-type": "application/json" });
    expect(r.status).toBe(503);
    expect(JSON.parse(r.body)).toEqual({ error: "ai_unconfigured" });
    expect(r.headers["cache-control"]).toBe("no-store");
    const bad = await send("{", { "content-type": "application/json" });
    expect(bad.status).toBe(400);
  });
});

/* ------------------------------------------------------------------ separation */

describe("the key stays on the server", () => {
  const root = join(__dirname, "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? (f === "server" || f === "__tests__" ? [] : files(p)) : /\.(ts|tsx)$/u.test(f) ? [p] : [];
    });

  it("no browser-side file imports server code or names the key", () => {
    const browser = files(root);
    expect(browser.length).toBeGreaterThan(20);
    for (const f of browser) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/from\s+["'][^"']*\/server\//u);
      expect(src, f).not.toMatch(/OPENROUTER|openrouter\.ai|import\.meta\.env\.VITE_/u);
    }
  });

  it("the dev route and the shared contract name the same path", () => {
    const config = readFileSync(join(root, "..", "vite.config.ts"), "utf8");
    expect(config).toContain(`const REVIEW_API_PATH = "${REVIEW_API_PATH}"`);
    expect(config).toContain('"/src/server/devMiddleware.ts"');
  });
});
