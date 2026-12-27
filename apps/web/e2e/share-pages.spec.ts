import { expect, test } from "@playwright/test";

const TOKEN = "a".repeat(43);

for (const [name, path, api] of [
  ["wishlist", "/w/", "**/api/shared-wishlist"],
  ["look", "/l/", "**/api/shared-look"],
] as const) {
  test(`a ${name} link that is gone says so, without "Try again" or an offer to sign up`, async ({ page }) => {
    await page.route(api, (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
    await page.goto(`${path}?token=${TOKEN}`);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(page.getByText("to try it, you need an invitation", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "See what it does" })).toHaveAttribute("href", "/");
  });

  test(`a ${name} that fails to load can be tried again`, async ({ page }) => {
    let calls = 0;
    await page.route(api, (route) => {
      calls += 1;
      return route.fulfill({ status: 500, json: { error: "down" } });
    });
    await page.goto(`${path}?token=${TOKEN}`);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => calls).toBe(2);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
}

for (const [path, title] of [
  ["/w/", "A shared nail polish wishlist"],
  ["/l/", "A shared nail look"],
] as const) {
  test(`the link preview of ${path} names the page and never holds the link's token`, async ({ page }) => {
    await page.route("**/api/**", (route) => route.fulfill({ status: 404, json: {} }));
    await page.goto(`${path}?token=${TOKEN}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
    const values = await page
      .locator("head meta[content], head link[href]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("content") ?? node.getAttribute("href")));
    expect(values.length).toBeGreaterThan(5);
    expect(values.filter((value) => value?.includes(TOKEN))).toEqual([]);
  });
}

test("a shared wishlist paints each polish and says its color in words", async ({ page }) => {
  await page.route("**/api/shared-wishlist", (route) =>
    route.fulfill({
      json: {
        displayName: "Sam",
        items: [
          { brand: "OPI", name: "Big Apple Red", hex: "#C40D24", finishes: ["glitter"], estimated: false, topper: false, imageUrl: null },
          { brand: "Revlon", name: "Mirage", hex: "#708090", finishes: ["creme"], estimated: true, topper: false, imageUrl: null },
          { brand: "Seche", name: "Clear Sparks", hex: "#EEEEEE", finishes: ["glitter"], estimated: false, topper: true, imageUrl: null },
          { brand: "Zoya", name: "Unlisted", hex: null, finishes: [], estimated: false, topper: false, imageUrl: null },
        ],
      },
    }),
  );
  await page.goto(`/w/?token=${TOKEN}`);
  const items = page.getByRole("main").getByRole("listitem");
  await expect(items).toHaveText([
    /Big Apple Red.*OPI.*Red/,
    /Mirage.*Revlon.*guessed from the name/,
    /Clear Sparks.*Seche.*Topper, no color of its own/,
    /Unlisted.*Zoya.*Color not known/,
  ]);
  await expect(items.first().locator('[data-paint="glitter"]')).toBeVisible();
  // As in the app: a guess has a dashed edge, a topper has glitter and no color.
  await expect(page.getByRole("main").locator("[data-estimated]")).toHaveCount(1);
  expect(await items.nth(2).locator("[data-paint]").getAttribute("style")).toBeNull();
});

test("a shared look paints a guessed color and a topper as the app does, and a loose color as a dot", async ({ page }) => {
  const step = { finishes: ["creme"], estimated: false, topper: false, imageUrl: null };
  await page.route("**/api/shared-look", (route) =>
    route.fulfill({
      json: {
        displayName: "Sam",
        templateId: "glazed-donut",
        vibe: { occasion: "date", mood: "soft", finish: null },
        steps: [
          { ...step, role: "base", brand: "Revlon", name: "Mirage", hex: "#708090", estimated: true },
          { ...step, role: "topper", brand: "Seche", name: "Clear Sparks", hex: "#EEEEEE", topper: true },
          { ...step, role: "accent", brand: null, name: null, hex: "#C40D24", finishes: [] },
        ],
      },
    }),
  );
  await page.goto(`/l/?token=${TOKEN}`);
  const items = page.getByRole("region", { name: "Polishes" }).getByRole("listitem");
  await expect(items).toHaveText([/Mirage.*guessed from the name/, /Clear Sparks.*Topper, no color of its own/, /Any .*red shade/]);
  await expect(items.nth(0).locator("[data-estimated]")).toHaveCount(1);
  expect(await items.nth(1).locator("[data-paint]").getAttribute("style")).toBeNull();
  await expect(items.nth(2).locator(".polish-tip")).toHaveCount(0);
});
