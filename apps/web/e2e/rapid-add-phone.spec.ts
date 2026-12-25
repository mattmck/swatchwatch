/**
 * Rapid Add on a small phone (#674): the shutter, the result and an error are on screen without
 * scrolling. The API is mocked in the browser.
 */
import { expect, test } from "@playwright/test";
import { alerts, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

// An iPhone SE / 13 mini with the browser's toolbars showing.
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

const BOTTOM = { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "shade", optional: false };

test("the result comes up over the page, and Scan next puts it away", async ({ page }, info) => {
  await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await uploadFrontPhoto(page);

  const result = page.getByRole("region", { name: "You don't own this yet" });
  await expect(result).toBeFocused();
  await expect(result.getByRole("button", { name: "Add to collection" })).toBeInViewport({ ratio: 1 });
  await expect(result.getByRole("button", { name: "Scan next" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("result.png") });

  await result.getByRole("button", { name: "Scan next" }).click();
  await expect(result).toHaveCount(0);
  await expect(page.getByText("Show the front of the bottle")).toBeInViewport();
});

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("the shutter is on screen under the picture", async ({ page }) => {
    await mockRapidAddApi(page, {
      answers: { frame: { received: true, frameId: "1", status: "processing", nextFrame: BOTTOM } },
    });
    await page.goto("/rapid-add/");
    await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeInViewport({ ratio: 1 });
  });

  test("a photo that did not send says so on screen", async ({ page }) => {
    const api = await mockRapidAddApi(page);
    api.offline.add("frame");
    await page.goto("/rapid-add/");
    await expect(alerts(page).getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 1 });
  });
});
