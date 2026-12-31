import { expect, type Page, type Request } from "@playwright/test";

export const BAKERY = "Bakery website";

/** How `/api/review` answers in a test. */
export type ApiMode =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "hang" }
  | { readonly kind: "model"; readonly review: (units: readonly { id: string; text: string }[]) => unknown };

/** Answer `/api/review` and record every body the browser sent. */
export async function mockApi(page: Page, mode: ApiMode): Promise<Request[]> {
  const sent: Request[] = [];
  await page.route("**/api/review", async (route) => {
    sent.push(route.request());
    if (mode.kind === "hang") return; // never answers: the browser's own deadline has to fire
    if (mode.kind === "unconfigured") {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "ai_unconfigured" }) });
      return;
    }
    const units = (route.request().postDataJSON() as { units: { id: string; text: string }[] }).units;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ review: mode.review(units), model: "test/mock-model" }) });
  });
  return sent;
}

/** Fresh start: no saved session, no AI consent remembered. */
export async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole("textbox").first()).toBeVisible();
}

export async function reviewSample(page: Page, sample = BAKERY): Promise<void> {
  await page.getByRole("button", { name: sample }).click();
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("tablist")).toBeVisible({ timeout: 20_000 });
}

/** Collect CSP violations reported by the page itself. */
export async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to (?:load|apply|execute|connect)/iu.test(m.text())) violations.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`Refused to load (CSP): ${e.violatedDirective} ${e.blockedURI}`));
  });
  return violations;
}
