/**
 * A change of status from a row's ⋯ menu says where the polish went, and its Undo puts back the status, the bottles
 * and the place (#1133); the same in Photo Match, on the polish's page and after its edit form (#1142; the other pages
 * are in their own specs, with a mocked API). On the real API, read back from it, with a user made for the run (as in
 * `storage-places.spec.ts`).
 */
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { allUserFeatures, type Polish, type PolishStatus, type StoragePlacesResponse } from "swatchwatch-shared";

const { pgConfig, createTestShade, deleteTestShades } = createRequire(__filename)(
  "../../../packages/functions/tests/helpers/catalog-barcode.cjs",
) as {
  pgConfig: () => object;
  createTestShade: (client: unknown, shade: { brand: string; name: string }) => Promise<number>;
  deleteTestShades: (client: unknown, ids: number[]) => Promise<void>;
};
const { Client } = createRequire(__filename)("pg") as { Client: new (config: object) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, string>[] }>;
  };
};

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const BRAND = "__TEST__E2E STATUS__";
/** Of this run alone: another spec's polish on the list would push this one under the messages. */
const NAME = `Quillwort ${Date.now().toString(36)}`;
const SEARCH = `q=${encodeURIComponent(NAME)}`;
const LABEL = `${BRAND} ${NAME}`;
const OWN = { rating: 5, notes: "Wedding polish" };

let db: InstanceType<typeof Client>;
let userId: string;
let id: string;
let bin: string;
const as = () => ({ Authorization: `Bearer dev:${userId}` });

async function api<T>(request: APIRequestContext, path: string, method = "GET", data?: object): Promise<T> {
  const response = await request.fetch(`${API}${path}`, { method, headers: as(), data });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}
/** What another tab, the phone app or another device does. */
const elsewhere = (request: APIRequestContext, body: object) => api<Polish>(request, `/polishes/${id}`, "PUT", body);
/** "owned, 3, Bin 1, 5, Wedding polish" */
async function saved(request: APIRequestContext) {
  const { status, quantity, storagePlace, rating, notes } = await api<Polish>(request, `/polishes/${id}`);
  return status ? [status, quantity, storagePlace?.name ?? "no place", rating, notes].join(", ") : null;
}
const OWNED = "owned, 3, Bin 1, 5, Wedding polish";

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-status-web-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Status Tester')
     RETURNING user_id::text AS id`,
    [handle],
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);
});
test.afterAll(async () => {
  if (userId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await db.end();
});
test.beforeEach(async ({ request, page, context }) => {
  // The page signs in as the dev user; its requests are sent as the user of this run instead.
  await context.setExtraHTTPHeaders(as());
  id = String(await createTestShade(db, { brand: BRAND, name: NAME }));
  await api(request, "/storage-places", "POST", { name: "Bin 1" });
  bin = (await api<StoragePlacesResponse>(request, "/storage-places")).places[0].id;
  await api(request, "/polishes", "POST", { shadeId: id, quantity: 3, storagePlaceId: bin, ...OWN });
  await features(page, true);
});
test.afterEach(async ({ request }) => {
  await api(request, `/storage-places/${bin}`, "DELETE");
  if (await saved(request)) await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
  await deleteTestShades(db, [Number(id)]);
});

/** `inventory_event` types of the polish, in alphabetical order. */
const events = async () =>
  (await db.query(`SELECT event_type AS type FROM inventory_event WHERE user_id = $1 AND shade_id = $2 ORDER BY 1`, [userId, id])).rows.map(
    ({ type }) => type,
  );

const features = (page: Page, storagePlaces: boolean) =>
  page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: { ...allUserFeatures(true), storagePlaces } } }));
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const archivedToast = (page: Page) => page.locator("[data-sonner-toast]").filter({ has: page.getByRole("button", { name: "Gave away" }) });
/** The polish on the list: its card on a phone, its row on a desktop. */
const row = (page: Page) => page.locator("[data-testid=polish-card], tbody tr").filter({ hasText: NAME });
/** What the polish's own page says at the top: its name, status and bottles. */
const words = (page: Page) => page.getByTestId("polish-words");
async function undo(page: Page, text: string) {
  const button = toast(page, text).getByRole("button", { name: "Undo" });
  await button.click();
  // It leaves with an animation, and sonner takes the focus back from what is opened before that is over.
  await expect(button).toHaveCount(0);
  // A pointer that rests on the messages keeps them open.
  await page.mouse.move(0, 0);
}
async function openList(page: Page, query = "status=owned") {
  await page.goto(`/polishes/?${query}`);
  await expect(row(page)).toBeVisible();
}
/** Photo Match with the polish as its one match. Only the match is answered here: no model ever reads the photo. */
async function openPhotoMatch(page: Page, request: APIRequestContext) {
  await page.route("**/api/polishes/match-image", async (route) => {
    const { scope } = route.request().postDataJSON() as { scope: string };
    const hex = "#C2185B";
    const polish = { ...(await api<Polish>(request, `/polishes/${id}`)), vendorHex: hex };
    const matches = [{ polish, matchedColor: hex, distance: 0.01, confidence: "high" }];
    const json = { extractedColors: [{ hex, fraction: 1, kind: "color" }], matches, colorMatches: [{ hex, matches }], candidateCount: 1, scope };
    return route.fulfill({ json });
  });
  await page.goto("/polishes/match/?scope=catalog");
  await page.locator("input[type=file]").first().setInputFiles(path.join(__dirname, "fixtures", "bottle-front.jpg"));
  await expect(page.getByRole("button", { name: `More actions for ${LABEL}` })).toBeEnabled();
}
/** The edit form as she gets there: from the list, over the polish's page. */
async function openForm(page: Page, query = SEARCH) {
  await openList(page, query);
  await row(page).getByRole("link", { name: new RegExp(NAME) }).first().click();
  await expect(words(page)).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Notes")).toHaveValue(OWN.notes);
}
async function pickStatus(page: Page, status: string) {
  await page.getByLabel("Status").click();
  await page.getByRole("option", { name: status, exact: true }).click();
}
const saveForm = (page: Page) => page.getByRole("button", { name: "Save Changes" }).click();
async function choose(page: Page, item: string) {
  // One that is still closing takes the next one with it.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByRole("button", { name: `More actions for ${LABEL}` }).click();
  await page.getByRole("menuitemradio", { name: item, exact: true }).or(page.getByRole("menuitem", { name: item })).click();
}

for (const { name: size, ...use } of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  test.describe(size, () => {
    test.use(use);

    for (const { item, says, now } of [
      { item: "Wishlist", says: "Moved to your wishlist", now: "wishlist, 3, no place, 5, Wedding polish" },
      { item: "Destash", says: "Moved to Destash", now: "destash, 3, Bin 1, 5, Wedding polish" },
      { item: "Archived", says: "Archived", now: "archived, 3, no place, 5, Wedding polish" },
    ]) {
      test(`⋯ → ${item} says where it went, and Undo brings back the bottles and the place`, async ({ page, request }, info) => {
        await openList(page);
        await choose(page, item);
        await expect(toast(page, says)).toContainText(LABEL);
        await expect(row(page)).toHaveCount(0);
        expect(await saved(request)).toBe(now);
        const button = (await toast(page, says).getByRole("button", { name: "Undo" }).boundingBox())!;
        if (size === "phone") expect(button.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await expect(toast(page, says)).toHaveCSS("opacity", "1");
        await page.screenshot({ path: info.outputPath("moved.png") });

        await undo(page, says);
        await expect(toast(page, item === "Archived" ? "is back in your collection" : "Back in your collection, 3 bottles")).toContainText(NAME);
        expect(await saved(request)).toBe(OWNED);
        // It is on the list again, in its bin, without a reload.
        await expect(row(page)).toBeVisible();
        await expect(row(page).getByTestId("place-tag").filter({ visible: true })).toHaveText(/Bin 1/);
        await page.screenshot({ path: info.outputPath("undone.png") });
      });
    }

    test("Undo after the polish was changed somewhere else says so and changes nothing", async ({ page, request }) => {
      await openList(page);
      await choose(page, "Wishlist");
      await expect(toast(page, "Moved to your wishlist")).toBeVisible();
      await elsewhere(request, { notes: "from the other tab" });
      await undo(page, "Moved to your wishlist");
      await expect(toast(page, "was not moved back")).toContainText("It was changed after you moved it, so Undo left it as it is.");
      expect(await saved(request)).toBe("wishlist, 3, no place, 5, from the other tab");

      // On another list by now, or gone.
      await elsewhere(request, { status: "destash", quantity: 2 });
      await openList(page, "status=destash");
      await choose(page, "Owned");
      await expect(toast(page, "Moved to your collection")).toContainText("2 bottles");
      await elsewhere(request, { status: "archived" });
      await undo(page, "Moved to your collection");
      await expect(toast(page, "is archived")).toContainText("It was changed somewhere else, so nothing was changed here.");
      expect(await saved(request)).toBe("archived, 2, no place, 5, from the other tab");
    });

    for (const { what, change, now } of [
      { what: "its count", change: { quantity: 1 }, now: "archived, 1, no place, 5, Wedding polish" },
      { what: "a note", change: { notes: "from the other tab" }, now: "archived, 3, no place, 5, from the other tab" },
    ]) {
      test(`Undo of Archived does not write over ${what} changed somewhere else, a reason picked or not`, async ({ page, request }) => {
        for (const picksReason of [false, true]) {
          await openList(page);
          await choose(page, "Archived");
          const message = archivedToast(page);
          await expect(message).toBeVisible();
          await elsewhere(request, change);
          if (picksReason) {
            // The reason may still be corrected; that does not make the other change one of this page's.
            await message.getByRole("button", { name: "Gave away" }).click();
            await expect.poll(events).toEqual(["decluttered"]);
          }
          await message.getByRole("button", { name: "Undo" }).click();
          await expect(toast(page, "was not moved back")).toContainText("It was changed after you moved it, so Undo left it as it is.");
          expect(await saved(request)).toBe(now);
          await elsewhere(request, { undoArchive: true });
          await elsewhere(request, { quantity: 3, notes: OWN.notes });
        }
      });
    }

    test("Photo Match: the same menu says the same, with the same Undo", async ({ page, request }, info) => {
      await openPhotoMatch(page, request);
      for (const { item, says, now, back } of [
        { item: "Wishlist", says: "Moved to your wishlist", now: "wishlist, 3, no place, 5, Wedding polish", back: "Back in your collection, 3 bottles" },
        { item: "Destash", says: "Moved to Destash", now: "destash, 3, Bin 1, 5, Wedding polish", back: "Back in your collection, 3 bottles" },
        { item: "Archived", says: "Archived", now: "archived, 3, no place, 5, Wedding polish", back: "is back in your collection" },
      ]) {
        await choose(page, item);
        await expect(toast(page, says)).toContainText(LABEL);
        expect(await saved(request)).toBe(now);
        const button = (await toast(page, says).getByRole("button", { name: "Undo" }).boundingBox())!;
        if (size === "phone") expect(button.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await expect(toast(page, says)).toHaveCSS("opacity", "1");
        await page.screenshot({ path: info.outputPath(`match-${item}.png`) });
        await undo(page, says);
        await expect(toast(page, back).first()).toBeVisible();
        expect(await saved(request)).toBe(OWNED);
        // The row has it back too: its − and + are there again.
        await expect(page.getByRole("button", { name: `Increase quantity of ${LABEL}` })).toBeVisible();
      }

      await choose(page, "Destash");
      await expect(toast(page, "Moved to Destash")).toBeVisible();
      await elsewhere(request, { notes: "from the other tab" });
      await undo(page, "Moved to Destash");
      await expect(toast(page, "was not moved back")).toContainText("It was changed after you moved it, so Undo left it as it is.");
      expect(await saved(request)).toBe("destash, 3, Bin 1, 5, from the other tab");
    });

    test("the buttons on the polish's page: Rebuy, Add to collection and Wishlist, each with its Undo", async ({ page, request }, info) => {
      await elsewhere(request, { status: "archived" });
      await page.goto(`/polishes/detail/?id=${id}`);
      await page.getByRole("button", { name: "Rebuy" }).click();
      await expect(toast(page, "Moved to your wishlist")).toContainText(LABEL);
      await expect(words(page)).toContainText("Wishlist");
      await expect(toast(page, "Moved to your wishlist")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: info.outputPath("rebuy.png") });
      await undo(page, "Moved to your wishlist");
      await expect(toast(page, "Back in your archive")).toBeVisible();
      await expect(words(page)).toContainText("Archived");
      expect(await saved(request)).toBe("archived, 3, no place, 5, Wedding polish");
      expect(await events()).toEqual(["used_up"]);

      await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
      await page.reload();
      for (const [button, says] of [["Add to collection", "Added to your collection"], ["Wishlist", "Added to your wishlist"]]) {
        await page.getByRole("button", { name: button, exact: true }).click();
        await expect(toast(page, says)).toContainText(LABEL);
        await undo(page, says);
        await expect(toast(page, "No longer on your list").first()).toBeVisible();
        await expect(page.getByRole("button", { name: button, exact: true })).toBeEnabled();
        expect(await saved(request)).toBeNull();
      }
    });

    // Notes changed in the same save stay: the Undo is that of the move (#1152).
    for (const { from, before, to, says, now, undone, back } of [
      { from: {}, before: "owned, 3, Bin 1", to: "Wishlist", says: "Moved to your wishlist", now: "wishlist, 3, no place", undone: "Back in your collection, 3 bottles", back: "Owned" },
      { from: {}, before: "owned, 3, Bin 1", to: "Destash", says: "Moved to Destash", now: "destash, 3, Bin 1", undone: "Back in your collection, 3 bottles", back: "Owned" },
      { from: { status: "destash" }, before: "destash, 3, Bin 1", to: "Owned", says: "Moved to your collection", now: "owned, 3, Bin 1", undone: "Back in Destash, 3 bottles", back: "Destash" },
      { from: { status: "wishlist" }, before: "wishlist, 3, no place", to: "Owned", says: "Moved to your collection", now: "owned, 1, no place", undone: "Back on your wishlist", back: "Wishlist" },
      { from: { status: "archived" }, before: "archived, 3, no place", to: "Destash", says: "Moved to Destash", now: "destash, 1, no place", undone: "Back in your archive", back: "Archived" },
    ]) {
      test(`the edit form, ${before} → ${to}: says where it went, and Undo moves it back and keeps the other edits (#1152)`, async ({ page, request }, info) => {
        if (from.status) await elsewhere(request, from);
        await openForm(page);
        await pickStatus(page, to);
        await page.getByLabel("Notes").fill("typed with it");
        await saveForm(page);
        await expect(toast(page, says)).toContainText(LABEL);
        await expect(words(page)).toContainText(to);
        expect(await saved(request)).toBe(`${now}, 5, typed with it`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await expect(toast(page, says)).toHaveCSS("opacity", "1");
        await page.screenshot({ path: info.outputPath("form-moved.png") });
        await undo(page, says);
        await expect(toast(page, undone)).toContainText(NAME);
        expect(await saved(request)).toBe(`${before}, 5, typed with it`);
        await expect(words(page)).toContainText(back);
        await page.screenshot({ path: info.outputPath("form-undone.png") });
      });
    }

    test("the edit form: Undo puts back the count from before a save that changed it too, and is refused after another change (#1152)", async ({ page, request }) => {
      await openForm(page);
      await pickStatus(page, "Destash");
      await page.getByLabel("Quantity").fill("2");
      await saveForm(page);
      await expect(toast(page, "Moved to Destash")).toContainText("2 bottles");
      expect(await saved(request)).toBe("destash, 2, Bin 1, 5, Wedding polish");
      await undo(page, "Moved to Destash");
      await expect(toast(page, "Back in your collection, 3 bottles")).toBeVisible();
      expect(await saved(request)).toBe(OWNED);

      for (const [status, says, now] of [
        ["Wishlist", "Moved to your wishlist", "wishlist, 3, no place"],
        ["Destash", "Moved to Destash", "destash, 3, Bin 1"],
      ]) {
        await openForm(page);
        await pickStatus(page, status);
        await saveForm(page);
        await expect(toast(page, says)).toBeVisible();
        await elsewhere(request, { rating: 2 });
        await undo(page, says);
        await expect(toast(page, "was not moved back")).toContainText("It was changed after you moved it, so Undo left it as it is.");
        expect(await saved(request)).toBe(`${now}, 2, Wedding polish`);
        await elsewhere(request, { status: "owned", quantity: 3, quantityTyped: true, rating: 5, storagePlaceId: bin });
      }
      // No move, no message.
      await openForm(page);
      await page.getByLabel("Notes").fill("only a note");
      await saveForm(page);
      await expect(words(page)).toBeVisible();
      await expect(page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" })).toHaveCount(0);
    });

    test("the edit form after an answer that was lost: the next Save says where it went, without an Undo it could not be sure of (#1152)", async ({ page, request }) => {
      await openForm(page);
      await pickStatus(page, "Destash");
      await page.getByLabel("Quantity").fill("1");
      let lose = true;
      await page.route(`**/api/polishes/${id}`, async (route) => {
        if (route.request().method() !== "PUT" || !lose) return route.fallback();
        lose = false;
        await route.fetch();
        return route.abort();
      });
      await saveForm(page);
      await expect(page.getByRole("alert").filter({ hasText: "can't be reached" })).toBeVisible();
      expect(await saved(request)).toBe("destash, 1, Bin 1, 5, Wedding polish");
      await saveForm(page);
      await expect(toast(page, "Moved to Destash")).toContainText("1 bottle");
      await expect(toast(page, "Moved to Destash").getByRole("button", { name: "Undo" })).toHaveCount(0);
      expect(await saved(request)).toBe("destash, 1, Bin 1, 5, Wedding polish");
    });

    test("Back after Save goes to where the polish was opened from, not to the form (#1152)", async ({ page }) => {
      await openForm(page);
      await page.getByLabel("Notes").fill("saved");
      await saveForm(page);
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await expect(page.getByText("saved", { exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/polishes\/?\?/);
      await expect(row(page)).toBeVisible();

      // Opened by itself, with and without a page to return to: the polish's page takes the form's place.
      for (const returnTo of ["", `&returnTo=${encodeURIComponent(`/polishes?${SEARCH}`)}`]) {
        await page.goto("/dashboard/");
        await page.goto(`/polishes/new/?id=${id}${returnTo}`);
        await page.getByLabel("Notes").fill(`saved${returnTo.length}`);
        await saveForm(page);
        await expect(page.getByText(`saved${returnTo.length}`, { exact: true })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/dashboard/);
      }
    });

    // The page first draws its saved copy, from before the edit (#1142).
    for (const visit of ["opened before", "never opened"]) {
      test(`saved with 0 bottles, its page ${visit}: says that it is archived, with the reason and an Undo`, async ({ page, request }, info) => {
        if (visit === "opened before") {
          await page.goto(`/polishes/detail/?id=${id}`);
          await expect(words(page)).toContainText("3 bottles");
          await page.getByRole("button", { name: "Edit", exact: true }).click();
        } else {
          await page.goto(`/polishes/new/?id=${id}`);
        }
        await page.getByLabel("Quantity").fill("0");
        await page.getByRole("button", { name: "Save Changes" }).click();
        await expect(archivedToast(page)).toBeVisible();
        await expect(words(page)).toContainText("Archived");
        await expect(page).not.toHaveURL(/archived=/);
        await expect(archivedToast(page)).toHaveCSS("opacity", "1");
        await page.screenshot({ path: info.outputPath("archived.png") });
        await archivedToast(page).getByRole("button", { name: "Gave away" }).click();
        await expect.poll(events).toEqual(["decluttered"]);
        await undo(page, "Gave away");
        await expect(toast(page, "is back in your collection")).toContainText("3 bottles");
        await expect(words(page)).toContainText("3 bottles");
        expect(await saved(request)).toBe(OWNED);
        expect(await events()).toEqual([]);
        // Not offered again by a reload.
        await page.reload();
        await expect(words(page)).toContainText("3 bottles");
        await expect(archivedToast(page)).toHaveCount(0);
      });
    }

    test("with the feature for places off the Undo is the same, and says nothing of a place", async ({ page, request }) => {
      await features(page, false);
      for (const [item, says] of [["Wishlist", "Moved to your wishlist"], ["Destash", "Moved to Destash"]]) {
        await openList(page);
        await choose(page, item);
        await undo(page, says);
        await expect(toast(page, "Back in your collection, 3 bottles")).toBeVisible();
        expect(await saved(request)).toBe(OWNED);
        await expect(row(page)).toBeVisible();
        await expect(page.getByText("Bin 1")).toHaveCount(0);
      }
    });
  });
}

test("Owned again starts at one bottle and says so, its Undo goes back, and the ♡ off still knows the three", async ({ page, request }) => {
  await openList(page, SEARCH);
  await choose(page, "Wishlist");
  await choose(page, "Owned");
  await expect(toast(page, "Moved to your collection")).toContainText(`${LABEL}, 1 bottle`);
  // The Undo of the move before it would be refused now, so it is not offered any more.
  await expect(toast(page, "Moved to your wishlist")).toHaveCount(0);
  expect(await saved(request)).toBe("owned, 1, no place, 5, Wedding polish");
  await undo(page, "Moved to your collection");
  await expect(toast(page, "Back on your wishlist")).toBeVisible();
  expect(await saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");

  await choose(page, "Remove from wishlist");
  await expect(toast(page, "is off your wishlist, with everything on it")).toContainText("Back in your collection, 3 bottles");
  expect(await saved(request)).toBe(OWNED);
  await undo(page, "is off your wishlist, with everything on it");
  await expect.poll(() => saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");
  await expect(row(page).getByText("Wishlist", { exact: true })).toBeVisible();
  await choose(page, "Remove from wishlist");
  await expect.poll(() => saved(request)).toBe(OWNED);
});

test("out of Destash and out of the archive and back, with the reason there was", async ({ page, request }) => {
  await elsewhere(request, { status: "destash" });
  await openList(page, SEARCH);
  await choose(page, "Archived");
  // The API recorded that one, not "Used up".
  await expect(toast(page, "Archived").getByRole("button", { name: "Gave away" })).toHaveAttribute("aria-pressed", "true");
  await undo(page, "Archived");
  await expect.poll(() => saved(request)).toBe("destash, 3, Bin 1, 5, Wedding polish");
  expect(await events()).toEqual([]);

  await elsewhere(request, { status: "archived", archiveReason: "decluttered" });
  await openList(page, SEARCH);
  await choose(page, "Destash");
  await expect(toast(page, "Moved to Destash")).toContainText("1 bottle");
  await undo(page, "Moved to Destash");
  await expect(toast(page, "Back in your archive")).toBeVisible();
  expect(await saved(request)).toBe("archived, 3, no place, 5, Wedding polish");
  expect(await events()).toEqual(["decluttered"]);
});

test("archived out of Destash in the edit form: the reason that the API recorded", async ({ page, request }) => {
  await elsewhere(request, { status: "destash" });
  await page.goto(`/polishes/detail/?id=${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Status").click();
  await page.getByRole("option", { name: "Archived" }).click();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(archivedToast(page).getByRole("button", { name: "Gave away" })).toHaveAttribute("aria-pressed", "true");
  expect(await events()).toEqual(["decluttered"]);
  await undo(page, "Gave away");
  await expect(toast(page, "is marked Destash again")).toBeVisible();
  expect(await saved(request)).toBe("destash, 3, Bin 1, 5, Wedding polish");
});

test("a polish that was on no list goes off it again, and a yes to deleting has no Undo", async ({ page, request }) => {
  await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
  for (const [item, status, says] of [
    ["Wishlist", "wishlist", "Added to your wishlist"],
    ["Destash", "destash", "Added to Destash"],
  ] satisfies [string, PolishStatus, string][]) {
    await openList(page, SEARCH);
    await choose(page, item);
    await expect(toast(page, says)).toBeVisible();
    expect((await api<Polish>(request, `/polishes/${id}`)).status).toBe(status);
    await undo(page, says);
    await expect(toast(page, "No longer on your list")).toBeVisible();
    expect(await saved(request)).toBeNull();
  }
  await elsewhere(request, { status: "wishlist" });
  await openList(page, "status=wishlist");
  await choose(page, "Remove from wishlist");
  await undo(page, "Removed from your wishlist");
  await expect(toast(page, "Back on your wishlist")).toBeVisible();
  await expect(row(page)).toBeVisible();

  await elsewhere(request, { notes: "for spring" });
  await openList(page, "status=wishlist");
  await choose(page, "Remove from wishlist");
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(toast(page, "Removed from your wishlist")).toBeVisible();
  // At once: later the message is gone, and its Undo with it.
  expect(await toast(page, "Removed from your wishlist").getByRole("button", { name: "Undo" }).count()).toBe(0);
  expect(await saved(request)).toBeNull();
});

for (const { where, open } of [
  { where: "My Collection", open: (page: Page) => openList(page, "status=wishlist") },
  { where: "Photo Match", open: openPhotoMatch },
]) {
  test(`${where}: details deleted after a yes whose answer was lost do not come back, so the next tap has no Undo`, async ({ page, request }) => {
    await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
    await elsewhere(request, { status: "wishlist", notes: "for spring" });
    await open(page, request);
    let isDown = false;
    await page.route(/\/api\/polishes\/\d+$/, async (route) => {
      if (isDown) return route.abort("connectionreset");
      if (route.request().method() !== "DELETE" || !route.request().postDataJSON().confirmed) return route.fallback();
      await route.fetch();
      isDown = true;
      return route.abort("connectionreset");
    });
    await choose(page, "Remove from wishlist");
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(1);
    expect(await saved(request)).toBeNull();
    isDown = false;
    await choose(page, "Remove from wishlist");
    await expect(toast(page, "Removed from your wishlist")).toBeVisible();
    // At once: later the message is gone, and its Undo with it.
    expect(await toast(page, "Removed from your wishlist").getByRole("button", { name: "Undo" }).count()).toBe(0);
  });
}

test("an Undo that fails can be tried again, and one whose answer is lost is looked up", async ({ page, request }) => {
  let next: "fail" | "lose" | null = null;
  await page.route(/\/api\/polishes\/\d+$/, async (route) => {
    if (route.request().method() === "GET" || next === null) return route.fallback();
    const how = next;
    next = null;
    if (how === "fail") return route.fulfill({ status: 500, json: { error: "x" } });
    await route.fetch();
    return route.abort("connectionreset");
  });
  await openList(page);
  await choose(page, "Wishlist");
  await expect(toast(page, "Moved to your wishlist")).toBeVisible();
  next = "fail";
  await undo(page, "Moved to your wishlist");
  await expect(toast(page, "was not moved back")).toContainText("Try again in a moment.");
  expect(await saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");
  next = "lose";
  await toast(page, "was not moved back").getByRole("button", { name: "Try again" }).click();
  await expect(toast(page, "Back in your collection, 3 bottles")).toBeVisible();
  expect(await saved(request)).toBe(OWNED);
});

test("Undo of Archived right after a reason was picked waits for it, and takes it back too", async ({ page, request }) => {
  await openList(page);
  await choose(page, "Archived");
  const message = archivedToast(page);
  await expect(message).toBeVisible();
  let undone = 0;
  await page.route(/\/api\/polishes\/\d+$/, async (route) => {
    const body = route.request().method() === "PUT" ? route.request().postDataJSON() : {};
    if (body.archiveReason) await new Promise((resolve) => setTimeout(resolve, 1200));
    // The first try of the Undo fails: "Try again" is about the polish with the reason as well.
    if (body.undoArchive && (undone += 1) === 1) return route.fulfill({ status: 500, json: { error: "x" } });
    return route.fallback();
  });
  await message.getByRole("button", { name: "Gave away" }).click();
  await message.getByRole("button", { name: "Undo" }).click();
  await toast(page, "is still archived").getByRole("button", { name: "Try again" }).click();
  await expect(toast(page, "is back in your collection")).toContainText("3 bottles");
  expect(await saved(request)).toBe(OWNED);
  expect(await events()).toEqual([]);
});

test("the last bottle taken off with −: one message at a time, and its Undo knows the place", async ({ page, request }) => {
  await elsewhere(request, { status: "destash", quantity: 1 });
  await openList(page, SEARCH);
  await choose(page, "Owned");
  await expect(toast(page, "Moved to your collection")).toBeVisible();
  await row(page).getByRole("button", { name: /^Remove last bottle/ }).click();
  await expect(archivedToast(page)).toBeVisible();
  // Its Undo would speak of a change "somewhere else" that was made right here.
  await expect(toast(page, "Moved to your collection")).toHaveCount(0);
  await undo(page, "Gave away");
  await expect.poll(() => saved(request)).toBe("owned, 1, Bin 1, 5, Wedding polish");

  // Archived again, added, and that taken back: the older message is gone, so nothing can bring the polish back
  // without its place.
  await row(page).getByRole("button", { name: /^Remove last bottle/ }).click();
  await expect(archivedToast(page)).toBeVisible();
  await row(page).getByRole("button", { name: `Add to collection: ${LABEL}` }).click();
  await expect(toast(page, "Moved to your collection")).toContainText("1 bottle");
  await expect(archivedToast(page)).toHaveCount(0);
  await undo(page, "Moved to your collection");
  await expect(toast(page, "Back in your archive")).toBeVisible();
  expect(await saved(request)).toBe("archived, 0, no place, 5, Wedding polish");
  expect(await events()).toEqual(["used_up"]);
  await expect(page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("Undo of the other moves: Destash to Owned, the wishlist to Archived, and a polish added with Add", async ({ page, request }) => {
  await elsewhere(request, { status: "destash" });
  await openList(page, "status=destash");
  await choose(page, "Owned");
  await expect(toast(page, "Moved to your collection")).toContainText("3 bottles");
  expect(await saved(request)).toBe(OWNED);
  await undo(page, "Moved to your collection");
  await expect(toast(page, "Back in Destash, 3 bottles")).toBeVisible();
  expect(await saved(request)).toBe("destash, 3, Bin 1, 5, Wedding polish");

  await elsewhere(request, { status: "wishlist" });
  await openList(page, "status=wishlist");
  await choose(page, "Archived");
  // It was not used up or given away: no reason to pick.
  await expect(toast(page, "Archived")).toContainText(LABEL);
  await expect(archivedToast(page)).toHaveCount(0);
  expect(await saved(request)).toBe("archived, 3, no place, 5, Wedding polish");
  await undo(page, "Archived");
  await expect(toast(page, "Back on your wishlist")).toBeVisible();
  expect(await saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");
  expect(await events()).toEqual(["wishlisted"]);
  // And the ♡ off still knows where it was before.
  expect((await api<{ polish: Polish }>(request, `/polishes/${id}`, "DELETE", { offWishlist: true })).polish).toMatchObject({
    status: "destash",
    quantity: 3,
    storagePlace: { name: "Bin 1" },
  });

  await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
  await openList(page, SEARCH);
  await row(page).getByRole("button", { name: `Add to collection: ${LABEL}` }).click();
  await expect(toast(page, "Added to your collection")).toContainText("1 bottle");
  expect((await api<Polish>(request, `/polishes/${id}`)).status).toBe("owned");
  await undo(page, "Added to your collection");
  await expect(toast(page, "No longer on your list")).toBeVisible();
  expect(await saved(request)).toBeNull();
});

test("the ♡ on a row, on and off, each with its Undo", async ({ page, request }) => {
  await elsewhere(request, { status: "archived" });
  await openList(page, SEARCH);
  await row(page).getByRole("button", { name: `Add ${LABEL} to wishlist` }).click();
  await expect(toast(page, "Moved to your wishlist")).toBeVisible();
  expect(await saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");
  await undo(page, "Moved to your wishlist");
  await expect(toast(page, "Back in your archive")).toBeVisible();
  expect(await saved(request)).toBe("archived, 3, no place, 5, Wedding polish");
  expect(await events()).toEqual(["used_up"]);

  await elsewhere(request, { undoArchive: true });
  await elsewhere(request, { status: "wishlist" });
  await openList(page, "status=wishlist");
  await row(page).getByRole("button", { name: `Remove ${LABEL} from wishlist` }).click();
  await expect(toast(page, "is off your wishlist")).toContainText("Back in your collection, 3 bottles");
  await undo(page, "is off your wishlist");
  await expect(toast(page, "Back on your wishlist")).toBeVisible();
  expect(await saved(request)).toBe("wishlist, 3, no place, 5, Wedding polish");
});

test.describe("with the keyboard alone", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("move it and take it back", async ({ page, request }) => {
    await openList(page);
    await page.getByRole("button", { name: `More actions for ${LABEL}` }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "Owned" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitemradio", { name: "Wishlist" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast(page, "Moved to your wishlist")).toBeVisible();
    await expect(row(page)).toHaveCount(0);
    // The way to the messages everywhere in the app (sonner).
    await page.keyboard.press("Alt+KeyT");
    const button = toast(page, "Moved to your wishlist").getByRole("button", { name: "Undo" });
    for (let i = 0; i < 4 && !(await button.evaluate((element) => element === document.activeElement)); i += 1) await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast(page, "Back in your collection, 3 bottles")).toBeVisible();
    expect(await saved(request)).toBe(OWNED);
    await expect(row(page)).toBeVisible();
  });
});
