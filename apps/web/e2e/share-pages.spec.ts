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

const EMAIL_TOKEN = "abc";
const UNSUBSCRIBE_API = "**/api/email/unsubscribe";
// A heading and a line under it.
const DONE = /Tips and news are off\.\s*You will still get important emails about your account\./;

test("opening an unsubscribe link changes nothing; the button sends the token in a header only", async ({ page }) => {
  const posts: { method: string; url: string; authorization: string | null }[] = [];
  await page.route(UNSUBSCRIBE_API, async (route) => {
    const request = route.request();
    if (request.method() !== "OPTIONS") {
      posts.push({ method: request.method(), url: request.url(), authorization: await request.headerValue("authorization") });
    }
    await route.fulfill({ json: { unsubscribed: true } });
  });
  await page.goto(`/unsubscribe/?token=${EMAIL_TOKEN}`);
  await expect(page.getByRole("heading", { name: "Stop tips and news?" })).toBeVisible();
  await expect(page.getByText("You will still get important emails about your account.")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  await page.waitForLoadState("networkidle");
  expect(posts).toEqual([]);

  await page.getByRole("button", { name: "Stop tips and news" }).click();
  await expect(page.getByRole("status")).toContainText(DONE);
  await expect(page.getByRole("button", { name: "Stop tips and news" })).toHaveCount(0);
  expect(posts).toEqual([
    { method: "POST", url: expect.stringMatching(/\/api\/email\/unsubscribe$/), authorization: `Share ${EMAIL_TOKEN}` },
  ]);
});

for (const [name, path] of [
  ["an unknown token", `/unsubscribe/?token=${EMAIL_TOKEN}`],
  ["no token", "/unsubscribe/"],
] as const) {
  test(`an unsubscribe link with ${name} no longer works and points to the account page`, async ({ page }) => {
    let posts = 0;
    await page.route(UNSUBSCRIBE_API, (route) => {
      if (route.request().method() !== "OPTIONS") posts += 1;
      return route.fulfill({ status: 404, json: { error: "Unknown link", code: "unknown_token" } });
    });
    await page.goto(path);
    if (path.includes("token")) await page.getByRole("button", { name: "Stop tips and news" }).click();
    await expect(page.getByRole("status")).toContainText("This link no longer works");
    await expect(page.getByRole("status").getByRole("link", { name: "Account page" })).toHaveAttribute("href", "/account/");
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(posts).toBe(path.includes("token") ? 1 : 0);
  });
}

test("an unsubscribe that does not reach the server can be tried again", async ({ page }) => {
  let posts = 0;
  await page.route(UNSUBSCRIBE_API, (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ json: {} });
    posts += 1;
    return posts === 1 ? route.abort("failed") : route.fulfill({ json: { unsubscribed: true } });
  });
  await page.goto(`/unsubscribe/?token=${EMAIL_TOKEN}`);
  await page.getByRole("button", { name: "Stop tips and news" }).click();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status")).toContainText(DONE);
  expect(posts).toBe(2);
});

test("a 404 that is not about the token, as from an API not yet deployed, can be tried again", async ({ page }) => {
  await page.route(UNSUBSCRIBE_API, (route) =>
    route.request().method() === "OPTIONS" ? route.fulfill({ json: {} }) : route.fulfill({ status: 404, body: "" }),
  );
  await page.goto(`/unsubscribe/?token=${EMAIL_TOKEN}`);
  await page.getByRole("button", { name: "Stop tips and news" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByText("This link no longer works")).toHaveCount(0);
});
