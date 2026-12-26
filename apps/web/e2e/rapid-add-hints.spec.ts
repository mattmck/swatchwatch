/**
 * Rapid Add: the names typed under "Add hints" belong to one bottle. Sent with the next one, they
 * would pull its match towards the last bottle's name. The API is mocked in the browser.
 */
import { expect, test, type Page } from "@playwright/test";
import { FRONT, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

const brandHint = (page: Page) => page.getByRole("textbox", { name: "Brand hint" });
const shadeHint = (page: Page) => page.getByRole("textbox", { name: "Shade hint" });
const openHints = (page: Page) => page.getByText("Know the name? Add hints").click();

async function typeHints(page: Page) {
  await openHints(page);
  await brandHint(page).fill("E2E Smoke");
  await shadeHint(page).fill("Test Coral");
}

for (const done of ["Scan next", "Add to collection"]) {
  test(`${done}: the next bottle starts without this one's hints`, async ({ page }) => {
    const api = await mockRapidAddApi(page);
    await page.goto("/rapid-add/");
    await typeHints(page);
    await page.getByRole("button", { name: "Find match" }).click();
    await page.getByRole("button", { name: done }).click();

    await openHints(page);
    await expect(brandHint(page)).toHaveValue("");
    await expect(shadeHint(page)).toHaveValue("");
    await uploadFrontPhoto(page);
    await expect.poll(() => api.count("start")).toBe(2);
    const [first, second] = api.sent.filter((c) => c.call === "start").map((c) => JSON.stringify(c.body));
    expect(first).toContain("Test Coral");
    expect(second).not.toContain("Test Coral");
    expect(second).not.toContain("E2E Smoke");
  });
}

test("Start over keeps the hints, for the same bottle, and lets them be changed", async ({ page }) => {
  await mockRapidAddApi(page, {
    // The server still wants the bottom, so the scan waits with one photo in it.
    answers: {
      frame: {
        received: true,
        frameId: "1",
        status: "processing",
        nextFrame: { ...FRONT, surface: "bottom", prompt: "Now the bottom" },
      },
    },
  });
  await page.goto("/rapid-add/");
  await typeHints(page);
  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await expect(shadeHint(page)).toBeDisabled();
  await page.getByRole("button", { name: "Start over" }).click();

  await expect(shadeHint(page)).toHaveValue("Test Coral");
  await expect(shadeHint(page)).toBeEnabled();
});

test("a hint stops at the length the API takes", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await openHints(page);
  for (const name of ["Brand hint", "Shade hint", "Collection hint"]) {
    const field = page.getByRole("textbox", { name });
    await field.click();
    await field.pressSequentially("x".repeat(205));
    await expect(field).toHaveValue("x".repeat(200));
  }
  await uploadFrontPhoto(page);
  await expect.poll(() => api.count("start")).toBe(1);
  const { metadata } = api.sent.find(({ call }) => call === "start")!.body as { metadata: Record<string, string> };
  expect([metadata.brand.length, metadata.shadeName.length]).toEqual([200, 200]);
});
