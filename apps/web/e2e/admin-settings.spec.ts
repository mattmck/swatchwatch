import { expect, test } from "@playwright/test";

/** The admin Settings tab's row for sharing learned barcodes (#1159), against a stand-in API. */

const KEY = "BARCODE_PROMOTION_MIN_USERS";
const LABEL = "Learned barcodes: people needed before a code can be shared";
const row = (overrideValue: string | null) => ({
  key: KEY,
  label: LABEL,
  description:
    "How many people must have taught the app the same code for the same polish before the Barcodes tab offers it. An admin still approves each code by hand, and nobody sees who scanned it. 0 is off; 2 or more switches it on. Check first that the privacy policy covers it.",
  group: "features",
  type: "integer",
  min: 0,
  max: 1000,
  minWhenOn: 2,
  defaultValue: "0",
  deployedValue: "0",
  overrideValue,
  effectiveValue: overrideValue ?? "0",
  quotedByPrivacyPolicy: false,
  updatedAt: overrideValue === null ? null : "2026-12-29T12:00:00.000Z",
  updatedBy: overrideValue === null ? null : "ada@example.com",
});

const SCREENS = [
  { name: "phone", use: { viewport: { width: 375, height: 812 } } },
  { name: "desktop", use: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false } },
];

for (const { name, use } of SCREENS) {
  test.describe(name, () => {
    test.use(use);

    test("sets how many people must agree on a barcode, refuses 1, and goes back to the deployed value", async ({ page }) => {
      const writes: unknown[] = [];
      let override: string | null = null;
      const answer = () => ({ json: { settings: [row(override)], refreshSeconds: 30 } });
      await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
      await page.route("**/api/settings-admin", (route) => route.fulfill(answer()));
      await page.route(`**/api/settings-admin/${KEY}`, (route) => {
        const method = route.request().method();
        override = method === "PUT" ? route.request().postDataJSON().value : null;
        writes.push([method, override]);
        return route.fulfill(answer());
      });
      await page.goto("/admin/?tab=settings");
      await expect(page.getByText("Server switches", { exact: true })).toBeVisible();

      const field = page.getByRole("spinbutton", { name: LABEL });
      await expect(field).toHaveValue("0");
      const save = page.getByRole("button", { name: "Save" });
      await expect(save).toBeDisabled();
      await field.fill("1");
      await save.click();
      await expect(page.getByRole("alert").filter({ hasText: "Enter 0 (off) or a whole number from 2 to 1,000." })).toBeVisible();
      expect(writes).toEqual([]);

      await field.fill("3");
      await save.click();
      await expect(page.getByText("Changed here by ada@example.com on 2026-12-29.")).toBeVisible();
      await expect(field).toHaveValue("3");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);

      await page.getByRole("button", { name: "Use deployed value" }).click();
      await expect(field).toHaveValue("0");
      expect(writes).toEqual([["PUT", "3"], ["DELETE", null]]);
    });
  });
}
