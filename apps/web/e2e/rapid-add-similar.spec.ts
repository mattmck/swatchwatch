/**
 * A bottle that is only similar to polishes the user owns (#1041): never a question, always said. The
 * API is mocked in the browser.
 */
import { expect, test, type Page } from "@playwright/test";
import { mockInventoryApi, nameOf } from "./inventory-mode-mock";
import { uploadFrontPhoto } from "./rapid-add-mock-api";

const mode = (page: Page) => page.getByRole("switch", { name: "Inventory mode" });
const card = (page: Page, title: string) => page.getByRole("region", { name: title });

for (const [device, viewport] of [["phone", { width: 375, height: 812 }], ["desktop", { width: 1280, height: 800 }]] as const) {
  test.describe(device, () => {
    test.use({ viewport });

    test("the card offers it as any other new shade, and says what it is similar to", async ({ page }) => {
      const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }], similar: { 1: 2 } });
      await page.goto("/rapid-add/");
      await uploadFrontPhoto(page);
      const found = card(page, "You don't own this yet");
      await expect(found).toContainText("Similar to 2 you own. Add it to your collection");
      await expect(page.getByText("New to you — but close")).toHaveCount(0);
      expect(api.inventory.size).toBe(0);
      await expect(page.locator("[data-shelf-entry]")).toContainText("Similar to 2 you own");
      await found.getByRole("button", { name: "Add to collection" }).click();
      await expect.poll(() => api.inventory.get("1")?.quantity).toBe(1);
    });

    test("inventory mode adds it with a word, and holds only a close dupe: at first, after a pick, looked up again", async ({ page }) => {
      const api = await mockInventoryApi(page, {
        bottles: [{ shade: "1" }, { shade: "2", dupe: true }, { pick: ["31", "32"] }, { checkFails: "40" }],
        similar: { 1: 2, 2: 1, 32: 1, 40: 3 },
      });
      await page.goto("/rapid-add/");
      await mode(page).click();
      const status = (text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
      await uploadFrontPhoto(page);
      await expect(status(`Added E2E ${nameOf("1")}. Similar to 2 you own`)).toBeVisible();
      expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 1 });
      await uploadFrontPhoto(page);
      await expect(status("close to one you own")).toBeVisible();
      expect(api.inventory.has("2")).toBe(false);
      await uploadFrontPhoto(page);
      await expect(status("could be a few shades")).toBeVisible();
      await uploadFrontPhoto(page);
      await expect(status("looking it up didn't go through")).toBeVisible();

      await page.getByRole("button", { name: "Review 3 waiting" }).first().click();
      await expect(card(page, "New to you, but close")).toContainText("A close dupe of your OPI Cajun Shrimp");
      await page.getByRole("button", { name: "Don't add" }).click();
      await page.getByRole("list", { name: "Possible shades" }).getByRole("button", { name: nameOf("32") }).click();
      await expect(card(page, "You don't own this yet")).toContainText("Similar to 1 you own. Add it to your collection?");
      await page.getByRole("button", { name: "Add it", exact: true }).click();
      await page.getByRole("button", { name: "Look it up again" }).click();
      await expect(card(page, "You don't own this yet")).toContainText("Similar to 3 you own. Add it to your collection?");
      await page.getByRole("button", { name: "Add it", exact: true }).click();
      await expect.poll(() => [...api.inventory.keys()].sort()).toEqual(["1", "32", "40"]);
    });
  });
}
