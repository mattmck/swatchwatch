import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/**
 * Closing a dialog gives the keyboard back to the control that opened it (#1014,
 * `src/lib/dialog-focus.ts`), whether that was a button, a menu item or a control that is gone by
 * then. By keyboard only, on a desktop; the collection is answered here.
 */
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

const DATE = "2026-12-01T00:00:00.000Z";
const polish = (id: number, name: string, hex: string, extra: Record<string, unknown> = {}) => ({
  id: String(id),
  shadeId: String(id),
  brand: "Essie",
  name,
  color: name,
  vendorHex: hex,
  finishes: ["creme"],
  productCategory: "color",
  status: "owned",
  quantity: 1,
  createdAt: DATE,
  updatedAt: DATE,
  ...extra,
});
const OWNED = [polish(1, "Berry Nights", "#8B1E3F"), polish(2, "Raspberry", "#C2185B")];
const CATALOG = [polish(10, "Pink Pop", "#F06292", { status: null, quantity: null })];
const SAVED = {
  id: "berry-gradient:1,2,10",
  templateId: "berry-gradient",
  name: "Berry Gradient",
  vibe: { occasion: "date", mood: "bold", finish: null, ownedOnly: false },
  savedAt: DATE,
  steps: [
    { role: "base", label: "Base", hex: "#8B1E3F", source: "owned", shadeId: "1", brand: "Essie", name: "Berry Nights" },
    { role: "accent", label: "Gradient", hex: "#C2185B", source: "owned", shadeId: "2", brand: "Essie", name: "Raspberry" },
    { role: "accent", label: "Accent nail", hex: "#F06292", source: "catalog", shadeId: "10", brand: "Essie", name: "Pink Pop" },
  ],
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: { flags: { shareableWishlist: true, shareableLooks: true, bottleCapture: true }, features: allUserFeatures(true) },
    })
  );
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const polishes = query.get("status") === "owned" || query.get("availability") === "owned" ? OWNED : CATALOG;
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 250 } });
  });
  await page.route(/\/api\/polishes\/\d+$/, (route) => {
    const id = route.request().url().split("/").pop();
    const row = [...OWNED, ...CATALOG].find((candidate) => candidate.id === id);
    const change = route.request().method() === "PUT" ? (route.request().postDataJSON() as object) : {};
    return route.fulfill({ json: { ...row, ...change } });
  });
  await page.route("**/api/look-share", (route) => route.fulfill({ json: { shares: [] } }));
  await page.route(/\/api\/looks(\?.*)?$/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { looks: [SAVED] } })
      : route.fulfill({ status: 201, json: { ...(route.request().postDataJSON() as object), savedAt: DATE } })
  );
});

const dialog = (page: Page) => page.getByRole("dialog");

async function press(control: Locator, key = "Enter") {
  await control.focus();
  await control.press(key);
}

/** Opens the menu of `button` and chooses an item with the keyboard. */
async function choose(page: Page, button: Locator, item: string | RegExp) {
  await press(button);
  await press(page.getByRole("menuitem", { name: item }));
}

/** Escape and then the close button give the focus back to `opener`. */
async function expectFocusBack(page: Page, title: string | RegExp, open: () => Promise<void>, opener: Locator) {
  await open();
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(opener).toBeFocused();

  await open();
  await press(page.getByRole("dialog", { name: title }).getByRole("button", { name: "Close", exact: true }).last());
  await expect(dialog(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
}

test("Log a mani, and the question before a changed one is thrown away", async ({ page }) => {
  await page.goto("/manis/");
  const log = page.getByRole("button", { name: "Log a mani" }).first();
  await expectFocusBack(page, "Log a mani", () => press(log), log);

  await press(log);
  const notes = dialog(page).getByRole("textbox", { name: /notes/i });
  await notes.fill("Two coats");
  await page.keyboard.press("Escape");
  await press(page.getByRole("button", { name: "Keep editing" }));
  await expect(page.getByRole("heading", { name: "Discard this mani?" })).toHaveCount(0);
  await expect(notes).toBeFocused();

  await page.keyboard.press("Escape");
  await press(page.getByRole("button", { name: "Discard" }));
  await expect(dialog(page)).toHaveCount(0);
  await expect(log).toBeFocused();
});

test("a look's Details, What to add and Share link", async ({ page }) => {
  await page.goto("/polishes/looks/?occasion=date&mood=bold&toppers=0");
  const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: /^What to add/ }) }).first();
  const details = card.getByRole("button", { name: "Details" });
  await expectFocusBack(page, /./, () => press(details), details);
  const shop = card.getByRole("button", { name: /^What to add/ });
  await expectFocusBack(page, /./, () => press(shop), shop);
  const menu = card.getByRole("button", { name: /^More for / });
  await expectFocusBack(page, /./, () => choose(page, menu, /share link/i), menu);
});

test("Escape with a message focused closes the dialog, and the opener has the focus (#1142)", async ({ page }) => {
  await page.route("**/api/polishes/10/dupes*", (route) =>
    route.fulfill({ json: { target: { shadeId: "10", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
  );
  await page.goto("/polishes/looks/?occasion=date&mood=bold&toppers=0");
  const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: /^What to add/ }) }).first();
  const shop = card.getByRole("button", { name: /^What to add/ });
  await press(shop);
  await press(dialog(page).getByRole("button", { name: "Wishlist: Pink Pop" }));
  const undo = page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await page.keyboard.press("Alt+KeyT");
  for (let i = 0; i < 4 && !(await undo.evaluate((element) => element === document.activeElement)); i += 1) await page.keyboard.press("Tab");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(shop).toBeFocused();
  // The message stays, and its Undo can still be reached.
  await expect(undo).toBeVisible();
});

test("a saved look's Open", async ({ page }) => {
  await page.goto("/polishes/looks/?view=saved");
  const open = page.getByRole("button", { name: "Open Berry Gradient" });
  await expectFocusBack(page, /./, () => press(open), open);
});

test("Pick for me and the tried date from a menu, also after saving", async ({ page }) => {
  await page.goto("/polishes/?status=owned");
  const pick = page.getByRole("button", { name: "Pick for me" });
  await expectFocusBack(page, "Pick for me", () => press(pick), pick);

  const actions = page.getByRole("button", { name: /^More actions for / }).first();
  const open = () => choose(page, actions, "Mark tried on a date…");
  await expectFocusBack(page, "When did you first try it?", open, actions);
  await open();
  await dialog(page).getByLabel("Tried on").fill("2026-12-01");
  await press(dialog(page).getByRole("button", { name: "Save" }));
  await expect(dialog(page)).toHaveCount(0);
  await expect(actions).toBeFocused();
});

test("Delete account", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("swatchwatch:dev-role", "user"));
  await page.goto("/account/");
  const remove = page.getByRole("button", { name: /^Delete/ });
  await expectFocusBack(page, /delete/i, () => press(remove), remove);
});

test("Find the right polish, whose search field takes the focus itself", async ({ page }) => {
  const row = {
    rowNumber: 2,
    values: { brand: "Nobody", name: "Nothing", finishes: [] },
    matchState: "unmatched",
    confidence: 0,
    candidates: [],
    action: "skip",
    shadeId: null,
    warnings: [],
    errors: [],
  };
  await page.route(/\/api\/polish-imports$/, (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: "1",
        fileName: "list.csv",
        status: "review",
        delimiter: ",",
        headers: ["Brand", "Shade Name"],
        headerRowIndex: 0,
        mapping: { brand: 0, name: 1 },
        rows: [row],
        counts: { total: 1, matched: 0, ambiguous: 0, unmatched: 1, invalid: 0 },
        createdAt: DATE,
        expiresAt: DATE,
        committedAt: null,
        result: null,
      },
    })
  );
  await page.goto("/polishes/import/");
  await page.locator("input[type=file]").setInputFiles({
    name: "list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Brand,Shade Name\nNobody,Nothing\n"),
  });
  await page.getByRole("button", { name: "Match 1 row" }).click();
  const search = page.getByRole("button", { name: "Search", exact: true });
  await expectFocusBack(page, "Find the right polish", () => press(search), search);
});

test("when the opener is gone, the nearest control that is left has the focus", async ({ page }) => {
  let types = ["alpha", "beta", "gamma"].map((name, index) => ({
    finishTypeId: index + 1,
    name,
    displayName: name,
    description: null,
    sortOrder: index,
    family: "solid",
    createdAt: DATE,
    updatedAt: DATE,
  }));
  await page.route(/\/api\/reference-admin\/finishes(\/\d+)?$/, (route) => {
    if (route.request().method() === "DELETE") {
      types = types.filter((type) => type.name !== "beta");
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: { finishTypes: types } });
  });
  await page.goto("/admin/?tab=configuration");
  const table = page.locator('[data-slot="card"]').filter({ hasText: "Manage available polish finishes" }).last();
  const beta = table.getByRole("row").filter({ hasText: "beta" });
  await press(beta.getByRole("button", { name: "Delete" }));
  await press(dialog(page).getByRole("button", { name: "Delete" }));
  await expect(dialog(page)).toHaveCount(0);
  await expect(beta).toHaveCount(0);
  await expect(table.locator(":focus")).toHaveCount(1);
});

test("a dialog the address opened leaves the focus on the page's content", async ({ page }) => {
  await page.goto("/manis/?log=1");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByText("Berry Nights").first()).toBeVisible();
  await page.keyboard.press("Escape");
  const discard = page.getByRole("button", { name: "Discard" });
  if (await discard.isVisible()) await press(discard);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("main")).toBeFocused();
});
