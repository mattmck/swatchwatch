import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

async function openQueue(page: Page, over: Record<string, unknown> = {}) {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/hex-labels-admin/queue**", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            shadeId: "5266",
            brand: "Orly",
            name: "You’re On Sapphire",
            finishes: ["shimmer"],
            finishesSource: "rule",
            productCategory: "color",
            productCategorySource: "rule",
            vendorHex: "#473966",
            detectedHex: null,
            nameHex: null,
            hexAgreement: null,
            detectedHexConfidence: null,
            detectedHexMethod: null,
            flagged: false,
            images: [],
            vendorText: {
              sourceName: "OrlyShopify",
              descriptionText: "A captivating cobalt blue with a shimmering finish.",
              descriptors: ["Nail Lacquer", "Type_Shimmer"],
            },
            label: null,
            vendorHexSource: "vendor",
            promotedLabelId: null,
            vendorHexPrevious: null,
            ...over,
          },
        ],
        nextCursor: null,
        total: 1,
        labeled: 0,
        pageSize: 20,
        disagreementThreshold: 0.1,
      },
    })
  );
  await page.goto("/admin/?tab=hex-labeling");
}

test("the vendor's own words are next to the finishes", async ({ page }) => {
  await openQueue(page);
  const vendor = page.getByRole("region", { name: "From the vendor" });
  await expect(vendor).toContainText("OrlyShopify");
  await expect(vendor).toContainText("A captivating cobalt blue with a shimmering finish.");
  await expect(vendor).toContainText("Type_Shimmer");
  const box = await vendor.boundingBox();
  const finishes = await page.getByLabel("All finishes").boundingBox();
  expect(box!.y).toBeLessThan(finishes!.y);
});

test("while a hex is promoted, Back twice leaves the question open (#1042)", async ({ page }) => {
  await openQueue(page, {
    label: {
      trainingSampleId: "9", shadeId: "5266", hex: "#ABCDEF", unreliable: false, imageId: null, note: null,
      method: "canvas", samplePoint: null, labeledByUserId: "1", labeledAt: "2026-10-19T00:00:00.000Z",
    },
  });
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/hex-labels-admin/labels/9/promote", async (route) => {
    await held;
    await route.fulfill({ status: 500, json: { error: "none" } });
  });
  await page.getByRole("button", { name: "Promote to vendor hex" }).click();
  const question = page.getByRole("dialog", { name: "Promote to vendor hex?" });
  await question.getByRole("button", { name: "Promote" }).click();
  for (let press = 0; press < 2; press += 1) {
    await page.evaluate(() => window.history.back());
    await page.waitForTimeout(150);
  }
  await expect(question).toBeVisible();
  await expect(page).toHaveURL(/tab=hex-labeling/);
  answer();
  await expect(question.getByRole("button", { name: "Promote" })).toBeEnabled();
  await page.evaluate(() => window.history.back());
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/tab=hex-labeling/);
});

test("Promote says that a second color picked under Thermals is published with the first (#1070)", async ({ page }) => {
  const item = (id: string, name: string, finishes: string[]) => ({
    shadeId: id, brand: "Mooncat", name, finishes, finishesSource: "rule", productCategory: "color", productCategorySource: "rule",
    vendorHex: "#50244C", detectedHex: null, nameHex: null, hexAgreement: null, detectedHexConfidence: null, detectedHexMethod: null, flagged: false,
    images: [], vendorText: null, vendorHexSource: "vendor", promotedLabelId: null, vendorHexPrevious: null, extraColor: null,
    label: {
      trainingSampleId: `9${id}`, shadeId: id, hex: "#4B1F47", unreliable: false, imageId: null, note: null, method: "manual", samplePoint: null,
      extraColor: { hex: "#F4C2C2", role: "warm", imageId: null, method: "manual", samplePoint: null }, labeledByUserId: null, labeledAt: "2026-12-28T10:00:00Z",
    },
  });
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/hex-labels-admin/queue**", (route) =>
    route.fulfill({
      json: { items: [item("1", "Broken Promises", ["thermal"]), item("2", "Plain Plum", ["creme"])], nextCursor: null, total: 2, labeled: 2, pageSize: 20, disagreementThreshold: 0.1 },
    })
  );
  await page.goto("/admin/?tab=hex-labeling");
  const question = page.getByRole("dialog", { name: "Promote to vendor hex?" });
  await page.getByRole("button", { name: "Promote to vendor hex" }).click();
  await expect(question).toContainText("Its second color from Thermals is published with it: pale pink #F4C2C2 when warm.");
  await question.getByRole("button", { name: "Cancel" }).click();
  // On a polish that is no thermal the API leaves it out, and the question says nothing of it.
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Plain Plum" })).toBeVisible();
  await page.getByRole("button", { name: "Promote to vendor hex" }).click();
  await expect(question).toContainText("the vendor hex changes from");
  await expect(question).not.toContainText("second color");
});
