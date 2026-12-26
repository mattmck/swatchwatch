import { expect, test } from "@playwright/test";

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  /** The headline used to stay invisible until the scripts had run. */
  test("the landing page shows its headline and one action before any script runs", async ({ page }) => {
    await page.goto("/");
    const headline = page.getByRole("heading", { level: 1 });
    await expect(headline).toBeInViewport();
    const opacity = await headline.evaluate((element) => {
      let value = 1;
      for (let node: Element | null = element; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
      return value;
    });
    expect(opacity).toBe(1);
    await expect(page.getByRole("main").getByRole("link", { name: "Open App" }).first()).toBeInViewport();
  });
});

for (const [name, stats, line] of [
  ["a full catalog", { brands: 129, shades: 14487 }, "120+ brands · 14,000+ polishes so far"],
  ["a nearly empty catalog", { brands: 3, shades: 12 }, null],
  ["an API that is down", null, null],
] as const) {
  test(`catalog counts with ${name}: nothing on the page moves`, async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/catalog/stats", async (route) => {
      await held;
      await (stats ? route.fulfill({ json: stats }) : route.fulfill({ status: 500, json: { error: "down" } }));
    });
    await page.goto("/");
    const next = page.getByRole("heading", { name: "Rapid Add by photo" });
    const before = await next.boundingBox();
    const answered = page.waitForResponse("**/api/catalog/stats");
    release();
    await (await answered).finished();
    // Two frames: whatever the answer changes has been drawn.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    if (line) await expect(page.getByText(line)).toBeVisible();
    else await expect(page.getByText(/polishes so far/)).toHaveCount(0);
    expect(await next.boundingBox()).toEqual(before);
  });
}

test("features in development are marked as not in the beta", async ({ page }) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: /In the works.*not in the beta yet/ });
  await expect(strip.getByRole("listitem")).toHaveText([/iPhone app · In development/, /Gap Map · In development/, /Hands-free adding · Planned/]);
});
