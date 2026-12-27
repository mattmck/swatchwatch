import { expect, test } from "@playwright/test";

/** The server flags and the person's features come in one `GET /api/config/flags` per page load (#1014). */

for (const kept of [false, true]) {
  test(`one request per page load, ${kept ? "with the last answer kept" : "on a first visit"}`, async ({ page }) => {
    for (const path of ["/polishes/looks/", "/polishes/?status=wishlist", "/rapid-add/", "/dashboard/"]) {
      let requests = 0;
      await page.goto(kept ? path : "about:blank");
      if (kept) await page.waitForLoadState("networkidle").catch(() => {});
      const count = (request: { method(): string; url(): string }) => {
        if (request.method() === "GET" && request.url().endsWith("/config/flags")) requests += 1;
      };
      page.on("request", count);
      const answered = page.waitForResponse((response) => response.url().endsWith("/config/flags") && response.request().method() === "GET");
      await page.goto(path);
      await answered;
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // Longer than any page takes to ask, shorter than the 15 seconds after which it is asked again.
      await page.waitForTimeout(3_000);
      expect(requests, path).toBe(1);
      page.off("request", count);
      if (!kept) await page.evaluate(() => localStorage.clear());
    }
  });
}

test("going on to a page that needs the server flags does not ask again", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  await page.goto("/dashboard/");
  await expect(nav.getByRole("link", { name: "Looks", exact: true })).toBeVisible();
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/config/flags")) requests += 1;
  });
  await nav.getByRole("link", { name: "Rapid Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeEnabled();
  expect(requests).toBe(0);
});
