import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/**
 * The phone's Back with something open (#1042): it closes the topmost dialog or sheet and stays on the
 * page; the next one leaves. The mani form's own questions are in `manis.spec.ts`, three layers in
 * `looks.spec.ts`.
 */
const POLISH = {
  id: "1",
  shadeId: "1",
  brand: "OPI",
  name: "Big Apple Red",
  color: "Red",
  vendorHex: "#C4113C",
  finishes: ["creme"],
  productCategory: "color",
  status: "owned",
  quantity: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [POLISH], total: 1, page: 1, pageSize: 25 } }));
  // Two pages in the history, so one Back too many shows.
  await page.goto("/account/");
  await page.goto("/polishes/?status=owned");
  await expect(page.getByTestId("polish-card")).toHaveCount(1);
});

const more = (page: Page) => page.getByRole("button", { name: "More", exact: true });
const sheet = (page: Page) => page.getByRole("dialog", { name: "More" });
const dialog = (page: Page) => page.getByRole("dialog");

async function openDialog(page: Page) {
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Mark tried on a date…" }).click();
  await expect(dialog(page)).toBeVisible();
}

const LAYERS = [
  { name: "the More sheet", open: async (page: Page) => void (await more(page).tap()), layer: sheet },
  { name: "a dialog", open: openDialog, layer: dialog },
];

for (const { name, open, layer } of LAYERS) {
  test(`${name}: Back closes it and stays, the next Back leaves`, async ({ page }) => {
    await open(page);
    await expect(layer(page)).toBeVisible();
    await page.goBack();
    await expect(layer(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/polishes\/\?status=owned$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/account\/$/);
  });

  test(`${name}: closed by its button or Escape, one Back leaves the page`, async ({ page }) => {
    for (const close of [() => layer(page).getByRole("button", { name: "Close" }).last().click(), () => page.keyboard.press("Escape")]) {
      await open(page);
      await expect(layer(page)).toBeVisible();
      await close();
      await expect(layer(page)).toHaveCount(0);
    }
    await expect.poll(() => page.evaluate(() => Boolean(history.state?.swatchwatchBackStep))).toBe(false);
    await page.goBack();
    await expect(page).toHaveURL(/\/account\/$/);
  });

  test(`${name}: a reload with it open leaves no Back that does nothing`, async ({ page }) => {
    await open(page);
    await expect(layer(page)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("polish-card")).toHaveCount(1);
    await expect(layer(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => Boolean(history.state?.swatchwatchBackStep))).toBe(false);
    await page.goBack();
    await expect(page).toHaveURL(/\/account\/$/);
  });
}

test("a reload or another page asked for in the moment a dialog closes is not called off", async ({ page }) => {
  await openDialog(page);
  let loaded = page.waitForEvent("load");
  await dialog(page).getByRole("button", { name: "Close" }).last().evaluate((button) => {
    (button as HTMLElement).click();
    window.location.reload();
  });
  await loaded;
  await expect(page.getByTestId("polish-card")).toHaveCount(1);
  await expect(dialog(page)).toHaveCount(0);

  await openDialog(page);
  loaded = page.waitForEvent("load");
  await dialog(page).getByRole("button", { name: "Close" }).last().evaluate((button) => {
    (button as HTMLElement).click();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full page load is the point
    window.location.assign("/dashboard/");
  });
  await loaded;
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/dashboard\/$/);
});

test("a place chosen in the More sheet opens, also this page with another list, and one Back returns", async ({ page }) => {
  await more(page).tap();
  await sheet(page).getByRole("link", { name: "Color Search" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/polishes\/search\/?$/);
  await expect(page.getByRole("heading", { name: "Color Search" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/polishes\/\?status=owned$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/account\/$/);
});

test("opened and closed ten times leaves nothing behind", async ({ page }) => {
  for (let time = 0; time < 10; time += 1) {
    await more(page).tap();
    await expect(sheet(page)).toBeVisible();
    if (time % 2) await page.goBack();
    else await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/account\/$/);
});
