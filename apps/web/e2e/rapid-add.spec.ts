/**
 * Rapid Add in a real browser, at phone width: two photos → matched verdict → Add → the polish is
 * in the collection (#534).
 *
 * No live model calls: the host runs with `AI_REPLAY_MODE=replay` (the setup CI's "API E2E" job
 * uses). The browser re-encodes every photo, so the recorded AI answers, which are keyed on the
 * image bytes, can't cover them: both photos' label reads come back empty, and the match comes
 * from the barcode in the second photo, which the page decodes itself. Label reading is therefore
 * NOT covered here (see `packages/functions/tests/capture-replay.e2e.test.cjs`).
 *
 * The photos in `fixtures/` are drawings made for this test: a made-up brand and a GS1
 * restricted-circulation barcode (prefix 200) no real product carries.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const { seedCatalogShade } = createRequire(__filename)(
  "../../../packages/functions/tests/helpers/catalog-barcode.cjs",
) as { seedCatalogShade: (shade: { brand: string; name: string; gtin: string }) => Promise<string> };

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
/** The user the web app signs in as under dev bypass (`getAuthHeaders` in `src/lib/api.ts`). */
const USER = { Authorization: "Bearer dev:1" };

/** Not a seed shade: the dev user owns all of those, and the verdict must be "not owned". */
const SHADE = { brand: "E2E Smoke", name: "Test Coral", gtin: "2000000534008" };

/** Takes the test shade out of the dev user's collection, if an earlier run left it there. */
async function removeFromCollection(request: APIRequestContext, shadeId: string) {
  const current = await request.get(`${API}/polishes/${shadeId}`, { headers: USER });
  expect(current.status(), await current.text()).toBe(200);
  if (!(await current.json()).inventoryItemId) return;
  const removed = await request.delete(`${API}/polishes/${shadeId}`, { headers: USER });
  expect(removed.status(), await removed.text()).toBe(200);
}

/** Uploads a photo the way a user does, and waits until the API has saved it. */
async function uploadPhoto(page: Page, file: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload photo" }).click();
  const saved = page.waitForResponse(
    (res) => /\/capture\/[^/]+\/frame$/.test(res.url()) && res.request().method() === "POST",
  );
  await (await chooser).setFiles(path.join(__dirname, "fixtures", file));
  expect((await saved).status()).toBe(201);
}

let shadeId: string;

test.beforeEach(async ({ request }) => {
  shadeId = await seedCatalogShade(SHADE);
  await removeFromCollection(request, shadeId);
});

test.afterEach(async ({ request }) => {
  if (shadeId) await removeFromCollection(request, shadeId);
});

test("two photos of a bottle find it, Add puts it in the collection", async ({ page }) => {
  // A user who refused the camera (headless Chromium answers with an error of its own, so the
  // browser's refusal is stubbed): the page says so and photo upload still works.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await page.goto("/rapid-add/");
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(page.getByText("Camera access is blocked")).toBeVisible();

  const checked = page.waitForResponse((res) => /\/capture\/[^/]+\/check$/.test(res.url()) && res.ok());
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await uploadPhoto(page, "bottle-front.jpg");
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await uploadPhoto(page, "bottle-bottom-barcode.jpg");

  const check = await (await checked).json();
  expect(check.outcome, JSON.stringify(check)).toBe("matched");
  expect(String(check.match.shadeId)).toBe(shadeId);
  await expect(page.getByText("You don't own this yet")).toBeVisible();

  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(page.getByText("You don't own this yet")).toBeHidden();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);

  // The scan is on the shelf, and still there after a reload.
  const shelfEntry = page.getByRole("listitem").filter({ hasText: SHADE.name });
  await expect(shelfEntry).toBeVisible();
  await page.reload();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(shelfEntry).toBeVisible();

  // The list also shows catalog shades nobody owns, so look in My Collection and at the status.
  await page.goto("/polishes/");
  await page.getByRole("button", { name: "My Collection" }).click();
  await page.getByRole("textbox", { name: "Search polishes" }).fill(SHADE.name);
  const card = page.getByTestId("polish-card").filter({ hasText: SHADE.name });
  await expect(card).toHaveCount(1);
  await expect(card).toBeVisible();
  await expect(card).toContainText(SHADE.brand);
  await expect(card.getByText("Owned", { exact: true })).toBeVisible();
});
