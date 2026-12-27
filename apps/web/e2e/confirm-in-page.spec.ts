import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/**
 * Questions before something is deleted or turned off are asked in the page. `window.confirm` is
 * answered "no" here without a word, as an embedded browser pane does.
 */
async function start(page: Page) {
  await page.addInitScript(() => {
    window.confirm = () => false;
  });
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
}

test("removing a polish asks first; Cancel keeps it", async ({ page }) => {
  await start(page);
  const deleted: string[] = [];
  const polish = {
    id: "7", shadeId: "7", inventoryItemId: "70", brand: "OPI", name: "Big Apple Red", color: "Big Apple Red", vendorHex: "#C2185B",
    finishes: ["creme"], status: "owned", quantity: 1, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  };
  await page.route("**/api/polishes/7", (route) => {
    if (route.request().method() === "DELETE") {
      deleted.push(route.request().url());
      return route.fulfill({ json: { message: "Deleted" } });
    }
    return route.fulfill({ json: polish });
  });
  await page.goto("/polishes/detail/?id=7");
  const question = page.getByRole("dialog");
  const remove = page.getByRole("main").getByRole("button", { name: "Remove", exact: true });
  await remove.click();
  await expect(question).toContainText("Remove OPI Big Apple Red?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect(deleted).toEqual([]);

  await remove.click();
  await question.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Polish removed")).toBeVisible();
  expect(deleted).toHaveLength(1);
});

test("turning off the wishlist link asks first", async ({ page }) => {
  await start(page);
  const methods: string[] = [];
  const token = "a".repeat(43);
  const on = {
    enabled: true, token, path: `/w/?token=${token}`, displayName: "Sam", wishlistCount: 1, hiddenCount: 0,
    createdAt: "2026-12-01T00:00:00.000Z", rotatedAt: "2026-12-01T00:00:00.000Z",
  };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 25 } }));
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({ json: { flags: { shareableWishlist: true, shareableLooks: false, bottleCapture: false } } })
  );
  await page.route("**/api/wishlist-share", (route) => {
    methods.push(route.request().method());
    const off = { ...on, enabled: false, token: null, path: null };
    return route.fulfill({ json: route.request().method() === "DELETE" ? off : on });
  });
  await page.goto("/polishes/?status=wishlist");
  await page.getByRole("button", { name: /^Link is on/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn off link" }).click();
  const question = page.getByRole("dialog").getByRole("group", { name: "Turn off link" });
  await expect(question).toContainText("It stops working right away");
  expect(methods).not.toContain("DELETE");
  await question.getByRole("button", { name: "Turn off link" }).click();
  await expect(page.getByText("The link is off")).toBeVisible();
  expect(methods).toContain("DELETE");
});

test("deleting a mani that cannot be put back asks first", async ({ page }) => {
  await start(page);
  let deletes = 0;
  const mani = {
    id: "5", wornOn: "2026-12-20", notes: null, photoImageId: null, photoUrl: null, createdAt: "2026-12-20T00:00:00.000Z", updatedAt: "2026-12-20T00:00:00.000Z",
    polishes: [{ shadeId: "7", inventoryItemId: "70", role: "color", position: 0, brand: "OPI", name: "Big Apple Red", vendorHex: "#C2185B" }],
  };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 25 } }));
  await page.route("**/api/manicures?*", (route) => route.fulfill({ json: { manicures: deletes ? [] : [mani], total: deletes ? 0 : 1, page: 1, pageSize: 50 } }));
  await page.route("**/api/manicures/5", (route) => {
    deletes += 1;
    return route.fulfill({ json: { message: "Deleted" } });
  });
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({ json: { flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: false }, features: allUserFeatures(true) } })
  );
  await page.goto("/manis/");
  await page.getByRole("button", { name: /^Delete the mani from/ }).first().click();
  const question = page.getByRole("dialog");
  await expect(question).toContainText("Delete the mani from");
  expect(deletes).toBe(0);
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => deletes).toBe(1);
});
