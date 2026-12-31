import { expect, test } from "@playwright/test";
import { BAKERY, mockApi, open, reviewSample, watchCsp } from "./support";

test.describe("paste → review → questions", () => {
  test("a sample becomes a labelled review, a draft brief, a checklist and at most six questions", async ({ page }) => {
    await mockApi(page, { kind: "unconfigured" });
    await open(page);
    await reviewSample(page);

    // Plan rule: a hedged wish is never Confirmed, an exclusion is Out of scope.
    const ordering = page.locator("[data-point]").filter({ hasText: /online ordering/iu }).first();
    await expect(ordering).toHaveAttribute("data-label", "unclear");
    await expect(page.locator("[data-point][data-label='out_of_scope']").filter({ hasText: /blog/iu })).toHaveCount(1);

    await page.getByRole("tab", { name: "Brief" }).click();
    await expect(page.getByText("Draft, not yet confirmed by client")).toBeVisible();

    await page.getByRole("tab", { name: "Checklist" }).click();
    await expect(page.getByRole("tabpanel")).toContainText("To be confirmed");

    await page.getByRole("tab", { name: /^Questions/u }).click();
    const tab = await page.getByRole("tab", { name: /^Questions/u }).innerText();
    const n = Number(/(\d+)/u.exec(tab)?.[1] ?? "0");
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(6);
  });

  test("metric 5: copyable questions in under 15 s even when the AI never answers", async ({ page }) => {
    test.setTimeout(40_000);
    await mockApi(page, { kind: "hang" });
    await open(page);
    await page.getByRole("button", { name: BAKERY }).click();
    const t0 = Date.now();
    await page.getByRole("button", { name: "Review request" }).click();
    await expect(page.getByRole("tablist")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("tab", { name: /^Questions/u }).click();
    await page.getByRole("button", { name: "Copy questions" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const elapsed = Date.now() - t0;
    test.info().annotations.push({ type: "metric 5 (worst case, AI hangs)", description: `${elapsed} ms` });
    expect(elapsed).toBeLessThan(15_000);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^1\./mu);
    expect(copied).not.toMatch(/Starbucks site\./u); // questions, not the request
  });

  test("an AI that over-claims is corrected by the check: a hedged item it calls Confirmed is not shown as Confirmed", async ({ page }) => {
    await mockApi(page, {
      kind: "model",
      review: (units) => {
        const unit = (re: RegExp) => units.find((u) => re.test(u.text))?.id ?? "S1";
        return {
          projectType: "website",
          items: [
            { topic: "deliverable", value: "Bakery website", label: "confirmed", units: [unit(/website/iu)], phrase: "simple website for our bakery", reason: "" },
            { topic: "feature", value: "Online ordering", label: "confirmed", units: [unit(/online ordering/iu)], phrase: "online ordering", reason: "" },
            { topic: "feature", value: "Payments via Paytm", label: "confirmed", units: [unit(/website/iu)], phrase: "payments via Paytm", reason: "" },
          ],
          vagueTerms: [],
        };
      },
    });
    await open(page);
    await reviewSample(page);
    await expect(page.locator("[data-point]").filter({ hasText: /online ordering/iu }).first()).not.toHaveAttribute("data-label", "confirmed");
    await expect(page.locator("[data-point]").filter({ hasText: /Paytm/u })).toHaveCount(0);
    await expect(page.locator("[data-point][data-label='confirmed']").filter({ hasText: /Bakery website/iu })).toHaveCount(1);
  });

  test("private details are masked before anything is sent", async ({ page }) => {
    const sent = await mockApi(page, { kind: "unconfigured" });
    await open(page);
    await reviewSample(page, "Saree shop");
    expect(sent.length).toBeGreaterThan(0);
    const body = sent.map((r) => r.postData() ?? "").join("\n");
    expect(body).not.toContain("98480");
    expect(body).toContain("[PHONE-1]");
  });

  test("local-only sends nothing", async ({ page }) => {
    const sent = await mockApi(page, { kind: "unconfigured" });
    await open(page);
    await page.getByRole("switch", { name: /Local-only/u }).click();
    await reviewSample(page);
    expect(sent).toHaveLength(0);
    await expect(page.getByText(/Local-only/u).first()).toBeVisible();
  });

  test("text with no project request says so and invents nothing", async ({ page }) => {
    await mockApi(page, { kind: "unconfigured" });
    await open(page);
    await page.getByRole("textbox").first().fill("Thanks for the call yesterday, talk soon.");
    await page.getByRole("button", { name: "Review request" }).click();
    await expect(page.getByRole("heading", { name: "No project request found" })).toBeVisible({ timeout: 20_000 });
  });
});

test.describe("client reply round", () => {
  test("numbered answers settle only what they address, and the reply can be removed", async ({ page }) => {
    await mockApi(page, { kind: "unconfigured" });
    await open(page);
    await reviewSample(page);
    await page.getByRole("tab", { name: /^Questions/u }).click();
    await page.getByRole("button", { name: "Paste the client's reply" }).click();
    await page
      .getByLabel("The client's reply")
      .fill("Hi, thanks!\n1. Phone, WhatsApp and the map. Opening hours too.\n2. That is the live date, we open the new counter that day.\n3. I will send the menu and prices myself. It changes every season.\n4. Not sure yet, will tell you.\n5. Budget is ₹25,000. We already have a domain on GoDaddy.\n6. Yes, we have a logo.\nRegards,\nRavi");
    await page.getByRole("button", { name: "Match answers" }).click();
    await expect(page.getByRole("button", { name: "Remove reply" })).toBeVisible();

    await page.getByRole("tab", { name: "Review" }).click();
    await expect(page.locator("[data-point]").filter({ hasText: /25,000/u }).first()).toHaveAttribute("data-label", "confirmed");

    await page.reload();
    await page.getByRole("tab", { name: /^Questions/u }).click();
    await page.getByRole("button", { name: "Remove reply" }).click();
    await expect(page.getByRole("tab", { name: "Questions · 6" })).toBeVisible();
  });
});

test.describe("security headers and policy", () => {
  test("the built page carries the strict CSP and loads with no violation", async ({ page }) => {
    const violations = await watchCsp(page);
    await mockApi(page, { kind: "unconfigured" });
    await open(page);
    const csp = await page.locator("meta[http-equiv='Content-Security-Policy']").getAttribute("content");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/u);
    expect(csp).toContain("object-src 'none'");
    await reviewSample(page);
    for (const t of ["Brief", "Checklist"]) await page.getByRole("tab", { name: t }).click();
    expect(violations).toEqual([]);
  });
});

test.describe("resilience", () => {
  test("a corrupted saved draft does not break the app", async ({ page }) => {
    await mockApi(page, { kind: "unconfigured" });
    await page.goto("/");
    await page.evaluate(() => localStorage.setItem("briefready:draft:v1", '{"version":1,"text":42,"review":"<script>'));
    await page.reload();
    await expect(page.getByRole("button", { name: "Review request" })).toBeVisible();
    await expect(page.getByText("This screen stopped working")).toHaveCount(0);
  });

  test("favicon and robots.txt are served", async ({ request }) => {
    expect((await request.get("/favicon.svg")).status()).toBe(200);
    expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /api/");
  });
});
