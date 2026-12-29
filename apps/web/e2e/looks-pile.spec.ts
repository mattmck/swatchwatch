/**
 * Looks from a pile (#1130) on the real API, with the features answered here: tick polishes in My Collection, start a
 * pile, see looks from only those, change it, and come back. Everything belongs to a user made for the run, as in
 * `storage-places.spec.ts`.
 */
import { createRequire } from "node:module";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";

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
const BRAND = "__TEST__E2E PILE__";
/** Berry Gradient, French Modern and the like find their colors here; the last two go with nothing. */
const BOTTLES = [
  ["Pilewine", "#8B1E3F"],
  ["Pileberry", "#C2185B"],
  ["Pilepink", "#F06292"],
  ["Pilenude", "#D8BFAA"],
  ["Pilemocha", "#A8846A"],
  ["Pilecream", "#F5EDE4"],
  ["Pilenight", "#1B1F4B"],
  ["Pileplum", "#5B2A86"],
  ["Pilelime", "#A8E000"],
  ["Pilemint", "#00C27A"],
] as const;
const at = (name: string) => BOTTLES.findIndex(([known]) => known === name);

let db: InstanceType<typeof Client>;
let userId: string;
let ids: string[] = [];
const as = () => ({ Authorization: `Bearer dev:${userId}` });

async function api(request: APIRequestContext, path: string, method: string, data?: object) {
  const response = await request.fetch(`${API}${path}`, { method, headers: as(), data });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
}
const setFeatures = (page: Page, change: Partial<UserFeatures> = {}) =>
  page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: { ...allUserFeatures(true), ...change } } }));

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-pile-web-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Pile Tester')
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
  ids = [];
  for (const [name, hex] of BOTTLES) {
    const id = String(await createTestShade(db, { brand: BRAND, name }));
    ids.push(id);
    await db.query(`UPDATE shade SET vendor_hex = $2, finishes = '{creme}' WHERE shade_id = $1`, [id, hex]);
    await api(request, "/polishes", "POST", { shadeId: id });
  }
  await setFeatures(page);
});
test.afterEach(async ({ request }) => {
  for (const id of ids) await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
  await deleteTestShades(db, ids.map(Number));
});

const LIST = "/polishes/?status=owned&q=Pile";
const pileUrl = (...names: string[]) => `/polishes/looks/?pile=${names.map((name) => ids[at(name)]).join(",")}`;
const box = (page: Page, name: string) => page.getByRole("checkbox", { name: `Select ${BRAND} ${name}` });
const bar = (page: Page) => page.getByRole("region", { name: "Selected polishes" });
const strip = (page: Page) => page.getByTestId("pile-strip");
const inStrip = (page: Page) => strip(page).getByRole("listitem").getByRole("link");
const takeOut = (page: Page, name: string) => strip(page).getByRole("button", { name: `Take ${BRAND} ${name} out of the pile` });
const cards = (page: Page) => page.getByRole("article");
const pair = (page: Page) => page.getByRole("article", { name: "These two contrast best" });
const leftOver = (page: Page) => page.getByTestId("pile-left-over");
/** The polishes the page names in its looks. */
const namedInLooks = (page: Page) =>
  cards(page).getByRole("link").evaluateAll((links) => links.flatMap((link) => link.textContent?.match(/Pile[a-z]+/)?.[0] ?? []));
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function smallTargets(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).locator("button, a").evaluateAll((all) =>
    all
      .map((el) => ({ text: el.textContent || el.getAttribute("aria-label"), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 43.5 || box.height < 43.5))
      .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
}

for (const { name: size, phone, ...use } of [
  { name: "phone", phone: true, viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", phone: false, viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  test.describe(size, () => {
    test.use(use);

    test("tick eight, start a pile, get looks from only those, open one, and come back", async ({ page }, info) => {
      const catalog: string[] = [];
      page.on("request", (sent) => void (/\/api\/polishes\?.*nearHex/.test(sent.url()) && catalog.push(sent.url())));
      await page.goto(LIST);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const start = () => bar(page).getByText("Start a pile", { exact: true });
      await expect(start()).toHaveAttribute("aria-disabled", "true");
      await box(page, BOTTLES[0][0]).click();
      await expect(bar(page)).toContainText("Tick at least 2 polishes for a pile");
      for (const [name] of BOTTLES.slice(1, 8)) await box(page, name).click();
      await expect(bar(page).getByRole("status")).toHaveText("8 selected");
      await expect(bar(page)).not.toContainText("for a pile");
      await expect(bar(page).getByRole("button", { name: "Move to…" })).toBeVisible();
      await expect(bar(page)).toBeInViewport({ ratio: 1 });
      await noOverflow(page);
      if (phone) expect(await smallTargets(page, "[data-selection-bar]")).toEqual([]);
      await page.screenshot({ path: info.outputPath("select-bar.png") });

      await start().click();
      await expect(page).toHaveURL(/\/polishes\/looks\/?\?pile=/);
      expect(new URL(page.url()).searchParams.get("pile")).toBe(ids.slice(0, 8).join(","));
      await expect(inStrip(page)).toHaveCount(8);
      await expect(strip(page)).toContainText("8 polishes");
      await expect(cards(page).first()).toBeVisible();
      await expect(pair(page)).toHaveCount(0);
      const pile = BOTTLES.slice(0, 8).map(([name]) => name as string);
      for (const name of await namedInLooks(page)) expect(pile).toContain(name);
      await expect(page.getByText("Nothing else in your pile").first()).toBeVisible();
      await expect(page.getByText("Nothing else you own")).toHaveCount(0);
      await noOverflow(page);
      if (phone) expect(await smallTargets(page, "[data-testid=pile-strip]")).toEqual([]);
      await page.screenshot({ path: info.outputPath("pile.png"), fullPage: true });

      const card = cards(page).first();
      const look = await card.getByRole("heading").first().innerText();
      await card.getByRole("button", { name: "Details" }).click();
      const details = page.getByRole("dialog", { name: look });
      await expect(details).toBeVisible();
      await page.goBack();
      await expect(details).toHaveCount(0);
      await expect(inStrip(page)).toHaveCount(8);

      expect(catalog, "the pile asks the catalog for nothing").toEqual([]);

      // To a polish of the look, and back by the page's own link.
      await card.getByRole("link", { name: /Pile/ }).first().click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.getByRole("main").getByRole("link", { name: /Looks$/ }).first().click();
      await expect(inStrip(page)).toHaveCount(8);
      await expect(cards(page).first()).toBeVisible();
    });

    test("Back from the pile finds the same polishes ticked, and Change pile ticks what is in it", async ({ page }) => {
      await page.goto(LIST);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      for (const name of ["Pilewine", "Pilenude", "Pilenight"]) await box(page, name).click();
      await bar(page).getByRole("link", { name: "Start a pile" }).click();
      await expect(inStrip(page)).toHaveCount(3);
      await page.goBack();
      await expect(bar(page).getByRole("status")).toHaveText("3 selected");
      await expect(box(page, "Pilenude")).toBeChecked();
      await page.goForward();
      await takeOut(page, "Pilenude").click();
      await expect(inStrip(page)).toHaveCount(2);
      await strip(page).getByRole("link", { name: "Change pile" }).click();
      await expect(bar(page).getByRole("status")).toHaveText("2 selected");
      await expect(box(page, "Pilenude")).not.toBeChecked();
      await expect(box(page, "Pilewine")).toBeChecked();
    });

    test("a pile of three shows the pair that contrasts best, and names the third", async ({ page }, info) => {
      await page.goto(pileUrl("Pilelime", "Pilemint", "Pileplum"));
      await expect(pair(page)).toBeVisible();
      await expect(pair(page).getByRole("link")).toContainText(["Pilelime", "Pileplum"]);
      await expect(leftOver(page)).toHaveText("Pilemint is not in these. Try it on its own.");
      await expect(cards(page)).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Shuffle" })).toBeDisabled();
      await expect(page.getByRole("status").filter({ hasText: "Pilelime and Pileplum contrast best." })).toBeAttached();
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("pair.png"), fullPage: true });
      await pair(page).getByRole("button", { name: "Wear these" }).click();
      const form = page.getByRole("dialog", { name: "Log a mani" });
      await expect(form).toContainText("Pilelime");
      await expect(form).toContainText("Pileplum");
      await page.goBack();
      await expect(form).toHaveCount(0);

      // With the rest of the collection there is more to see, each time with one of the three.
      await strip(page).getByRole("button", { name: "Add ideas from the rest of my collection" }).click();
      await expect(page).toHaveURL(/rest=1/);
      await expect(pair(page)).toHaveCount(0);
      await expect(cards(page).first()).toBeVisible();
      await page.screenshot({ path: info.outputPath("rest.png"), fullPage: true });
      for (const card of await cards(page).all()) await expect(card.getByRole("link", { name: /Pile(lime|mint|plum)/ }).first()).toBeVisible();
      await page.goBack();
      await expect(pair(page)).toBeVisible();
    });

    test("what is not owned, and what is past twelve, is left out with a sentence", async ({ page, request }) => {
      await api(request, `/polishes/${ids[at("Pilepink")]}`, "PUT", { status: "wishlist" });
      await page.goto(`${pileUrl("Pilewine", "Pilepink", "Pileberry")},999999999,abc`);
      await expect(inStrip(page)).toHaveCount(2);
      await expect(strip(page)).toContainText("2 polishes in this pile aren't ones you own, so they were left out.");
      // It is said until the pile is changed.
      await takeOut(page, "Pilewine").click();
      await expect(strip(page)).not.toContainText("left out");

      await page.goto(pileUrl("Pilepink"));
      await expect(page.getByText("There is nothing in this pile that you own")).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Show looks from my whole collection" }).click();
      await expect(strip(page)).toHaveCount(0);
      await expect(cards(page)).toHaveCount(3);

      for (const name of ["Pileone", "Piletwo", "Pilethree", "Pilefour"]) {
        const id = String(await createTestShade(db, { brand: BRAND, name }));
        ids.push(id);
        await api(request, "/polishes", "POST", { shadeId: id });
      }
      await page.goto(`/polishes/looks/?pile=${ids.filter((_, i) => i !== at("Pilepink")).join(",")}`);
      await expect(inStrip(page)).toHaveCount(12);
      await expect(strip(page)).toContainText("A pile takes 12 polishes at most, so the last one was left out.");
      await noOverflow(page);
      // Those have no color.
      await expect(leftOver(page).filter({ hasText: "no color yet" })).toContainText("Pileone, Piletwo and Pilethree have no color yet");
      // The select bar takes no more either.
      await page.goto(LIST);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await page.getByRole("checkbox", { name: "Select all on this page" }).click();
      await expect(bar(page)).toContainText("A pile takes 12 polishes at most");
      await expect(bar(page).getByRole("button", { name: "Start a pile" })).toHaveAttribute("aria-disabled", "true");
    });

    test("a Destash bottle is said to be marked Destash, before the pile and in it (#1152)", async ({ page, request }, info) => {
      await api(request, `/polishes/${ids[at("Pilepink")]}`, "PUT", { status: "destash" });
      await api(request, `/polishes/${ids[at("Pilenude")]}`, "PUT", { status: "wishlist" });
      await page.goto("/polishes/?status=owned,destash&q=Pile");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      for (const name of ["Pilewine", "Pileberry"]) await box(page, name).click();
      await expect(bar(page)).not.toContainText("Destash");
      await box(page, "Pilepink").click();
      await expect(bar(page)).toContainText("Polishes marked Destash are left out of a pile.");
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("destash-bar.png") });
      await bar(page).getByRole("link", { name: "Start a pile" }).click();
      await expect(inStrip(page)).toHaveCount(2);
      await expect(strip(page)).toContainText("1 polish in this pile is marked Destash, so it was left out.");
      await expect(strip(page)).not.toContainText("you own");
      await page.screenshot({ path: info.outputPath("destash-pile.png") });

      await page.goto(pileUrl("Pilewine", "Pilepink", "Pileberry", "Pilenude"));
      await expect(strip(page)).toContainText("1 polish in this pile is marked Destash, so it was left out.");
      await expect(strip(page)).toContainText("1 polish in this pile isn't one you own, so it was left out.");

      await page.goto(pileUrl("Pilepink"));
      await expect(page.getByText("Polishes marked Destash are not used for looks, and there is nothing else in this pile.")).toBeVisible();
      await expect(page.getByText(/that you own/)).toHaveCount(0);
    });

    test("when the Destash list cannot be read, nothing is claimed about what was left out (#1152)", async ({ page, request }) => {
      await api(request, `/polishes/${ids[at("Pilepink")]}`, "PUT", { status: "destash" });
      const asked = page.waitForResponse(/status=destash/);
      await page.route(/\/api\/polishes\?.*status=destash/, (route) => route.fulfill({ status: 500, json: { error: "down" } }));
      await page.goto(pileUrl("Pilewine", "Pilepink", "Pileberry"));
      await asked;
      await expect(inStrip(page)).toHaveCount(2);
      await expect(strip(page)).not.toContainText("left out");

      // Nor of a pile with nothing else in it.
      await page.goto(pileUrl("Pilepink"));
      await expect(page.getByText("There are no looks to make from this pile.")).toBeVisible();
      await expect(page.getByText(/that you own|marked Destash/)).toHaveCount(0);
    });

    test("taking bottles out changes the address, Back brings them back, down to one and none", async ({ page }) => {
      await page.goto(pileUrl("Pilewine", "Pilelime", "Pileberry"));
      await expect(inStrip(page)).toHaveCount(3);
      await takeOut(page, "Pilelime").click();
      await expect(inStrip(page)).toHaveCount(2);
      expect(new URL(page.url()).searchParams.get("pile")).toBe([ids[0], ids[1]].join(","));
      // The next bottle's button has the focus.
      await expect(takeOut(page, "Pileberry")).toBeFocused();
      await page.goBack();
      await expect(inStrip(page)).toHaveCount(3);
      await page.goForward();
      await takeOut(page, "Pileberry").click();
      await expect(page.getByText("A pile needs at least 2 polishes")).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Looks with Pilewine" })).toHaveAttribute("href", new RegExp(`with=${ids[0]}$`));
      await strip(page).getByRole("button", { name: "Clear pile" }).click();
      await expect(strip(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/pile=/);
      await expect(cards(page)).toHaveCount(3);
      await page.goBack();
      await expect(inStrip(page)).toHaveCount(1);
    });

    test("changes made faster than the page follows all count", async ({ page }) => {
      /** Presses these in the strip in one go, before the address has changed. */
      const pressAll = (...labels: string[]) =>
        page.evaluate((wanted) => {
          const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-testid=pile-strip] button")];
          for (const label of wanted) buttons.find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(label))!.click();
        }, labels);
      const pileNow = () => new URL(page.url()).searchParams.get("pile");
      const open = async () => {
        await page.goto(pileUrl("Pilewine", "Pilelime", "Pileberry", "Pilenight"));
        await expect(inStrip(page)).toHaveCount(4);
      };
      await open();
      await pressAll("Pilewine", "Pilelime");
      await expect(inStrip(page)).toHaveText([/^Pileberry/, /^Pilenight/]);
      expect(pileNow()).toBe([ids[at("Pileberry")], ids[at("Pilenight")]].join(","));

      // Twice the same one is one change, and one Back.
      await open();
      await pressAll("Pilewine", "Pilewine");
      await expect(inStrip(page)).toHaveCount(3);
      await page.goBack();
      await expect(inStrip(page)).toHaveCount(4);

      await pressAll("Pilewine", "Pilelime", "Pileberry");
      await expect(page.getByText("A pile needs at least 2 polishes")).toBeVisible();
      expect(pileNow()).toBe(ids[at("Pilenight")]);

      await open();
      await pressAll("Pilewine", "Add ideas from the rest");
      await expect(page).toHaveURL(/rest=1/);
      await expect(inStrip(page)).toHaveCount(3);

      await open();
      await pressAll("Pilewine", "Clear pile");
      await expect(strip(page)).toHaveCount(0);
      expect(pileNow()).toBeNull();
      await page.goBack();
      // The pile in between was never on screen: Back goes to the one that was.
      await expect(inStrip(page)).toHaveCount(4);
    });

    test("Just pick one takes one from the pile, and another", async ({ page }, info) => {
      await page.goto(pileUrl("Pilewine", "Pilelime"));
      await strip(page).getByRole("button", { name: "Just pick one" }).click();
      const dialog = page.getByRole("dialog", { name: "Just pick one" });
      const picked = dialog.getByRole("link").first();
      await expect(picked).toHaveText(/^(Pilewine|Pilelime)$/);
      for (let i = 0; i < 4; i += 1) {
        const before = await picked.innerText();
        await dialog.getByRole("button", { name: "Pick again" }).click();
        await expect(picked).toHaveText(before === "Pilewine" ? "Pilelime" : "Pilewine");
      }
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("pick.png") });
      await page.goBack();
      await expect(dialog).toHaveCount(0);
      await expect(inStrip(page)).toHaveCount(2);
    });

    test("polishes too alike to pair say so, and the other tabs leave the pile alone", async ({ page }) => {
      await db.query(`UPDATE shade SET vendor_hex = '#A8E000' WHERE shade_id = $1`, [ids[at("Pilemint")]]);
      await page.goto(pileUrl("Pilelime", "Pilemint"));
      await expect(page.getByText("These are all close to one color")).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Choose others" })).toBeVisible();
      await expect(page.getByText("makes no look with them either")).toHaveCount(0);
      await page.getByRole("group", { name: "Show" }).getByRole("button", { name: /^Saved/ }).click();
      await expect(strip(page)).toHaveCount(0);
      await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "For your vibe" }).click();
      await expect(inStrip(page)).toHaveCount(2);
    });

    test("when the rest of the collection makes no look either, the page says so", async ({ page }) => {
      await db.query(`UPDATE shade SET vendor_hex = '#A8E000' WHERE shade_id = ANY($1::bigint[])`, [ids]);
      await page.goto(pileUrl("Pilelime", "Pilemint"));
      const add = strip(page).getByRole("button", { name: "Add ideas from the rest of my collection" });
      await add.click();
      await expect(page.getByText("The rest of your collection makes no look with them either.")).toBeVisible();
      await expect(cards(page)).toHaveCount(0);

      await db.query(`UPDATE shade SET vendor_hex = '#00C27A' WHERE shade_id = $1`, [ids[at("Pilemint")]]);
      await page.goto(pileUrl("Pilelime", "Pilemint"));
      await expect(pair(page)).toContainText("No look puts two of your pile together");
      await add.click();
      await expect(pair(page)).toContainText("Not even the rest of your collection");
      await noOverflow(page);
    });

    test("a collection that does not load says so, and tries again", async ({ page }) => {
      let broken = true;
      await page.route(/\/api\/polishes\?/, (route) => (broken ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback()));
      await page.goto(pileUrl("Pilewine", "Pileberry"));
      await expect(page.getByText("Couldn't load your collection")).toBeVisible();
      await expect(page.getByText("nothing in this pile")).toHaveCount(0);
      broken = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(inStrip(page)).toHaveCount(2);
    });

    test("each feature brings its own action, and without both there is no select mode", async ({ page }) => {
      await setFeatures(page, { storagePlaces: false });
      await page.goto(LIST);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await box(page, "Pilewine").click();
      await box(page, "Pileberry").click();
      await expect(bar(page).getByRole("link", { name: "Start a pile" })).toBeVisible();
      await expect(bar(page).getByRole("button", { name: "Move to…" })).toHaveCount(0);
      await page.reload();
      await expect(bar(page).getByRole("status")).toHaveText("2 selected");
      await page.goto("/polishes/?status=owned,destash&q=Pile");
      await expect(page.getByText("10 polishes", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);

      await setFeatures(page, { looks: false });
      await page.goto("/polishes/?status=owned,destash&q=Pile");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await box(page, "Pilewine").click();
      await expect(bar(page).getByRole("button", { name: "Move to…" })).toBeVisible();
      await expect(bar(page).getByText("pile")).toHaveCount(0);

      await setFeatures(page, { looks: false, storagePlaces: false });
      await page.goto(LIST);
      await expect(page.getByText("10 polishes", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
    });
  });
}

test.describe("with the keyboard alone", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("tick, start a pile, take one out, pick one and clear", async ({ page }) => {
    /** Tab until this has the focus: it has to be reachable, not only focusable. */
    const tabTo = async (target: ReturnType<Page["locator"]>) => {
      for (let i = 0; i < 80; i += 1) {
        if (await target.evaluate((el) => el === document.activeElement)) return;
        await page.keyboard.press("Tab");
      }
      throw new Error("not reached with Tab");
    };
    await page.goto(LIST);
    const select = page.getByRole("button", { name: "Select", exact: true });
    await select.waitFor();
    await tabTo(select);
    await page.keyboard.press("Enter");
    for (const [name] of [...BOTTLES].sort(([a], [b]) => a.localeCompare(b)).slice(0, 3)) {
      await box(page, name).focus();
      await page.keyboard.press("Space");
    }
    await expect(bar(page).getByRole("status")).toHaveText("3 selected");
    await tabTo(bar(page).getByRole("link", { name: "Start a pile" }));
    await page.keyboard.press("Enter");
    await expect(inStrip(page)).toHaveCount(3);
    await tabTo(strip(page).getByRole("button", { name: /^Take / }).nth(1));
    await page.keyboard.press("Enter");
    await expect(inStrip(page)).toHaveCount(2);
    await expect(strip(page).getByRole("button", { name: /^Take / }).nth(1)).toBeFocused();
    const pick = strip(page).getByRole("button", { name: "Just pick one" });
    await tabTo(pick);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Just pick one" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(pick).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await tabTo(strip(page).getByRole("button", { name: "Add ideas from the rest of my collection" }));
    await page.keyboard.press("Enter");
    await expect(strip(page).getByRole("button", { name: "Only use this pile" })).toBeFocused();
    const clear = strip(page).getByRole("button", { name: "Clear pile" });
    for (let i = 0; i < 20 && !(await clear.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press("Shift+Tab");
    await expect(clear).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(strip(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(3);
  });
});
