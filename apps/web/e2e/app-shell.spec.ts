import { expect, test } from "@playwright/test";

/** The signed-in pages at phone width (375 px): the navigation is readable and nothing is cut off. */

const PAGES = ["/dashboard/", "/polishes/", "/polishes/new/", "/polishes/import/", "/polishes/search/"];

// Which places there are, and those behind "More": `phone-nav.spec.ts`.
test("the phone navigation names its pages and has 44 px targets", async ({ page }) => {
  await page.goto("/polishes/");
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  for (const name of ["Dashboard", "Polishes", "Rapid Add"]) {
    const link = nav.getByRole("link", { name, exact: true });
    await expect(link).toBeInViewport({ ratio: 1 });
    const box = await link.boundingBox();
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44);
  }
  await expect(nav.getByRole("link", { name: "Polishes", exact: true })).toHaveAttribute("aria-current", "page");
});

test("the header and the navigation stay in view on a long page", async ({ page }) => {
  await page.goto("/polishes/");
  await expect(page.getByTestId("polish-card").first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByRole("link", { name: "Rapid Add", exact: true }).filter({ visible: true })).toBeInViewport();
  await expect(page.getByRole("button", { name: /^Account menu/ })).toBeInViewport();
});

for (const path of PAGES) {
  test(`${path} does not scroll sideways`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(375);
  });
}

test("the account menu changes the theme, and a reload keeps it without a flash", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/dashboard/");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { themeChanges: string[] }).themeChanges = seen;
    new MutationObserver(() => seen.push(document.documentElement.className)).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ["class"],
    });
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  const changes = await page.evaluate(() => (window as unknown as { themeChanges: string[] }).themeChanges);
  // The observer sees every element's class changes; none may have been <html> losing `dark`.
  expect(changes.every((className) => className.includes("dark"))).toBe(true);
});

test("the navigation's names never run into each other, with the Admin link too", async ({ page }) => {
  await page.goto("/polishes/new/");
  // The fifth place is a link, or "More" once the features that need it are known.
  const places = page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).locator("a, button");
  await expect(places).toHaveCount(5);
  const boxes = await places.evaluateAll((nodes) => nodes.map((node) => ({ name: node.textContent, clipped: node.scrollWidth > node.clientWidth })));
  expect(boxes.filter((box) => box.clipped)).toEqual([]);
});
