/**
 * Module 7, browser service: runReview end to end through the real handler, with a fake
 * OpenRouter that records exactly what left the device.
 */
import { FALLBACK_NOTICE, LOCAL_ONLY_NOTICE, NO_REQUEST_TEXT, reviewWithRules } from "../../core/rules/review";
import type { ModelReview } from "../../core/contracts";
import { analyseSource, type SourceAnalysis } from "../../core/verify/verify";
import { DEFAULT_MODEL } from "../../server/openrouter";
import { RateLimiter } from "../../server/rateLimit";
import { handleReview } from "../../server/review";
import { REVIEW_API_PATH } from "../contract";
import { fallbackFor, runReview } from "../review";
import { makeDraft, parseDraft, rebuildDraft, serializeDraft } from "../../state/draft";

const TEXT =
  "Hi, I'm Priya from Sweet Crumbs. We need a website for our bakery with a menu page and a contact page. " +
  "Maybe online ordering later. Launch before 15 March. Call me on 98480 22338 or mail priya.k@sweetcrumbs.in.";
const source = (text = TEXT) => ({ id: "src", text, kind: "request" as const });
const unitOf = (a: SourceAnalysis, words: string) => a.units.find((u) => u.text.includes(words))?.id ?? "S1";

/** A fake model: answers from the masked data block it receives. */
function fakeModel(answer: (userMessage: string) => ModelReview | string) {
  const seen: string[] = [];
  const upstream = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: string }> };
    const user = body.messages[1]?.content ?? "";
    seen.push(JSON.stringify(body));
    const a = answer(user);
    const content = typeof a === "string" ? a : JSON.stringify(a);
    return new Response(JSON.stringify({ model: DEFAULT_MODEL, choices: [{ message: { content }, finish_reason: "stop" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { upstream, seen };
}

/** The browser's fetch, wired to the real handler (as the dev server and Vercel do). */
function viaHandler(upstream: typeof fetch, key: string | null = "sk-or-test") {
  const apiKey = key ?? undefined;
  const limiter = new RateLimiter();
  const calls: string[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push(String(init.body));
    const req = new Request(`http://localhost${url}`, { ...init, headers: { ...(init.headers as Record<string, string>), "sec-fetch-site": "same-origin" } });
    return handleReview(req, { apiKey, limiter, fetch: upstream });
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

const a = analyseSource(source());
const goodReview = (): ModelReview => ({
  projectType: "website",
  items: [
    { topic: "deliverable", value: "Website for the bakery", label: "confirmed", units: [unitOf(a, "website")], phrase: "website for our bakery", reason: "" },
    { topic: "page", value: "Menu page", label: "confirmed", units: [unitOf(a, "menu")], phrase: "menu page", reason: "" },
    { topic: "feature", value: "Online ordering", label: "confirmed", units: [unitOf(a, "ordering")], phrase: "online ordering", reason: "" },
    { topic: "responsibility", value: "Contact by phone on [PHONE-1] or by email at [EMAIL-1]", label: "confirmed", units: [unitOf(a, "Call me")], phrase: "Call me on [PHONE-1] or mail [EMAIL-1]", reason: "" },
  ],
  vagueTerms: [],
});

describe("runReview: AI path", () => {
  it("only masked units leave the device; the review comes back restored and verified", async () => {
    const model = fakeModel((user) => {
      expect(user).toContain("[PHONE-1]");
      return goodReview();
    });
    const http = viaHandler(model.upstream);
    const run = await runReview(source(), { fetch: http.fetch });

    // What left the browser, and what reached the model: no phone, no email, no offsets.
    for (const sent of [...http.calls, ...model.seen]) {
      expect(sent).not.toContain("98480");
      expect(sent).not.toContain("priya.k@");
      expect(sent).not.toMatch(/"start"|"end"|"sourceId"/u);
    }
    expect(JSON.parse(http.calls[0] ?? "{}")).toEqual({ units: a.units.map((u) => ({ id: u.id, text: expect.any(String) })) });

    expect(run.masking).toEqual({ summary: "1 email address and 1 phone number hidden from the AI", count: 2 });
    const o = run.outcome;
    expect(o).toMatchObject({ mode: "ai", notice: null, fallback: null, model: DEFAULT_MODEL, notARequest: false });
    const byValue = new Map(o.verification.points.map((p) => [p.value, p]));
    expect(byValue.get("Website for the bakery")?.label).toBe("confirmed");
    expect(byValue.get("Online ordering")?.label).toBe("unclear"); // "Maybe … later": code lowers it
    const contact = byValue.get("Contact by phone on 98480 22338 or by email at priya.k@sweetcrumbs.in");
    expect(contact?.evidence.quote).toBe("Call me on 98480 22338 or mail priya.k@sweetcrumbs.in");
    expect(o.coverage?.missing.length).toBeGreaterThan(0);
  });

  it("returns the restored model review, so a saved draft can be rebuilt without calling the model again", async () => {
    const model = fakeModel(() => goodReview());
    const run = await runReview(source(), { fetch: viaHandler(model.upstream).fetch });
    expect(run.modelReview?.items[3]?.value).toBe("Contact by phone on 98480 22338 or by email at priya.k@sweetcrumbs.in");
    const d = makeDraft({ source: { ...source(), createdAt: "2026-12-31T10:00:00.000Z" }, outcome: run.outcome, modelReview: run.modelReview, masking: run.masking });
    const back = parseDraft(serializeDraft(d));
    expect(back?.ok).toBe(true);
    if (back?.ok) expect(rebuildDraft(back.draft).outcome).toEqual(run.outcome);
    expect(model.seen).toHaveLength(1);
  });

  it("a non-request agreed by both readers shows only 'No project request found'", async () => {
    const model = fakeModel(() => ({ projectType: "not_a_request", items: [], vagueTerms: [] }));
    const run = await runReview(source("Thank you so much for the lovely cake yesterday!"), { fetch: viaHandler(model.upstream).fetch });
    expect(run.outcome).toMatchObject({ mode: "ai", notARequest: true, coverage: null });
    expect(NO_REQUEST_TEXT).toBe("No project request found");
  });

  it("the user's project type and dismissed details reach coverage", async () => {
    const model = fakeModel(() => goodReview());
    const run = await runReview(source(), { fetch: viaHandler(model.upstream).fetch, userType: "ecommerce" });
    expect(run.outcome.coverage?.projectType).toMatchObject({ type: "ecommerce", source: "user" });
  });
});

describe("runReview: fallback to the rule-based review", () => {
  const rulesPoints = reviewWithRules(a, { reason: "ai_failed" }).verification.points.map((p) => p.value);

  const expectFallback = (run: Awaited<ReturnType<typeof runReview>>, reason: string) => {
    expect(run.outcome).toMatchObject({ mode: "rules", notice: FALLBACK_NOTICE, fallback: reason, model: null });
    expect(run.modelReview).toBeNull();
    expect(run.outcome.verification.points.map((p) => p.value)).toEqual(rulesPoints);
  };

  it("no key on the server", async () => {
    const model = fakeModel(() => goodReview());
    expectFallback(await runReview(source(), { fetch: viaHandler(model.upstream, null).fetch }), "not_configured");
    expect(model.seen).toHaveLength(0);
  });

  it("invalid output twice (after the server's one retry)", async () => {
    const model = fakeModel(() => "Sorry, here is a summary instead.");
    expectFallback(await runReview(source(), { fetch: viaHandler(model.upstream).fetch }), "invalid_output");
    expect(model.seen).toHaveLength(2);
  });

  it("a model that calls a real request 'not a request' (e.g. after an injection)", async () => {
    const model = fakeModel(() => ({ projectType: "not_a_request", items: [], vagueTerms: [] }));
    expectFallback(await runReview(source(), { fetch: viaHandler(model.upstream).fetch }), "disagreement");
  });

  it("each HTTP failure maps to its reason", async () => {
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expectFallback(await runReview(source(), { fetch: answer(429, { error: "rate_limited" }) }), "rate_limited");
    expectFallback(await runReview(source(), { fetch: answer(504, { error: "timeout" }) }), "timeout");
    expectFallback(await runReview(source(), { fetch: answer(503, { error: "upstream_unavailable" }) }), "unavailable");
    expectFallback(await runReview(source(), { fetch: answer(500, "<html>") }), "unavailable");
    expect(fallbackFor(502, "invalid_output")).toBe("invalid_output");
  });

  it("the browser re-checks the answer: a bad envelope or an unknown unit id is not used", async () => {
    const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    expectFallback(await runReview(source(), { fetch: ok({ review: goodReview() }) }), "invalid_output");
    const r = goodReview();
    const wrongId = { ...r, items: [{ ...r.items[0], units: ["S99"] }] };
    expectFallback(await runReview(source(), { fetch: ok({ review: wrongId, model: "m" }) }), "invalid_output");
  });

  it("network error and client timeout", async () => {
    const broken = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expectFallback(await runReview(source(), { fetch: broken }), "unavailable");
    const hang = ((_: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
    expectFallback(await runReview(source(), { fetch: hang, timeoutMs: 40 }), "timeout");
  });

  it("text that cannot be sent (a flood of one-word lines) is reviewed by the rules without a call", async () => {
    const f = vi.fn();
    const flood = Array.from({ length: 1500 }, () => "ok.").join("\n");
    const run = await runReview(source(flood), { fetch: f as unknown as typeof fetch });
    expect(run.outcome.mode).toBe("rules");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("runReview: local-only mode and cancelling", () => {
  it("local-only: nothing is sent and the notice says so", async () => {
    const f = vi.fn();
    const run = await runReview(source(), { localOnly: true, fetch: f as unknown as typeof fetch });
    expect(f).not.toHaveBeenCalled();
    expect(run.masking).toBeNull();
    expect(run.outcome).toMatchObject({ mode: "rules", notice: LOCAL_ONLY_NOTICE, fallback: "local_only" });
  });

  it("cancelling rejects instead of showing a fallback", async () => {
    const ctrl = new AbortController();
    const hang = ((_: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
    const p = runReview(source(), { fetch: hang, signal: ctrl.signal });
    ctrl.abort(new Error("edited"));
    await expect(p).rejects.toThrow("edited");
  });

  it("calls the relative API path only", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 503 }));
    await runReview(source(), { fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledWith(REVIEW_API_PATH, expect.objectContaining({ method: "POST" }));
  });
});

describe("latency budget (plan 7.4: under 15 s from paste to copyable questions)", () => {
  it("server deadline < browser timeout < target, with room for the local review", async () => {
    const { REVIEW_DEADLINE_MS, MIN_RETRY_MS } = await import("../../server/review");
    const { CLIENT_TIMEOUT_MS, PASTE_TO_QUESTIONS_TARGET_MS } = await import("../review");
    expect(REVIEW_DEADLINE_MS).toBeLessThan(CLIENT_TIMEOUT_MS);
    expect(CLIENT_TIMEOUT_MS + 1_500).toBeLessThanOrEqual(PASTE_TO_QUESTIONS_TARGET_MS);
    expect(MIN_RETRY_MS).toBeLessThan(REVIEW_DEADLINE_MS / 2);
  });
});
