/**
 * End-to-end tests against the production build (`vite build` + `vite preview`), so the strict
 * Content-Security-Policy, the hashed assets and the real bundle are what is tested.
 * `/api/review` is answered by each test (see e2e/support.ts): the browser flow is tested on its
 * own, with no key and no network.
 *
 * E2E_BASE_URL=https://… runs everything against a deployment instead, plus e2e/live.spec.ts
 * (response headers and the function's error codes, which only exist there).
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
/** Set to run the same suite against a deployment, e.g. E2E_BASE_URL=https://briefready.vercel.app */
const LIVE = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: LIVE ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    permissions: ["clipboard-read", "clipboard-write"],
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/u },
  ],
  ...(LIVE ? {} : { webServer: {
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  } }),
});
