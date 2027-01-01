import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, request, test, type APIRequestContext, type Locator, type Page, type Route } from "@playwright/test";
import { allUserFeatures, type Manicure, type Polish } from "swatchwatch-shared";

/**
 * The mani log (#990) at phone and desktop size. Logging, editing, photos and undo go through the
 * real API (and its blob storage) as a user made for this run, so nobody's own log or collection is
 * touched; only failures are answered here. Needs the host's Postgres, like `rapid-add.spec.ts`.
 */

interface Db {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, string>[] }>;
}
const functionsRequire = createRequire(path.join(__dirname, "../../../packages/functions/package.json"));
const { pgConfig } = functionsRequire("./tests/helpers/catalog-barcode.cjs") as { pgConfig: () => object };
const { Client } = functionsRequire("pg") as { Client: new (config: object) => Db };

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const PHOTO = path.join(__dirname, "fixtures/bottle-front.jpg");
const MIN_TOUCH = 44;

let db: Db;
let userId: string;
let api: APIRequestContext;
let red: Polish;
let blue: Polish;
/** On the user's list, but not owned. */
let notOwned: Polish;

const today = () => new Date().toLocaleDateString("en-CA");
const nameOf = (polish: Polish) => `${polish.brand} ${polish.name}`;

async function listManis(): Promise<Manicure[]> {
  return (await (await api.get(`${API}/manicures?pageSize=200`)).json()).manicures;
}

async function logMani(data: Record<string, unknown>): Promise<Manicure> {
  const response = await api.post(`${API}/manicures`, { data });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

const wearOf = async (polish: Polish): Promise<Polish> => (await api.get(`${API}/polishes/${polish.id}`)).json();

/** Lets a request to one mani through and loses its answer, for the DELETE only: the page reads the mani first. */
async function loseDeleteAnswer(route: Route) {
  if (route.request().method() !== "DELETE") return route.continue();
  await route.fetch();
  return route.abort();
}

async function addPhoto(maniId: string) {
  const image = `data:image/jpeg;base64,${readFileSync(PHOTO).toString("base64")}`;
  expect((await api.put(`${API}/manicures/${maniId}/photo`, { data: { image } })).status()).toBe(201);
}

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-manis-web-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Mani Tester')
     RETURNING user_id::text AS id`,
    [handle]
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);

  api = await request.newContext({ extraHTTPHeaders: { Authorization: `Bearer dev:${userId}` } });
  // Only with a color: another run may have left a shade without one.
  const catalog = ((await (await api.get(`${API}/polishes?category=color&pageSize=100`)).json()).polishes as Polish[]).filter((p) => p.vendorHex);
  const take = async (polish: Polish, status: string): Promise<Polish> => {
    const response = await api.put(`${API}/polishes/${polish.id}`, { data: { status, quantity: 1 } });
    expect(response.status(), await response.text()).toBe(200);
    return polish;
  };
  red = await take(catalog[0], "owned");
  blue = await take(catalog[1], "owned");
  notOwned = await take(catalog[2], "wishlist");
});

test.beforeEach(async ({ context, page }) => {
  // The page signs in as the dev user; its requests are sent as the user of this run instead.
  await context.setExtraHTTPHeaders({ Authorization: `Bearer dev:${userId}` });
  // Whatever an admin has switched off (#969).
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
});

test.afterEach(async () => {
  for (const mani of await listManis()) await api.delete(`${API}/manicures/${mani.id}`);
});

test.afterAll(async () => {
  if (userId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await api?.dispose();
  await db.end();
});

const form = (page: Page) => page.getByRole("dialog", { name: /Log a mani|Edit mani/ });
const cards = (page: Page) => page.getByRole("region", { name: /.+/ }).getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Edit the mani/ }) });

async function openLog(page: Page, query = "") {
  await page.goto(`/manis/${query}`);
  // Hidden from a screen reader while the form is open, which `?log=` can do before this looks.
  await expect(page.getByRole("heading", { name: "Mani Log", includeHidden: true })).toBeVisible();
}

async function openForm(page: Page) {
  await page.getByRole("button", { name: "Log a mani" }).first().click();
  await expect(form(page)).toBeVisible();
}

async function pick(page: Page, polish: Polish) {
  await form(page).getByLabel(/^Polishes/).fill(nameOf(polish));
  await form(page).getByRole("list", { name: "Matching polishes" }).getByRole("button", { name: nameOf(polish) }).click();
}

/** As on a phone: a mouse would stay where the toast appears, which keeps the toast there for good. */
async function press(page: Page, button: Locator) {
  if (page.viewportSize()!.width < 768) await button.tap();
  else await button.click();
}

const submit = (page: Page, name = "Log mani") => press(page, form(page).getByRole("button", { name, exact: true }));

async function expectTouchable(control: Locator) {
  const label = (await control.getAttribute("aria-label")) ?? (await control.innerText());
  // Polled: a dialog is a little smaller while it opens.
  const smallerSide = async () => {
    const box = await control.boundingBox();
    return Math.min(box?.width ?? 0, box?.height ?? 0);
  };
  await expect.poll(smallerSide, { message: label }).toBeGreaterThanOrEqual(MIN_TOUCH);
}

for (const [size, use] of Object.entries({
  "375 px": { viewport: { width: 375, height: 812 } },
  desktop: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false },
})) {
  test.describe(size, () => {
    test.use(use);

    test("log, log another, edit and delete", async ({ page }) => {
      await openLog(page);
      await expect(page.getByText("No manis yet")).toBeVisible();
      await expect(page.getByText(/marks its polishes as tried/)).toBeVisible();
      await openForm(page);
      await expect(form(page)).toContainText("Logging marks them as tried");
      await pick(page, red);
      await pick(page, blue);
      await form(page).getByLabel("Notes").fill("Two coats");
      await submit(page);
      await expect(form(page)).toHaveCount(0);
      await expect(cards(page)).toHaveCount(1);
      await expect(cards(page)).toContainText("Today");
      const words = new Date(`${today()}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
      await expect(cards(page).getByText(words).filter({ visible: true }).first(), "which day that is").toBeVisible();
      await expect(cards(page)).toContainText(nameOf(red));
      await expect(cards(page)).toContainText(nameOf(blue));

      // The day says so in words, and offers a second mani on the same date.
      const day = page.locator('button[aria-current="date"]');
      await expect(day).toHaveAccessibleName(/^\w+, \w+ \d+, \d{4}: 1 mani$/);
      await day.click();
      await page.getByRole("button", { name: "Log another" }).click();
      await expect(form(page).getByLabel("Date")).toHaveValue(today());
      await form(page).getByRole("button", { name: "Cancel" }).click();
      await expect(form(page), "nothing entered, nothing asked").toHaveCount(0);

      await page.getByRole("button", { name: /^Edit the mani/ }).click();
      await form(page).getByLabel("Notes").fill("Three coats");
      await submit(page, "Save changes");
      await expect(cards(page)).toContainText("Three coats");
      expect((await listManis()).map((mani) => mani.notes)).toEqual(["Three coats"]);

      // It can come back as it was, so it goes at once, with Undo (#1017).
      page.on("dialog", (dialog) => expect(dialog.message(), "the browser's own box").toBe(""));
      const before = (await listManis())[0];
      await press(page, page.getByRole("button", { name: /^Delete the mani/ }));
      await expect(page.getByText("No mani on this day")).toBeVisible();
      expect(await listManis()).toEqual([]);
      await press(page, page.getByRole("button", { name: "Undo" }));
      await expect(cards(page)).toContainText("Three coats");
      await expect(day).toHaveAccessibleName(/: 1 mani$/);
      const [after, ...others] = await listManis();
      expect(others).toEqual([]);
      const content = ({ wornOn, notes, polishes }: Manicure) => ({ wornOn, notes, polishes });
      expect(content(after)).toEqual(content(before));
      expect((await wearOf(red)).wearCount).toBe(1);

      await page.getByRole("button", { name: /^Delete the mani/ }).click();
      await page.getByRole("button", { name: "Show all", exact: true }).first().click();
      await expect(page.getByText("No manis yet")).toBeVisible();
      expect(await listManis()).toEqual([]);
      expect((await wearOf(red)).wearCount).toBe(0);
    });

    test("a mani that could not come back whole is asked about first, in the app's own words (#1017)", async ({ page }) => {
      const mani = await logMani({ wornOn: today(), notes: "With a photo", polishes: [{ shadeId: red.id }] });
      await addPhoto(mani.id);
      await openLog(page);
      const bin = page.getByRole("button", { name: /^Delete the mani/ });
      const question = page.getByRole("dialog", { name: "Delete today's mani?" });
      await bin.click();
      await expect(question).toContainText("Its photo is deleted too, and neither can be brought back.");
      await expect(question.getByRole("button", { name: "Keep it" })).toBeFocused();
      if (size === "375 px") for (const button of await question.getByRole("button").all()) await expectTouchable(button);
      // Back answers it like Keep it, and stays on the page.
      await page.goBack();
      await expect(question).toHaveCount(0);
      await expect(page).toHaveURL(/\/manis\/?$/);
      await expect(bin).toBeFocused();
      expect(await listManis()).toHaveLength(1);

      await bin.click();
      await question.getByRole("button", { name: "Delete" }).click();
      await expect(page.getByText("Mani deleted")).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
      await expect(page.getByText("No manis yet")).toBeVisible();
      expect(await listManis()).toEqual([]);
    });

    test("the form shows what is picked before what could be, and one filled button (#1042)", async ({ page }) => {
      await logMani({ wornOn: today(), polishes: [{ shadeId: blue.id }] });
      await openLog(page);
      // The day is marked by the tip of what was worn, which has an edge of its own in either theme.
      const day = page.getByRole("group", { name: /^Mani calendar/ }).getByRole("button", { name: /: 1 mani$/ });
      await expect(day.locator(".polish-tip")).toHaveCount(1);
      expect(await day.locator(".polish-tip").evaluate((tip) => getComputedStyle(tip, "::after").boxShadow)).not.toBe("none");
      await openForm(page);
      await pick(page, red);
      const picked = (await form(page).getByRole("button", { name: `Remove ${nameOf(red)}` }).boundingBox())!;
      const offered = (await form(page).getByRole("group", { name: "Pick without typing" }).boundingBox())!;
      expect(picked.y + picked.height).toBeLessThanOrEqual(offered.y);
      await expect(form(page).locator("[data-slot=button][data-variant=default]")).toHaveCount(1);
    });

    test("the phone's Back asks before a half-filled mani is lost, and closes an empty form (#1017)", async ({ page }) => {
      await page.goto("/dashboard/");
      await openLog(page);
      await openForm(page);
      await form(page).getByLabel("Notes").fill("Half an hour of typing");
      const question = page.getByRole("dialog", { name: "Discard this mani?" });
      await page.goBack();
      await expect(question).toBeVisible();
      await expect(page).toHaveURL(/\/manis\/?$/);
      // Back again keeps editing; and once more asks again.
      await page.goBack();
      await expect(question).toHaveCount(0);
      await expect(form(page).getByLabel("Notes")).toHaveValue("Half an hour of typing");
      await page.goBack();
      await question.getByRole("button", { name: "Discard" }).click();
      await expect(form(page)).toHaveCount(0);

      // Nothing entered: Back closes the form and nothing else.
      await openForm(page);
      await page.goBack();
      await expect(form(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/manis\/?$/);

      // Closed any other way, no step is left behind: the next Back leaves the page.
      await openForm(page);
      await pick(page, red);
      await submit(page);
      await expect(cards(page)).toHaveCount(1);
      await page.goBack();
      await expect(page).toHaveURL(/\/dashboard\/?$/);
    });

    test("Back closes the form a link had opened, and the address is clean afterwards (#1017)", async ({ page }) => {
      await page.goto("/dashboard/");
      await openLog(page, `?log=${red.id}`);
      await expect(form(page).getByRole("button", { name: `Remove ${nameOf(red)}` })).toBeVisible();
      await page.goBack();
      await expect(form(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/manis\/?$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/dashboard\/?$/);
    });

    test("offline, nothing was sent, and the question does not say that it may have been (#1017)", async ({ page, context }) => {
      test.skip(size !== "375 px", "the same on every screen; one run is enough");
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await context.setOffline(true);
      await submit(page);
      await expect(form(page).getByRole("alert")).toContainText("You're offline");
      await page.keyboard.press("Escape");
      const question = page.getByRole("dialog", { name: "Discard this mani?" });
      await expect(question).toContainText("What you entered here will be lost.");
      await expect(page.getByText(/may already be in your log/)).toHaveCount(0);
      await question.getByRole("button", { name: "Keep editing" }).click();
      await context.setOffline(false);
      await submit(page);
      await expect(cards(page)).toHaveCount(1);
      expect(await listManis()).toHaveLength(1);
    });

    test("an edit that could not even read the mani does not claim that it may be saved (#1017)", async ({ page }) => {
      test.skip(size !== "375 px", "the same on every screen; one run is enough");
      await logMani({ wornOn: today(), notes: "As it was", polishes: [{ shadeId: red.id }] });
      await openLog(page);
      await page.getByRole("button", { name: /^Edit the mani/ }).click();
      await form(page).getByLabel("Notes").fill("Mine");
      await page.route(/\/api\/manicures\/\d+$/, (route) => route.abort());
      await submit(page, "Save changes");
      await expect(form(page).getByRole("alert")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Discard your changes?" })).toContainText("The mani stays as it was.");
      expect((await listManis())[0].notes).toBe("As it was");
    });

    test("polishes can be picked without typing: worn last, then the newest (#1017)", async ({ page }) => {
      await logMani({ wornOn: "2026-11-02", polishes: [{ shadeId: blue.id }] });
      await openLog(page);
      await openForm(page);
      const quick = form(page).getByRole("group", { name: "Pick without typing" });
      const wornLast = quick.getByRole("list", { name: "Worn last" }).getByRole("button", { name: `Add ${nameOf(blue)}` });
      const newest = quick.getByRole("list", { name: "Newest in your collection" }).getByRole("button", { name: `Add ${nameOf(red)}` });
      await expect(quick.getByRole("button")).toHaveCount(2);
      if (size === "375 px") for (const chip of [wornLast, newest]) await expectTouchable(chip);
      await newest.click();
      await wornLast.click();
      await expect(form(page).getByRole("button", { name: /^Remove/ })).toHaveCount(2);
      await expect(quick, "nothing left to offer").toHaveCount(0);
      await submit(page);
      await expect(form(page)).toHaveCount(0);
      const [logged] = await listManis();
      expect(logged.polishes.map((polish) => polish.shadeId)).toEqual([red.id, blue.id]);
    });

    test("a mani deleted or edited in another tab is not deleted or overwritten here (#1017)", async ({ page }) => {
      test.skip(size !== "375 px", "the same on every screen; one run is enough");
      const [first, second] = [
        await logMani({ wornOn: today(), notes: "First", polishes: [{ shadeId: red.id }] }),
        await logMani({ wornOn: "2026-11-02", notes: "Second", polishes: [{ shadeId: red.id }] }),
      ];
      await openLog(page);
      await expect(cards(page)).toHaveCount(2);
      const card = (notes: string) => cards(page).filter({ hasText: notes });

      // By touch, as on this phone: a mouse left on the button would keep the toast that lands there.
      // Deleted there, deleted again here: gone once, and no Undo that would bring it back.
      await api.delete(`${API}/manicures/${first.id}`);
      await card("First").getByRole("button", { name: /^Delete the mani/ }).tap();
      await expect(page.getByText("That mani was already deleted")).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
      await expect(cards(page)).toHaveCount(1);
      expect((await wearOf(red)).wearCount).toBe(1);

      // Edited there: not deleted, and shown as it is now.
      await api.patch(`${API}/manicures/${second.id}`, { data: { notes: "Edited there" } });
      await card("Second").getByRole("button", { name: /^Delete the mani/ }).tap();
      await expect(page.getByText(/It was changed somewhere else\. Look at how it is now/)).toBeVisible();
      await expect(card("Edited there")).toHaveCount(1);
      expect(await listManis()).toHaveLength(1);

      // An edit on top of an edit: nothing is written until the user has seen it.
      await card("Edited there").getByRole("button", { name: /^Edit the mani/ }).click();
      await api.patch(`${API}/manicures/${second.id}`, { data: { notes: "Edited again" } });
      await form(page).getByLabel("Notes").fill("Mine");
      await submit(page, "Save changes");
      await expect(form(page).getByRole("alert")).toContainText("changed somewhere else, so nothing was saved");
      expect((await listManis())[0].notes).toBe("Edited again");
      await form(page).getByRole("button", { name: "Show how it is now" }).click();
      await expect(form(page).getByLabel("Notes")).toHaveValue("Edited again");
      await expect(form(page).getByRole("alert")).toHaveCount(0);
      await form(page).getByLabel("Notes").fill("Both");
      await submit(page, "Save changes");
      await expect(card("Both")).toHaveCount(1);

      // Saving a second time keeps this form's version, once the user knows.
      await card("Both").getByRole("button", { name: /^Edit the mani/ }).click();
      await api.patch(`${API}/manicures/${second.id}`, { data: { notes: "There" } });
      await form(page).getByLabel("Notes").fill("Here");
      await submit(page, "Save changes");
      await expect(form(page).getByRole("alert")).toBeVisible();
      await submit(page, "Save changes");
      await expect(card("Here")).toHaveCount(1);
      expect((await listManis())[0].notes).toBe("Here");

      // Deleted there while it is open here.
      await card("Here").getByRole("button", { name: /^Edit the mani/ }).click();
      await api.delete(`${API}/manicures/${second.id}`);
      await form(page).getByLabel("Notes").fill("Too late");
      await submit(page, "Save changes");
      await expect(form(page).getByRole("alert")).toContainText("This mani was deleted somewhere else");
      await page.keyboard.press("Escape");
      const question = page.getByRole("dialog", { name: "Discard your changes?" });
      await expect(question).toContainText("deleted somewhere else");
      await question.getByRole("button", { name: "Discard" }).click();
      await expect(page.getByText("No manis yet")).toBeVisible();
      expect(await listManis()).toEqual([]);
    });

    test("a polish archived in another tab is named, and the rest can be logged (#1017)", async ({ page }) => {
      test.skip(size !== "375 px", "the same on every screen; one run is enough");
      // By its link, which opens the form for this polish: the form stays when the polish goes.
      await openLog(page, `?log=${blue.id}`);
      await expect(form(page).getByRole("button", { name: `Remove ${nameOf(blue)}` })).toBeVisible();
      await pick(page, red);
      await form(page).getByLabel("Notes").fill("Kept");
      await api.put(`${API}/polishes/${blue.id}`, { data: { status: "archived" } });
      try {
        await submit(page);
        await expect(form(page).getByRole("alert")).toContainText(`${nameOf(blue)} is archived, so it can't be logged as worn.`);
        expect(await listManis()).toEqual([]);
        await form(page).getByRole("button", { name: `Remove ${nameOf(blue)}` }).click();
        await expect(form(page).getByLabel("Notes")).toHaveValue("Kept");
        await submit(page);
        await expect(cards(page)).toHaveCount(1);
        expect((await listManis())[0].polishes.map((polish) => polish.shadeId)).toEqual([red.id]);

        // The same in an edit: the polish is the reason, not the mani.
        await api.put(`${API}/polishes/${blue.id}`, { data: { status: "owned", quantity: 1 } });
        await page.reload();
        await page.getByRole("button", { name: /^Edit the mani/ }).click();
        await pick(page, blue);
        await api.delete(`${API}/polishes/${blue.id}`, { data: { confirmed: true } });
        await submit(page, "Save changes");
        await expect(form(page).getByRole("alert")).toContainText(`${nameOf(blue)} is no longer in your collection`);
        expect((await listManis())[0].polishes).toHaveLength(1);
      } finally {
        await api.put(`${API}/polishes/${blue.id}`, { data: { status: "owned", quantity: 1 } });
      }
    });

    test("an undo of a mani that is gone or changed says so, and changes nothing (#1017)", async ({ page }) => {
      test.skip(size !== "375 px", "the same on every screen; one run is enough");
      await page.goto(`/polishes/detail/?id=${red.id}`);
      const log = page.getByRole("button", { name: `Log today's mani with ${nameOf(red)}` }).first();
      await log.click();
      await expect(page.getByTestId("wear-history")).toContainText("Worn 1 time");
      await api.delete(`${API}/manicures/${(await listManis())[0].id}`);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByText("That mani was already removed")).toBeVisible();
      await expect(page.getByTestId("wear-history")).toContainText("Not worn yet");

      await log.click();
      await expect(page.getByTestId("wear-history")).toContainText("Worn 1 time");
      const [mani] = await listManis();
      await api.patch(`${API}/manicures/${mani.id}`, { data: { notes: "Written there" } });
      // The first mani's message may still be fading out.
      await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(1);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByText(/changed somewhere else since/)).toBeVisible();
      expect((await listManis()).map(({ notes }) => notes)).toEqual(["Written there"]);
    });

    test("a mani worn from a saved look keeps its name, and the look says when it was worn (#1015)", async ({ page }) => {
      const step = (label: string, polish: Polish, hex: string) => ({
        role: label === "Base" ? "base" : "accent",
        label,
        hex,
        source: "owned",
        shadeId: polish.id,
        brand: polish.brand,
        name: polish.name,
      });
      const look = {
        id: `french-modern:${red.id},${blue.id}`,
        templateId: "french-modern",
        name: "Court date",
        vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: false },
        steps: [step("Base", red, "#C4113C"), step("Tip", blue, "#1F3A93")],
      };
      const saved = await api.post(`${API}/looks`, { data: look });
      expect(saved.status(), await saved.text()).toBe(201);
      try {
        await page.goto("/polishes/looks/?view=saved");
        const card = page.getByRole("region", { name: "Saved looks" }).getByRole("listitem");
        await expect(card).toContainText("French Modern · Work · Soft");
        await expect(card).not.toContainText("Worn");
        await page.getByRole("button", { name: "Wear Court date" }).click();
        await expect(form(page)).toContainText("Look: Court date");
        await submit(page);
        await expect(form(page)).toHaveCount(0);
        await expect(card).toContainText("Worn once, on");
        expect((await listManis()).map((mani) => mani.look)).toEqual([{ key: look.id, name: "Court date" }]);

        await openLog(page);
        await expect(cards(page)).toContainText("Look: Court date");
        await page.getByRole("button", { name: /^Edit the mani/ }).click();
        await expect(form(page)).toContainText("Look: Court date");
        await form(page).getByLabel("Notes").fill("Went well");
        await submit(page, "Save changes");
        await expect(cards(page)).toContainText("Went well");
        await expect(cards(page)).toContainText("Look: Court date");

        await page.getByRole("button", { name: /^Delete the mani/ }).click();
        await page.getByRole("button", { name: "Undo" }).click();
        await expect(cards(page)).toContainText("Look: Court date");
      } finally {
        await api.delete(`${API}/looks?key=${encodeURIComponent(look.id)}`);
      }
    });

    test("a photo shows as a small copy, opens larger and can be removed", async ({ page }) => {
      const photoRequests: string[] = [];
      page.on("request", (req) => {
        if (req.method() === "GET" && req.url().includes("/api/images/v3.")) photoRequests.push(req.url());
      });
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await form(page).locator('input[type="file"]').first().setInputFiles(PHOTO);
      await expect(form(page).getByAltText("New mani photo")).toBeVisible();
      await submit(page);

      const tile = page.getByRole("button", { name: /^Open the photo of the mani from \w+, / });
      await expect(tile).toBeVisible();
      expect(photoRequests.length).toBeGreaterThan(0);
      for (const url of photoRequests) expect(url).toContain("w=240&h=240");

      await tile.click();
      const viewer = page.getByRole("dialog", { name: /^Mani from/ });
      await expect(viewer.getByRole("img")).toBeVisible();
      const width = await viewer.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth);
      expect(width, "the full photo, not the tile's copy").toBeGreaterThan(240);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: /^Edit the mani/ }).click();
      await form(page).getByRole("button", { name: "Remove photo" }).click();
      await submit(page, "Save changes");
      await expect(form(page)).toHaveCount(0);
      await expect(tile).toHaveCount(0);
      expect((await listManis())[0].photoUrl).toBeNull();
    });

    test("closing a changed form asks first, and it cannot close while it saves", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await form(page).getByLabel("Notes").fill("Half an hour of typing");
      const question = page.getByRole("dialog", { name: "Discard this mani?" });
      await page.keyboard.press("Escape");
      await expect(question.getByRole("button", { name: "Keep editing" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(question).toHaveCount(0);
      await expect(form(page).getByLabel("Notes")).toHaveValue("Half an hour of typing");
      await page.mouse.click(4, 4); // outside the form
      await expect(question).toBeVisible();
      await question.getByRole("button", { name: "Keep editing" }).click();

      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route("**/api/manicures", async (route) => {
        await held;
        await route.continue();
      });
      await submit(page);
      await expect(form(page).getByRole("button", { name: "Saving…" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await form(page).getByRole("button", { name: "Close" }).click();
      await expect(question).toHaveCount(0);
      await expect(form(page)).toBeVisible();
      answer();
      await expect(form(page)).toHaveCount(0);
      await expect(cards(page)).toHaveCount(1);

      await openForm(page);
      await form(page).getByLabel("Notes").fill("Not this one");
      await page.keyboard.press("Escape");
      await question.getByRole("button", { name: "Discard" }).click();
      await expect(form(page)).toHaveCount(0);
      expect(await listManis()).toHaveLength(1);
    });

    test("a photo that fails to upload stays in the form to be tried again", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await form(page).locator('input[type="file"]').first().setInputFiles(PHOTO);
      await expect(form(page).getByAltText("New mani photo")).toBeVisible();
      await page.route("**/api/manicures/*/photo", (route) =>
        route.fulfill({ status: 503, json: { error: "Photo storage is not configured" } })
      );
      await submit(page);
      await expect(form(page).getByRole("alert")).toContainText("The mani is saved, but its photo isn't.");
      await expect(form(page).getByAltText("New mani photo")).toBeVisible();

      // Leaving now would lose the photo, so that asks too.
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Keep editing" }).click();

      await page.unroute("**/api/manicures/*/photo");
      await submit(page, "Retry photo");
      await expect(form(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Open the photo/ })).toBeVisible();
      const manis = await listManis();
      expect(manis).toHaveLength(1);
      expect(manis[0].photoUrl).not.toBeNull();
    });

    test("a retry after a lost answer keeps one mani, with what the form says now", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      let attempts = 0;
      await page.route("**/api/manicures", async (route) => {
        attempts += 1;
        if (attempts > 1) return route.continue();
        await route.fetch(); // the server logs it…
        return route.abort(); // …and the phone never hears of it
      });
      await submit(page);
      await expect(form(page).getByRole("alert")).toBeVisible();
      await form(page).getByLabel("Notes").fill("Added before trying again");
      await submit(page);
      await expect(form(page)).toHaveCount(0);
      const manis = await listManis();
      expect(manis.map((mani) => mani.notes)).toEqual(["Added before trying again"]);
      const polish: Polish = await (await api.get(`${API}/polishes/${red.id}`)).json();
      expect(polish.wearCount).toBe(1);
    });

    test("a retry with nothing changed leaves an edit from elsewhere alone", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      let attempts = 0;
      await page.route("**/api/manicures", async (route) => {
        attempts += 1;
        if (attempts > 1) return route.continue();
        await route.fetch();
        return route.abort();
      });
      await submit(page);
      await expect(form(page).getByRole("alert")).toBeVisible();
      const [mani] = await listManis();
      await api.patch(`${API}/manicures/${mani.id}`, { data: { notes: "Edited on another device" } });
      await submit(page);
      await expect(form(page)).toHaveCount(0);
      expect((await listManis()).map((m) => m.notes)).toEqual(["Edited on another device"]);
    });

    test("a retry keeps the photo another device added meanwhile", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      let attempts = 0;
      await page.route("**/api/manicures", async (route) => {
        attempts += 1;
        if (attempts > 1) return route.continue();
        await route.fetch();
        return route.abort();
      });
      await submit(page);
      await expect(form(page).getByRole("alert")).toBeVisible();
      const [mani] = await listManis();
      await addPhoto(mani.id);
      await submit(page);
      await expect(form(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Open the photo/ })).toBeVisible();
      expect((await listManis())[0].photoUrl).not.toBeNull();
    });

    test("what was confirmed once is sent again after a save without an answer", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await form(page).getByLabel("Notes").fill("A");
      await form(page).locator('input[type="file"]').first().setInputFiles(PHOTO);
      await expect(form(page).getByAltText("New mani photo")).toBeVisible();
      await page.route("**/api/manicures/*/photo", (route) => route.fulfill({ status: 503, json: { error: "x" } }));
      await submit(page);
      await expect(form(page).getByRole("button", { name: "Retry photo" })).toBeEnabled();

      const patched = /\/api\/manicures\/\d+$/;
      await page.route(patched, async (route) => {
        if (route.request().method() === "GET") return route.continue();
        await route.fetch();
        await route.abort();
      });
      await form(page).getByLabel("Notes").fill("B");
      await submit(page, "Save changes");
      await expect(form(page).getByRole("alert")).toBeVisible();
      expect((await listManis())[0].notes).toBe("B");
      await page.unroute(patched);
      await page.unroute("**/api/manicures/*/photo");
      await form(page).getByLabel("Notes").fill("A");
      await submit(page, "Retry photo");
      await expect(form(page)).toHaveCount(0);
      expect((await listManis())[0].notes).toBe("A");
    });

    test("removing a photo whose upload got no answer removes it from the mani", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await form(page).locator('input[type="file"]').first().setInputFiles(PHOTO);
      await expect(form(page).getByAltText("New mani photo")).toBeVisible();
      await page.route("**/api/manicures/*/photo", async (route) => {
        await route.fetch();
        await route.abort();
      });
      await submit(page);
      await expect(form(page).getByRole("button", { name: "Retry photo" })).toBeEnabled();
      expect((await listManis())[0].photoUrl, "the upload got through").not.toBeNull();
      await page.unroute("**/api/manicures/*/photo");
      await form(page).getByRole("button", { name: "Remove photo" }).click();
      await form(page).locator('button[type="submit"]').click();
      await expect(form(page)).toHaveCount(0);
      expect((await listManis())[0].photoUrl).toBeNull();
    });

    test("a refresh that ends after Show more keeps the page it brought", async ({ page }) => {
      for (let i = 0; i < 25; i += 1) await logMani({ wornOn: "2026-11-02", notes: `Mani ${i}`, polishes: [{ shadeId: red.id }] });
      await openLog(page);
      await expect(cards(page)).toHaveCount(20);
      const gate = () => {
        let open = () => {};
        const opened = new Promise<void>((resolve) => (open = resolve));
        return { open, opened };
      };
      const more = gate();
      const refresh = gate();
      await page.route("**/api/manicures?*", async (route) => {
        const query = new URL(route.request().url()).searchParams;
        if (query.get("page") === "2") await more.opened;
        else if (!query.has("from") && query.get("pageSize") === "20") await refresh.opened;
        await route.continue();
      });
      await page.getByRole("button", { name: /^Show more/ }).click();
      await page.getByRole("button", { name: /^Delete the mani/ }).first().click();
      await expect(cards(page)).toHaveCount(19);
      more.open();
      // The delete moved the server's pages up by one, so one row is missing until the refresh is in.
      await expect(cards(page)).toHaveCount(23);
      const settled = page.waitForResponse((response) => response.url().includes("pageSize=40"));
      refresh.open();
      await settled;
      await expect(cards(page)).toHaveCount(24);
      await expect(page.getByRole("button", { name: /^Show more/ })).toHaveCount(0);
    });

    test("a refresh keeps more than the 200 manis one request can bring", async ({ page }) => {
      let rows = Array.from({ length: 230 }, (_, i) => ({
        id: String(1000 - i),
        wornOn: "2026-06-01",
        notes: null,
        photoImageId: null,
        photoUrl: null,
        polishes: [{ shadeId: red.id, inventoryItemId: null, role: "color", position: 0, brand: red.brand, name: red.name }],
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z",
      }));
      let holdPage11 = Promise.resolve();
      let holdRefresh = Promise.resolve();
      await page.route("**/api/manicures?*", async (route) => {
        const query = new URL(route.request().url()).searchParams;
        if (query.has("from")) return route.fulfill({ json: { manicures: [], total: 0, page: 1, pageSize: 200 } });
        const [number, size] = [Number(query.get("page")), Number(query.get("pageSize"))];
        if (number === 11) await holdPage11;
        if (size === 200) await holdRefresh;
        const manicures = rows.slice((number - 1) * size, number * size);
        return route.fulfill({ json: { manicures, total: rows.length, page: number, pageSize: size } });
      });
      await page.route("**/api/manicures/1000", (route) => {
        if (route.request().method() === "GET") return route.fulfill({ json: rows[0] });
        rows = rows.slice(1);
        return route.fulfill({ json: { message: "Manicure deleted", id: "1000", wearStats: [] } });
      });
      await openLog(page);
      const more = page.getByRole("button", { name: /^Show more/ });
      for (let shown = 20; shown < 200; shown += 20) {
        await expect(cards(page)).toHaveCount(shown);
        await more.click();
      }
      await expect(cards(page)).toHaveCount(200);

      let bringPage11 = () => {};
      let endRefresh = () => {};
      holdPage11 = new Promise((resolve) => (bringPage11 = resolve));
      holdRefresh = new Promise((resolve) => (endRefresh = resolve));
      await more.click();
      await page.getByRole("button", { name: /^Delete the mani/ }).first().click();
      await expect(cards(page)).toHaveCount(199);
      bringPage11();
      await expect(cards(page)).toHaveCount(219);
      endRefresh();
      await expect(cards(page)).toHaveCount(220);
      await expect(more).toHaveText("Show more (9 older)");
    });

    test("the month and the day are in the address: a reload and Back bring them back", async ({ page }) => {
      await logMani({ wornOn: "2026-09-16", notes: "In September", polishes: [{ shadeId: red.id }] });
      await openLog(page, `?shade=${red.id}`);
      const september = page.getByRole("group", { name: "Mani calendar, September 2026" });
      while (!(await september.isVisible())) await page.getByRole("button", { name: /^Previous month/ }).click();
      await september.getByRole("button", { name: /: 1 mani$/ }).click();
      await expect(page).toHaveURL(new RegExp(`shade=${red.id}&month=2026-09&day=2026-09-16$`));

      await page.reload();
      await expect(september).toBeVisible();
      await expect(cards(page)).toContainText("In September");
      await cards(page).getByRole("link", { name: new RegExp(nameOf(red)) }).click();
      await page.getByRole("main").getByRole("link", { name: "Mani Log", exact: true }).click();
      await expect(page).toHaveURL(/day=2026-09-16$/);
      await expect(page.getByRole("heading", { name: "Wednesday, September 16, 2026" })).toBeVisible();

      await page.getByRole("link", { name: "Show all manis" }).click();
      await expect(page).toHaveURL(/\/manis\/?\?month=2026-09&day=2026-09-16$/);
      await page.getByRole("button", { name: "Back to this month" }).click();
      await expect(page).toHaveURL(/\/manis\/?$/);

      // Nothing possible: the plain page.
      await openLog(page, "?month=2031-01&day=2026-02-30");
      await expect(page.locator('button[aria-current="date"]')).toBeVisible();
      await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    });

    test("leaving after a lost answer says the mani may be logged, and shows it", async ({ page }) => {
      await openLog(page);
      await openForm(page);
      await pick(page, red);
      await page.route("**/api/manicures", async (route) => {
        await route.fetch();
        await route.abort();
      });
      await submit(page);
      await expect(form(page).getByRole("alert")).toBeVisible();
      await page.keyboard.press("Escape");
      const question = page.getByRole("dialog", { name: "Leave without an answer?" });
      await expect(question).toContainText("may already be in your log");
      await question.getByRole("button", { name: "Leave" }).click();
      await expect(form(page)).toHaveCount(0);
      await expect(cards(page)).toHaveCount(1);
    });

    test("a delete whose answer was lost, or that came too late, leaves the log right", async ({ page }) => {
      for (const notes of ["First", "Second"]) await logMani({ wornOn: today(), notes, polishes: [{ shadeId: red.id }] });
      await openLog(page);
      await expect(cards(page)).toHaveCount(2);
      const remove = (notes: string) => cards(page).filter({ hasText: notes }).getByRole("button", { name: /^Delete the mani/ }).click();

      // Only the answer is lost: the page looks again, sees that it is gone, and has the Undo.
      await page.route("**/api/manicures/*", loseDeleteAnswer);
      await remove("First");
      await expect(page.getByText("Mani deleted")).toBeVisible();
      await expect(cards(page)).toHaveCount(1);
      await page.unroute("**/api/manicures/*");
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(cards(page)).toHaveCount(2);

      // No connection from then on: trying again finds out what happened, still with the Undo.
      let down = false;
      await page.route("**/api/manicures/*", async (route) => {
        if (route.request().method() === "DELETE") {
          await route.fetch();
          down = true;
        }
        return down ? route.abort() : route.continue();
      });
      await remove("First");
      const failed = page.locator("[data-sonner-toast]").filter({ hasText: "The delete may not have worked" });
      await expect(failed).toBeVisible();
      await page.unroute("**/api/manicures/*");
      await failed.getByRole("button", { name: "Try again" }).click();
      const undone = page.locator("[data-sonner-toast]").filter({ hasText: "Mani deleted" }).filter({ has: page.getByRole("button", { name: "Undo" }) });
      await undone.last().getByRole("button", { name: "Undo" }).click();
      await expect(cards(page)).toHaveCount(2);
      await remove("First");
      await expect(cards(page)).toHaveCount(1);

      // The mani could not even be read: nothing was sent, and nothing else is claimed.
      await page.route("**/api/manicures/*", (route) => route.abort());
      await remove("Second");
      await expect(page.getByText("The mani wasn't deleted")).toBeVisible();
      await expect(cards(page)).toHaveCount(1);
      await page.unroute("**/api/manicures/*");

      const [second] = await listManis();
      await api.delete(`${API}/manicures/${second.id}`);
      await remove("Second");
      await expect(page.getByText("That mani was already deleted")).toBeVisible();
      await expect(page.getByText("No manis yet")).toBeVisible();
    });

    test("the form opened before the collection is in still gets the polish the log is limited to", async ({ page }) => {
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route("**/api/polishes?*", async (route) => {
        await held;
        await route.continue();
      });
      await openLog(page, `?shade=${red.id}`);
      await openForm(page);
      await expect(form(page).getByPlaceholder("Loading your collection…")).toBeVisible();
      answer();
      await expect(form(page).getByRole("button", { name: `Remove ${nameOf(red)}` })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(form(page), "nothing entered, nothing asked").toHaveCount(0);
    });

    test("any earlier month can be reached, and the future cannot be logged", async ({ page }) => {
      const long = new Date();
      long.setUTCMonth(long.getUTCMonth() - 14, 15);
      const wornOn = long.toISOString().slice(0, 10);
      await logMani({ wornOn, notes: "Long ago", polishes: [{ shadeId: red.id }] });
      await openLog(page);
      await expect(page.getByRole("button", { name: /^Next month/ })).toBeDisabled();
      for (let i = 0; i < 14; i += 1) await page.getByRole("button", { name: /^Previous month/ }).click();
      const month = long.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      const calendar = page.getByRole("group", { name: `Mani calendar, ${month}` });
      await calendar.getByRole("button", { name: /: 1 mani$/ }).click();
      await expect(cards(page)).toContainText("Long ago");
      await page.getByRole("button", { name: "Back to this month" }).click();
      await expect(page.locator('button[aria-current="date"]')).toBeVisible();

      const tomorrow = new Date(`${today()}T00:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      await openForm(page);
      await pick(page, red);
      await expect(form(page).getByLabel("Date")).toHaveAttribute("max", today());
      await form(page).evaluate((dialog) => dialog.querySelector("form")!.setAttribute("novalidate", ""));
      await form(page).getByLabel("Date").fill(tomorrow.toISOString().slice(0, 10));
      await submit(page);
      await expect(form(page).getByRole("alert")).toContainText("can't be in the future");
    });

    test("the link from a polish opens the form only for a polish that can be logged", async ({ page }) => {
      await openLog(page, `?log=${red.id}`);
      await expect(form(page).getByRole("button", { name: `Remove ${nameOf(red)}` })).toBeVisible();
      await form(page).getByRole("button", { name: "Cancel" }).click();
      await expect(form(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/log=/);

      await openLog(page, `?log=${notOwned.id}`);
      await expect(page.getByText("Only polishes you own can be logged as worn")).toBeVisible();
      await expect(form(page)).toHaveCount(0);
      await openForm(page);
      await form(page).getByLabel(/^Polishes/).fill(nameOf(notOwned));
      await expect(form(page).getByText("No polish you own matches.")).toBeVisible();
    });

    test("failures and empty views say what is true and can be tried again", async ({ page }) => {
      await logMani({ wornOn: today(), polishes: [{ shadeId: red.id }] });
      let failing = true;
      const failWhile = (route: Parameters<Parameters<Page["route"]>[1]>[0]) =>
        failing ? route.fulfill({ status: 500, json: { error: "The server had a problem." } }) : route.continue();
      await page.route("**/api/manicures?*", failWhile);

      // Nothing loaded yet.
      await openLog(page);
      await expect(page.getByText("Your mani log didn't load")).toBeVisible();
      failing = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(cards(page)).toHaveCount(1);

      // A refresh after a write that worked: what is on screen stays, with the write in it.
      failing = true;
      await openForm(page);
      await pick(page, blue);
      await submit(page);
      await expect(page.getByRole("alert").filter({ hasText: "This may be out of date" })).toBeVisible();
      await expect(cards(page)).toHaveCount(2);
      failing = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByText("This may be out of date")).toHaveCount(0);
      await expect(cards(page)).toHaveCount(2);

      // Limited to a polish that is in no mani.
      await openLog(page, `?shade=${notOwned.id}`);
      await expect(page.getByText("No manis yet")).toHaveCount(0);
      await expect(page.getByText(/^No manis with .+ yet$/)).toBeVisible();
      await page.getByRole("link", { name: "Show all manis" }).first().click();
      await expect(cards(page)).toHaveCount(2);

      // The collection behind the picker.
      let collectionFails = true;
      await page.route("**/api/polishes?*", (route) =>
        collectionFails ? route.fulfill({ status: 500, json: { error: "The server had a problem." } }) : route.continue()
      );
      await openLog(page);
      await openForm(page);
      await expect(form(page).getByRole("alert")).toContainText("Your collection didn't load");
      collectionFails = false;
      await form(page).getByRole("button", { name: "Try again" }).click();
      await pick(page, red);
    });

    test("a slow answer for one filter does not replace the next one", async ({ page }) => {
      await logMani({ wornOn: today(), notes: "Red one", polishes: [{ shadeId: red.id }] });
      await logMani({ wornOn: today(), notes: "Blue one", polishes: [{ shadeId: blue.id }] });
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route(`**/api/manicures?*shadeId=${red.id}*`, async (route) => {
        await held;
        await route.continue();
      });
      await openLog(page, `?shade=${red.id}`);
      await expect(page.getByText("Loading your mani log…")).toBeVisible();
      await page.getByRole("link", { name: "Show all manis" }).click();
      await expect(cards(page)).toHaveCount(2);
      const late = page.waitForResponse((response) => response.url().includes(`shadeId=${red.id}`));
      answer();
      await late;
      await expect(cards(page)).toHaveCount(2);
    });

    test("a photo that does not load says so, and a tap asks again", async ({ page }) => {
      const mani = await logMani({ wornOn: today(), polishes: [{ shadeId: red.id }] });
      await addPhoto(mani.id);
      await page.route("**/api/images/v3.*", (route) => route.fulfill({ status: 500, json: { error: "x" } }));
      await openLog(page);
      const retry = page.getByRole("button", { name: /^Photo of the mani from .+ didn't load\. Retry$/ });
      await expect(retry).toContainText("Photo didn't load");
      await page.unroute("**/api/images/v3.*");
      await retry.click();
      await expect(page.getByRole("button", { name: /^Open the photo/ })).toBeVisible();
    });

    test("a photo whose link has expired gets a new one, large and in the form", async ({ page }) => {
      const mani = await logMani({ wornOn: today(), polishes: [{ shadeId: red.id }] });
      await addPhoto(mani.id);
      // Links differ only from one quarter of an hour to the next, so new ones are marked here.
      let link = "first";
      const mark = (body: string) => body.replace(/"photoUrl":"([^"]+)"/g, `"photoUrl":"$1?link=${link}"`);
      await page.route(/\/api\/manicures(\/\d+)?(\?.*)?$/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: mark(await response.text()) });
      });
      let refused = "none";
      await page.route("**/api/images/v3.*", (route) =>
        route.request().url().includes(`link=${refused}`)
          ? route.fulfill({ status: 403, json: { error: "Forbidden" } })
          : route.continue()
      );
      await openLog(page);
      const tile = page.getByRole("button", { name: /^Open the photo/ });
      await expect(tile).toBeVisible();
      refused = "first"; // the hour is over
      link = "second";
      await tile.click();
      const viewer = page.getByRole("dialog", { name: /^Mani from/ });
      await viewer.getByRole("button", { name: /Retry$/ }).click();
      await expect(viewer.getByRole("img")).toBeVisible();
      await page.keyboard.press("Escape");

      refused = "second";
      link = "third";
      await page.getByRole("button", { name: /^Edit the mani/ }).click();
      await form(page).getByRole("button", { name: /Retry$/ }).click();
      await expect(form(page).getByAltText("Mani photo")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(form(page), "a new link is not a change").toHaveCount(0);
    });

    test("one tap logs today's mani once, and Undo takes it back", async ({ page }) => {
      await page.goto(`/polishes/detail/?id=${red.id}`);
      await expect(page.getByRole("heading", { name: red.name })).toBeVisible();
      const button = page.getByRole("button", { name: `Log today's mani with ${nameOf(red)}` });
      // One, at the top; the wear card leads to the form for anything else (#1039).
      await expect(button).toHaveCount(1);
      await expect(page.getByTestId("wear-history").getByRole("link", { name: "Log another day, or with more polishes" })).toBeVisible();
      await button.dblclick();
      await expect(page.getByText("Logged today's mani")).toBeVisible();
      await expect(button).toHaveCount(1);
      await button.click();
      await expect(page.getByText("Already in today's log")).toBeVisible();

      // Also after leaving the page and coming back.
      await page.goto("/manis/");
      await expect(cards(page)).toHaveCount(1);
      await page.goto(`/polishes/detail/?id=${red.id}`);
      await button.click();
      await expect(page.getByText("Already in today's log")).toBeVisible();
      expect(await listManis()).toHaveLength(1);
      await expect(page.getByTestId("wear-history")).toContainText("Worn 1 time");
      // The undo works, but its answer is lost; a tap then logs a new mani, which a second try at the
      // undo must not make the page forget.
      let down = false;
      await page.route("**/api/manicures/*", async (route) => {
        if (route.request().method() === "DELETE") {
          await route.fetch();
          down = true;
        }
        return down ? route.abort() : route.continue();
      });
      await page.getByRole("button", { name: "Undo" }).click();
      const failed = page.getByText("The mani wasn't removed");
      await expect(failed).toBeVisible();
      expect(await listManis()).toEqual([]);
      await page.unroute("**/api/manicures/*");
      await button.first().click();
      await expect(page.getByText("Logged today's mani")).toBeVisible();
      // Not a click: it lies under the newer message, and the stack moves while the pointer is on it.
      await page.getByRole("button", { name: "Try again" }).dispatchEvent("click");
      await expect(page.getByText("Mani removed")).toBeVisible();
      await button.first().click();
      await expect(page.getByText("Already in today's log")).toBeVisible();
      expect(await listManis()).toHaveLength(1);

      // The first mani's message is still fading out when this comes too soon.
      await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(1);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByTestId("wear-history")).toContainText("Not worn yet");
      expect(await listManis()).toEqual([]);
    });
  });
}

test("one tap finds a mani that was deleted and put back, and never offers to undo what was added to it (#1017)", async ({ page }) => {
  const tap = async () => {
    await page.goto(`/polishes/detail/?id=${red.id}`);
    await page.getByRole("button", { name: `Log today's mani with ${nameOf(red)}` }).first().click();
  };
  await tap();
  await expect(page.getByText("Logged today's mani")).toBeVisible();
  await openLog(page);
  await page.getByRole("button", { name: /^Delete the mani/ }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("The mani is back in your log")).toBeVisible();
  await tap();
  const repeat = page.locator("[data-sonner-toast]").filter({ hasText: "Already in today's log" });
  await expect(repeat.getByRole("button", { name: "Undo" }), "it is only what one tap logs").toBeVisible();
  expect(await listManis()).toHaveLength(1);
  expect((await wearOf(red)).wearCount).toBe(1);

  await addPhoto((await listManis())[0].id);
  await tap();
  await expect(repeat).toContainText("To change or delete it, open the mani log.");
  await expect(repeat.getByRole("button", { name: "Undo" })).toHaveCount(0);
  expect((await listManis())[0].photoUrl).not.toBeNull();
});

test("a mani with a polish archived in another tab is asked about, not deleted with an Undo that fails (#1017)", async ({ page }) => {
  await logMani({ wornOn: today(), polishes: [{ shadeId: blue.id }] });
  await openLog(page);
  await expect(cards(page)).toHaveCount(1);
  await api.put(`${API}/polishes/${blue.id}`, { data: { status: "archived" } });
  try {
    await page.getByRole("button", { name: /^Delete the mani/ }).click();
    const question = page.getByRole("dialog", { name: "Delete today's mani?" });
    await expect(question).toContainText("It can't be brought back as it was.");
    expect(await listManis()).toHaveLength(1);
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Mani deleted")).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  } finally {
    await api.put(`${API}/polishes/${blue.id}`, { data: { status: "owned", quantity: 1 } });
  }
});

test("a mani whose polishes can't be checked is asked about, not deleted with an Undo that may fail (#1088)", async ({ page }) => {
  await logMani({ wornOn: today(), polishes: [{ shadeId: blue.id }] });
  await openLog(page);
  await expect(cards(page)).toHaveCount(1);
  await page.route(`**/api/polishes/${blue.id}`, (route) => route.abort());
  await page.getByRole("button", { name: /^Delete the mani/ }).click();
  const question = page.getByRole("dialog", { name: "Delete today's mani?" });
  await expect(question).toContainText("We couldn't check whether it can be brought back");
  await question.getByRole("button", { name: "Keep it" }).click();
  expect(await listManis()).toHaveLength(1);
  await page.unroute(`**/api/polishes/${blue.id}`);
  await page.getByRole("button", { name: /^Delete the mani/ }).click();
  await expect(page.getByText("Mani deleted")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("the form's Worn last follows what was logged and deleted on the page (#1017)", async ({ page }) => {
  await openLog(page);
  await openForm(page);
  const wornLast = form(page).getByRole("list", { name: "Worn last" });
  await expect(form(page).getByRole("list", { name: "Newest in your collection" })).toBeVisible();
  await expect(wornLast).toHaveCount(0);
  await pick(page, blue);
  await submit(page);
  await expect(cards(page)).toHaveCount(1);
  await openForm(page);
  await expect(wornLast.getByRole("button")).toHaveAccessibleName(`Add ${nameOf(blue)}`);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Delete the mani/ }).click();
  await expect(page.getByText("No manis yet")).toBeVisible();
  await openForm(page);
  await expect(wornLast).toHaveCount(0);
});

test("a reload with the form open leaves no Back that does nothing (#1017)", async ({ page }) => {
  await page.goto("/dashboard/");
  await openLog(page);
  await openForm(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Mani Log" })).toBeVisible();
  await expect(page.getByText("No manis yet")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard\/?$/);
});

test("a mani saved without its photo, then changed or deleted in another tab (#1017)", async ({ page }) => {
  const photoRoute = "**/api/manicures/*/photo";
  const saveWithoutPhoto = async () => {
    await openForm(page);
    await pick(page, red);
    await form(page).getByLabel("Notes").fill("A");
    await form(page).locator('input[type="file"]').first().setInputFiles(PHOTO);
    await expect(form(page).getByAltText("New mani photo")).toBeVisible();
    await page.route(photoRoute, (route) => route.fulfill({ status: 503, json: { error: "x" } }));
    await submit(page);
    await expect(form(page).getByRole("button", { name: "Retry photo" })).toBeEnabled();
    await page.unroute(photoRoute);
    return (await listManis())[0].id;
  };
  await openLog(page);
  const changed = await saveWithoutPhoto();
  await api.patch(`${API}/manicures/${changed}`, { data: { notes: "C" } });
  await form(page).getByLabel("Notes").fill("B");
  await submit(page, "Save changes");
  await expect(form(page).getByRole("alert")).toContainText("changed somewhere else");
  // Back to what was confirmed at first: the server has "C" by now, so it has to be sent.
  await form(page).getByLabel("Notes").fill("A");
  await form(page).locator('button[type="submit"]').click();
  await expect(form(page)).toHaveCount(0);
  expect((await listManis())[0].notes).toBe("A");
  await api.delete(`${API}/manicures/${changed}`);
  await page.reload();

  const deleted = await saveWithoutPhoto();
  await api.delete(`${API}/manicures/${deleted}`);
  await submit(page, "Retry photo");
  await expect(form(page).getByRole("alert")).toContainText("This mani was deleted somewhere else");
  await form(page).getByRole("button", { name: "Close" }).last().click();
  const question = page.getByRole("dialog", { name: "Discard your changes?" });
  await expect(question).toContainText("deleted somewhere else");
  await question.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText("No manis yet")).toBeVisible();
});

test("every control is at least 44 px by touch, and the page fits a phone", async ({ page }) => {
  await logMani({ wornOn: today(), notes: "A note", polishes: [{ shadeId: red.id }, { shadeId: blue.id, role: "topper" }] });
  for (const width of [375, 360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await openLog(page, `?shade=${red.id}`);
    await expect(cards(page)).toHaveCount(1);
    await page.locator('button[aria-current="date"]').click();
    const controls = page.getByRole("main").locator("a, button");
    for (const control of await controls.all()) await expectTouchable(control);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: /^Edit the mani/ }).click();
    await form(page).getByLabel(/^Polishes/).fill(blue.brand);
    for (const control of await form(page).locator('button, input:not([type="file"]), textarea').all()) await expectTouchable(control);
    await page.keyboard.press("Escape");
  }
});
