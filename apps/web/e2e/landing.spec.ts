import { expect, test } from "@playwright/test";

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
