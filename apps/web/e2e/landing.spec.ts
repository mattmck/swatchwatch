import { expect, test } from "@playwright/test";

/** 150 colors around the wheel: enough to fill the chart. */
const COLORS = Array.from({ length: 150 }, (_, index) => {
  const channel = (shift: number) => Math.round(128 + 110 * Math.cos(((index * 360) / 150 - shift) * (Math.PI / 180)));
  return { hex: `#${[0, 120, 240].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`, finishes: ["creme"] };
});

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
  ["a full catalog", { brands: 129, shades: 14487, colors: COLORS }, "The catalog has 120+ brands and 14,000+ polishes so far."],
  ["a nearly empty catalog", { brands: 3, shades: 12, colors: COLORS.slice(0, 12) }, null],
  ["an API that is down", null, null],
] as const) {
  test(`color chart and counts with ${name}: nothing on the page moves`, async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/catalog/stats", async (route) => {
      await held;
      await (stats ? route.fulfill({ json: stats }) : route.fulfill({ status: 500, json: { error: "down" } }));
    });
    await page.goto("/");
    const chart = page.getByRole("img", { name: /color chart/i });
    await expect(chart).toHaveCount(0);
    const next = page.getByRole("heading", { name: "Rapid Add by photo" });
    const before = await next.boundingBox();
    const answered = page.waitForResponse("**/api/catalog/stats");
    release();
    await (await answered).finished();
    // Two frames: whatever the answer changes has been drawn.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(chart).toHaveCount(stats ? 1 : 0);
    await expect(chart.locator("[data-paint]")).toHaveCount(stats ? stats.colors.length : 0);
    if (line) await expect(page.getByText(line)).toBeVisible();
    else await expect(page.getByText(/polishes so far/)).toHaveCount(0);
    expect(await next.boundingBox()).toEqual(before);
  });
}

test("features in development are marked as not in the beta", async ({ page }) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: /In the works.*not in the beta yet/i });
  await expect(strip.getByRole("listitem")).toHaveText([/iPhone app.*In development/, /Gap Map.*In development/, /Hands-free adding.*Planned/]);
});

test("picking a polish shows the ones that go with it", async ({ page }) => {
  await page.route("**/api/catalog/stats", (route) => route.fulfill({ json: { brands: 129, shades: 14487, colors: COLORS } }));
  await page.goto("/");
  const section = page.getByRole("region", { name: "See which colors go together" });
  const picks = section.getByRole("group", { name: "Pick a polish" }).getByRole("button");
  await expect(picks).toHaveCount(10);
  const matches = () => section.locator("dd [data-paint]").evaluateAll((tips) => tips.map((tip) => (tip as HTMLElement).style.getPropertyValue("--paint")));
  const first = await matches();
  expect(first).toHaveLength(12);
  await picks.nth(4).click();
  await expect(picks.nth(4)).toHaveAttribute("aria-pressed", "true");
  expect(await matches()).not.toEqual(first);
});

test("a small catalog has no colors to match, so that part is left out", async ({ page }) => {
  await page.route("**/api/catalog/stats", (route) => route.fulfill({ json: { brands: 3, shades: 12, colors: COLORS.slice(0, 12) } }));
  await page.goto("/");
  await expect(page.getByRole("img", { name: /color chart/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: "See which colors go together" })).toHaveCount(0);
});
