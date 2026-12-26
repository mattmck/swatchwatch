import { expect, test } from "@playwright/test";

const TOKEN = "a".repeat(43);

for (const [name, path, api] of [
  ["wishlist", "/w/", "**/api/wishlist/*"],
  ["look", "/l/", "**/api/look/*"],
] as const) {
  test(`a ${name} link that is gone says so, without "Try again" or an offer to sign up`, async ({ page }) => {
    await page.route(api, (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
    await page.goto(`${path}?token=${TOKEN}`);
    await expect(page.getByText(/unavailable/)).toBeVisible();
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

test("a link preview names the page and never holds the link's token", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto(`/w/?token=${TOKEN}`);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "A shared nail polish wishlist");
  await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
  expect(await page.locator("head").innerHTML()).not.toContain(`content="${TOKEN}`);
});
