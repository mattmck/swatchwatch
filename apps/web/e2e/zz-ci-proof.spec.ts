import { expect, test } from "@playwright/test";

test("fails on purpose, to show what CI does with one failure (#1097)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("This text is not on the page")).toBeVisible({ timeout: 2_000 });
});
