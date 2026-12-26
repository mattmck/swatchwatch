import { expect, test } from "@playwright/test";

/** `/polishes/detail` at phone width, with the polish answered here. */
const catalogPolish = {
  id: "7",
  shadeId: "7",
  brand: "OPI",
  name: "Big Apple Red",
  color: "Big Apple Red",
  colorFamily: "red",
  vendorHex: "#C2185B",
  finishes: ["creme"],
  status: null,
  sourceImageUrls: Array.from({ length: 9 }, (_, i) => `http://localhost:1/${i}.jpg`),
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

test("a catalog polish can be added from its own page", async ({ page }) => {
  const updates: unknown[] = [];
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ json: { shadeId: "7", dupes: [], dupeCount: 0 } }));
  await page.route("**/api/polishes/7", (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: catalogPolish });
    updates.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...catalogPolish, status: "owned", quantity: 1 } });
  });
  await page.goto("/polishes/detail/?id=7");
  const main = page.getByRole("main");
  await expect(main.getByText("Not added")).toBeVisible();
  // Nothing to remove, no bottles and no rating while it is not on the user's list.
  await expect(main.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(main.getByText("Bottles")).toHaveCount(0);

  await expect(main.getByRole("link", { name: /picture/ })).toHaveCount(6);
  await main.getByRole("button", { name: "Show all 9 pictures" }).click();
  await expect(main.getByRole("link", { name: /picture/ })).toHaveCount(9);

  await main.getByRole("button", { name: "Add to collection" }).click();
  await expect(main.getByText("Owned", { exact: true })).toBeVisible();
  expect(updates).toEqual([{ quantity: 1, status: "owned" }]);
  await expect(main.getByRole("button", { name: "Add to collection" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Remove" })).toBeVisible();
});
