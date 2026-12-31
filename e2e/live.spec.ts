/**
 * Checks that only make sense on a deployment (Vercel headers and the real function).
 * Run with: E2E_BASE_URL=https://<your-app>.vercel.app npm run e2e -- e2e/live.spec.ts
 */
import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to check a deployment");

test("security headers are served on the page", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  const csp = h["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/u);
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("no-referrer");
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
});

test("the review function answers with its documented error codes", async ({ request }) => {
  expect((await request.get("/api/review")).status()).toBe(405);
  const bad = await request.post("/api/review", { data: { units: [] } });
  expect(bad.status()).toBe(400);
  expect(await bad.json()).toEqual({ error: "bad_request" });
});

test("one real review: 200 with a model name, or 503 when no key is set", async ({ request }) => {
  const res = await request.post("/api/review", { data: { units: [{ id: "S1", text: "We need a website for our bakery with home, menu and contact pages." }] } });
  expect([200, 503]).toContain(res.status());
  const body = (await res.json()) as { model?: string; error?: string };
  if (res.status() === 200) expect(body.model).toBeTruthy();
  else expect(body.error).toBe("ai_unconfigured");
});
