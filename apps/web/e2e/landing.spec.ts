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
    await expect(page.getByRole("img", { name: /color chart/i }).locator("[data-paint]")).toHaveCount(150);
  });
});

for (const [name, stats, line] of [
  ["a full catalog", { brands: 129, shades: 14487, colors: COLORS }, "The catalog has 120+ brands and 14,000+ polishes so far."],
  ["a nearly empty catalog", { brands: 3, shades: 12, colors: COLORS.slice(0, 12) }, null],
  ["an empty catalog", { brands: 0, shades: 0, colors: [] }, null],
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
    const tips = () => chart.locator("[data-paint]").evaluateAll((all) => all.map((tip) => (tip as HTMLElement).style.getPropertyValue("--paint")));
    // Whole before the API answers: 150 painted tips, none bare.
    expect(await tips()).toHaveLength(150);
    const next = page.getByRole("heading", { name: "Rapid Add by photo" });
    const before = await next.boundingBox();
    const answered = page.waitForResponse("**/api/catalog/stats");
    release();
    await (await answered).finished();
    // Two frames: whatever the answer changes has been drawn.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const shown = await tips();
    expect(shown).toHaveLength(150);
    for (const { hex } of stats?.colors ?? []) expect(shown).toContain(hex);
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

test("the legal pages are not fetched ahead, and their links are 44 px (#1042)", async ({ page }) => {
  const ahead: string[] = [];
  page.on("request", (request) => {
    if (/\/(privacy|terms)\//.test(request.url())) ahead.push(request.url());
  });
  await page.goto("/");
  const links = page.getByRole("navigation", { name: "Legal" }).getByRole("link");
  await links.last().scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle");
  expect(ahead).toEqual([]);
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await links.first().click();
  await expect(page).toHaveURL(/\/privacy\/?$/);
});
