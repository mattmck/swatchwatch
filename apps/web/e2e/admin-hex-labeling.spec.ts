import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

test("the vendor's own words are next to the finishes", async ({ page }) => {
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
  const vendor = page.getByRole("region", { name: "From the vendor" });
  await expect(vendor).toContainText("OrlyShopify");
  await expect(vendor).toContainText("A captivating cobalt blue with a shimmering finish.");
  await expect(vendor).toContainText("Type_Shimmer");
  const box = await vendor.boundingBox();
  const finishes = await page.getByLabel("All finishes").boundingBox();
  expect(box!.y).toBeLessThan(finishes!.y);
});
