import { expect, test } from "@playwright/test";

test("fails on purpose, to show the merged report", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not this headline", { timeout: 2_000 });
});
