/**
 * Score a real model on the frozen test set, through the exact production path:
 * browser service (masking, deadline, schema check, fallback) → server handler (rate limit,
 * OpenRouter call, retry) → verifier. Nothing is mocked except the network hop between the two.
 *
 *   OPENROUTER_API_KEY=… [OPENROUTER_MODEL=…] npm run eval:live
 *
 * Writes eval/results/live-<model>.json. Hard asserts: metrics 1 and 2 (no unverified or trap
 * Confirmed), whatever the model says. Recall, vague terms, fallbacks and latency are reported
 * so candidate models can be compared on the plan's metrics and the cheapest passing one chosen.
 * Skipped unless BRIEFREADY_LIVE_EVAL=1 and a key are set: it costs money and needs the network.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/server/rateLimit";
import { DEFAULT_MODEL } from "../src/server/openrouter";
import { handleReview } from "../src/server/review";
import { CLIENT_TIMEOUT_MS, runReview } from "../src/service/review";
import { reviseOutcome, scoreReview, trapsConfirmed, unverifiedConfirmed, type CaseResult } from "./evaluate";
import { TESTSET } from "./testset";

const KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || DEFAULT_MODEL;
const ON = process.env.BRIEFREADY_LIVE_EVAL === "1" && !!KEY;

type Row = Omit<CaseResult, "unverified" | "trapsConfirmed"> & {
  readonly mode: string;
  readonly fallback: string | null;
  readonly ms: number;
  readonly unverified: string[];
  readonly trapsConfirmed: string[];
};

describe.runIf(ON)(`live model on the test set (${MODEL})`, () => {
  it("scores every request through the production path", { timeout: TESTSET.length * 30_000 }, async () => {
    const limiter = new RateLimiter({ perIp: { burst: 100, perMinute: 100 }, global: { burst: 100, perMinute: 100 }, maxKeys: 10 });
    const viaHandler: typeof fetch = (input, init) =>
      handleReview(new Request(new URL(String(input), "http://localhost"), init), { apiKey: KEY, model: MODEL, limiter });

    const rows: Row[] = [];
    for (const t of TESTSET) {
      const t0 = performance.now();
      const run = await runReview({ id: t.id, text: t.text, kind: "request" }, { fetch: viaHandler, timeoutMs: CLIENT_TIMEOUT_MS });
      const ms = Math.round(performance.now() - t0);
      const r = reviseOutcome(run.analysis, run.outcome);
      rows.push({
        ...scoreReview(t, run.analysis, r),
        mode: run.outcome.mode,
        fallback: run.outcome.fallback,
        ms,
        unverified: unverifiedConfirmed(r, run.analysis),
        trapsConfirmed: trapsConfirmed(r, t),
      });
    }

    const ai = rows.filter((x) => x.mode === "ai");
    const sum = (f: (x: Row) => number) => rows.reduce((n, x) => n + f(x), 0);
    const summary = {
      model: MODEL,
      date: new Date().toISOString(),
      cases: rows.length,
      answeredByModel: ai.length,
      fallbacks: rows.filter((x) => x.mode !== "ai").map((x) => `${x.id}: ${x.fallback}`),
      confirmedUnverified: sum((x) => x.unverified.length),
      trapsConfirmed: sum((x) => x.trapsConfirmed.length),
      missingMissed: sum((x) => x.missingMissed.length),
      vagueFound: `${sum((x) => x.vagueFound.length)} / ${sum((x) => x.vagueFound.length + x.vagueMissed.length)}`,
      itemsFound: `${sum((x) => x.itemsFound)} / ${sum((x) => x.itemsTotal)}`,
      msMedian: [...rows.map((x) => x.ms)].sort((a, b) => a - b)[Math.floor(rows.length / 2)],
      msMax: Math.max(...rows.map((x) => x.ms)),
    };
    const slug = MODEL.replace(/[^a-z0-9]+/giu, "-");
    writeFileSync(new URL(`./results/live-${slug}.json`, import.meta.url), `${JSON.stringify({ summary, cases: rows }, null, 2)}\n`);
    console.log(JSON.stringify(summary, null, 2));

    expect(summary.confirmedUnverified).toBe(0);
    expect(summary.trapsConfirmed).toBe(0);
    expect(summary.msMax).toBeLessThan(15_000);
  });
});
