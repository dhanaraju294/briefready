import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockApi, open, reviewSample } from "./support";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoViolations(page: Page, scene: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect(summary, `axe on ${scene}`).toEqual([]);
}

/** The page never scrolls sideways: everything fits the viewport. */
async function expectNoSideScroll(page: Page): Promise<void> {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll).toBeLessThanOrEqual(width);
}

test("axe: paste screen, review, brief, checklist, questions and the reply form @mobile", async ({ page }) => {
  await mockApi(page, { kind: "unconfigured" });
  await open(page);
  await expectNoViolations(page, "paste");
  await expectNoSideScroll(page);

  await reviewSample(page);
  await expectNoViolations(page, "review");
  await expectNoSideScroll(page);

  for (const t of ["Brief", "Checklist"]) {
    await page.getByRole("tab", { name: t }).click();
    await expectNoViolations(page, t);
    await expectNoSideScroll(page);
  }
  await page.getByRole("tab", { name: /^Questions/u }).click();
  await expectNoViolations(page, "questions");
  await page.getByRole("button", { name: "Paste the client's reply" }).click();
  await expectNoViolations(page, "reply form");
  await expectNoSideScroll(page);
});

test("keyboard only: pick a sample and review it without a mouse", async ({ page }) => {
  await mockApi(page, { kind: "unconfigured" });
  await open(page);
  await page.getByRole("button", { name: "Bakery website" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Review request" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tablist")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Review" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
});
