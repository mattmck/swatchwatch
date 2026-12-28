/**
 * Writes that must not lose a bottle, a polish's place or its details (#1039, #1071), at phone width on the real
 * API: each test reads the row back from the database.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

interface Row {
  status: string;
  quantity: number;
  notes: string | null;
  rating: number | null;
  tags: string[] | null;
  size: string | null;
  /** `inventory_event` types of the row, oldest first. */
  events: string[];
}
const { seedCatalogShade, readInventoryRow } = createRequire(__filename)(
  "../../../packages/functions/tests/helpers/catalog-barcode.cjs",
) as {
  seedCatalogShade: (shade: { brand: string; name: string; gtin: string }) => Promise<string>;
  readInventoryRow: (shadeId: string, userId: number) => Promise<Row | null>;
};

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const USER = { Authorization: "Bearer dev:1" };
/** The barcode in `fixtures/bottle-bottom-barcode.jpg` belongs to the first one (`rapid-add.spec.ts` uses the same). */
const SCANNED = { brand: "E2E Smoke", name: "Test Coral", gtin: "2000000534008" };
const LISTED = { brand: "E2E Writes", name: "Keepsake", gtin: "2000001039004" };

let shadeId: string;
const row = () => readInventoryRow(shadeId, 1);
const place = async () => {
  const now = await row();
  return now && `${now.status}, ${now.quantity}`;
};

/** What another tab, the phone app or another device does. */
async function elsewhere(request: APIRequestContext, body: object) {
  const saved = await request.put(`${API}/polishes/${shadeId}`, { headers: USER, data: body });
  expect(saved.status(), await saved.text()).toBe(200);
}
async function remove(request: APIRequestContext) {
  if (!(await row())) return;
  const removed = await request.delete(`${API}/polishes/${shadeId}`, { headers: USER, data: { confirmed: true } });
  expect(removed.status(), await removed.text()).toBe(200);
}

test.afterEach(async ({ request }) => {
  await remove(request);
});

const toastText = (page: Page) => page.locator("[data-sonner-toast]");

test.describe("on the list, the polish's page and Color Search", () => {
  test.beforeEach(async ({ request }) => {
    shadeId = await seedCatalogShade(LISTED);
    await remove(request);
  });

  async function openCard(page: Page) {
    await page.goto(`/polishes/?q=${LISTED.name}`);
    const card = page.getByTestId("polish-card").filter({ hasText: LISTED.name });
    await expect(card).toHaveCount(1);
    return card;
  }
  const openPolish = async (page: Page) => {
    await page.goto(`/polishes/detail/?id=${shadeId}`);
    await expect(page.getByRole("heading", { level: 1, name: LISTED.name })).toBeVisible();
  };

  test("Undo of Archived brings back all three bottles, and leaves no trace of the archive", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 3, notes: "Wedding polish", rating: 5 });
    const card = await openCard(page);
    await card.getByRole("button", { name: /More actions/ }).click();
    await page.getByRole("menuitemradio", { name: "Archived" }).click();
    await expect(toastText(page).filter({ hasText: "Archived" })).toBeVisible();
    await expect.poll(place).toBe("archived, 3");
    // The reason can be corrected first; Undo takes that back too.
    await page.getByRole("button", { name: "Gave away" }).click();
    await expect.poll(async () => (await row())?.events).toEqual(["decluttered"]);
    await toastText(page).getByRole("button", { name: "Undo" }).click();
    await expect(toastText(page).filter({ hasText: "is back in your collection" })).toContainText("3 bottles");
    expect(await row()).toMatchObject({ status: "owned", quantity: 3, notes: "Wedding polish", rating: 5, events: [] });
  });

  test("Undo after the last bottle was taken off brings back that one", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 1 });
    const card = await openCard(page);
    await card.getByRole("button", { name: /Archive|Remove one|Decrease/i }).first().click();
    await expect.poll(place).toBe("archived, 0");
    await toastText(page).getByRole("button", { name: "Undo" }).click();
    await expect.poll(place).toBe("owned, 1");
    expect((await row())?.events).toEqual([]);
  });

  test("Undo after the edit form was saved with 0 bottles brings back all three", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 3 });
    await page.goto(`/polishes/new/?id=${shadeId}`);
    await page.getByLabel("Quantity").fill("0");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(place).toBe("archived, 0");
    await toastText(page).getByRole("button", { name: "Undo" }).click();
    await expect.poll(place).toBe("owned, 3");
  });

  for (const { button, from, meanwhile, after } of [
    { button: "Add to wishlist", from: null, meanwhile: { status: "owned", quantity: 3 }, after: "owned, 3" },
    { button: "Add to collection", from: null, meanwhile: { status: "owned", quantity: 3 }, after: "owned, 3" },
    { button: "Increase", from: { status: "owned", quantity: 1 }, meanwhile: { quantity: 5 }, after: "owned, 6" },
    { button: "Remove last bottle", from: { status: "owned", quantity: 1 }, meanwhile: { quantity: 5 }, after: "owned, 4" },
  ]) {
    test(`an old row on the list: ${button} keeps what was added elsewhere`, async ({ page, request }) => {
      if (from) await elsewhere(request, from);
      const card = await openCard(page);
      await elsewhere(request, { ...meanwhile, notes: "from the other tab" });
      const name = button === "Add to wishlist" ? /^Add .* to wishlist/ : new RegExp(`^${button}`);
      await card.getByRole("button", { name }).click();
      if (!from) await expect(toastText(page)).toContainText("is already in your collection");
      await expect.poll(place).toBe(after);
      await page.waitForTimeout(500);
      expect(await row()).toMatchObject({ notes: "from the other tab" });
      expect(await place()).toBe(after);
    });
  }

  for (const { button, from, meanwhile } of [
    { button: "Add to collection", from: null, meanwhile: { status: "owned", quantity: 3 } },
    { button: "Wishlist", from: null, meanwhile: { status: "owned", quantity: 3 } },
    { button: "Rebuy", from: { status: "archived", archiveReason: "used_up" }, meanwhile: { status: "owned", quantity: 2 } },
  ]) {
    test(`an old polish page: ${button} keeps what was added elsewhere`, async ({ page, request }) => {
      if (from) await elsewhere(request, from);
      await openPolish(page);
      await elsewhere(request, meanwhile);
      await page.getByRole("button", { name: button, exact: true }).click();
      await expect(toastText(page)).toContainText("is already in your collection");
      expect(await place()).toBe(`owned, ${meanwhile.quantity}`);
      // The page shows it as it is now.
      await expect(page.getByText(`${meanwhile.quantity} bottles`)).toBeVisible();
    });
  }

  test("an old row on the list: the ♡ off never deletes a polish that was bought elsewhere", async ({ page, request }) => {
    await elsewhere(request, { status: "wishlist" });
    const card = await openCard(page);
    await elsewhere(request, { status: "owned", quantity: 3, notes: "from the other tab" });
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect(toastText(page)).toContainText("is already in your collection");
    expect(await row()).toMatchObject({ status: "owned", quantity: 3, notes: "from the other tab" });
    await expect(card.getByText("Owned", { exact: true })).toBeVisible();
  });

  /** A polish needs a color to be found in Color Search, so this one is the user's own. */
  async function openInColorSearch(page: Page, request: APIRequestContext, status: string) {
    const own = { brand: LISTED.brand, name: "Moss", vendorHex: "#1fa35b", status, quantity: 1 };
    const made = await request.post(`${API}/polishes`, { headers: USER, data: own });
    expect(made.status(), await made.text()).toBe(201);
    shadeId = (await made.json()).id;
    await page.goto("/polishes/search/?color=1fa35b");
    const found = page.getByRole("main").getByRole("link").filter({ hasText: own.name }).locator("..");
    await expect(found).toHaveCount(1);
    return found;
  }

  test("an old row in Color Search: + counts from what there is", async ({ page, request }) => {
    const found = await openInColorSearch(page, request, "owned");
    await elsewhere(request, { quantity: 5 });
    await found.getByRole("button", { name: "Increase quantity" }).click();
    await expect.poll(place).toBe("owned, 6");
  });

  test("a + tapped while the Add is failing does not say that someone else changed the polish", async ({ page, request }) => {
    const found = await openInColorSearch(page, request, "wishlist");
    let failed = false;
    await page.route(/\/polishes\/\d+$/, async (route) => {
      if (failed || route.request().method() !== "PUT") return route.fallback();
      failed = true;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return route.fulfill({ status: 500, json: { error: "down" } });
    });
    await found.getByRole("button", { name: /^Add to collection/ }).click();
    await found.getByRole("button", { name: "Increase quantity" }).click();
    await expect(toastText(page).filter({ hasText: "The change before this one did not go through" })).toBeVisible();
    await expect(toastText(page).filter({ hasText: "somewhere else" })).toHaveCount(0);
    expect(await place()).toBe("wishlist, 1");
    await expect(found.getByRole("button", { name: /^Add to collection/ })).toBeVisible();
  });

  test("♡ off: a yes is about what was asked, and the page asks again when that changed", async ({ page, request }) => {
    await elsewhere(request, { status: "wishlist", notes: "for spring" });
    const card = await openCard(page);
    const question = page.getByRole("dialog");
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect(question).toContainText("Your notes for it are deleted for good.");
    await elsewhere(request, { rating: 5 });
    await question.getByRole("button", { name: "Remove" }).click();
    await expect(question).toContainText("Your rating and notes for it are deleted for good.");
    expect(await row()).toMatchObject({ status: "wishlist", notes: "for spring", rating: 5 });
    await question.getByRole("button", { name: "Keep it" }).click();
    await expect(question).toHaveCount(0);
    expect(await place()).toBe("wishlist, 0");
  });

  test("Remove on the polish's page deletes nothing that was changed while it asked", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 1, notes: "mine" });
    await openPolish(page);
    const question = page.getByRole("dialog");
    const asked = page.waitForResponse((answer) => answer.url().endsWith(`/polishes/${shadeId}`));
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await asked;
    await elsewhere(request, { notes: "from the other tab" });
    await question.getByRole("button", { name: "Remove" }).click();
    await expect(toastText(page)).toContainText("was not removed");
    expect(await row()).toMatchObject({ status: "owned", quantity: 1, notes: "from the other tab" });
    // Asked again, about the polish as it is now.
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await question.getByRole("button", { name: "Remove" }).click();
    await expect.poll(place).toBe(null);
  });

  test("♡ off does not ask about a note that was emptied", async ({ page, request }) => {
    await elsewhere(request, { status: "wishlist", notes: "for spring" });
    await elsewhere(request, { notes: "" });
    const card = await openCard(page);
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect.poll(place).toBe(null);
  });

  test("♡ on and off leaves an archived polish as it was, notes and all", async ({ page, request }) => {
    const own = { notes: "Wedding polish", rating: 5, tags: ["fave"], size: "15 ml" };
    await elsewhere(request, { status: "owned", quantity: 2, ...own });
    await elsewhere(request, { status: "archived" });
    const card = await openCard(page);
    await card.getByRole("button", { name: /^Add .* to wishlist/ }).click();
    await expect.poll(place).toBe("wishlist, 2");
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect.poll(place).toBe("archived, 2");
    expect(await row()).toMatchObject({ ...own, events: ["used_up"] });
    await expect(toastText(page).filter({ hasText: "Back in your archive" })).toBeVisible();
    await expect(card.getByText("Archived", { exact: true })).toBeVisible();
  });

  test("♡ off asks before it deletes what was written on a wishlist polish, and Keep it keeps it", async ({ page, request }) => {
    await elsewhere(request, { status: "wishlist", notes: "for spring", rating: 4 });
    const card = await openCard(page);
    const heart = card.getByRole("button", { name: /^Remove .* from wishlist/ });
    const question = page.getByRole("dialog");
    await heart.click();
    await expect(question).toContainText("Your rating and notes for it are deleted for good.");
    await question.getByRole("button", { name: "Keep it" }).click();
    await expect(question).toHaveCount(0);
    await expect(heart).toBeEnabled();
    expect(await row()).toMatchObject({ status: "wishlist", notes: "for spring", rating: 4 });
    await heart.click();
    await question.getByRole("button", { name: "Remove" }).click();
    await expect.poll(place).toBe(null);
  });

  test("the edit form starts an archived polish at one bottle and says so, and a typed three is three", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 3 });
    await elsewhere(request, { status: "archived" });
    const quantity = page.getByLabel("Quantity");
    const note = page.getByText("This polish held no bottles. Starting at 1; change it if you have more.");
    const choose = async (status: string) => {
      await page.getByRole("combobox", { name: "Status" }).click();
      await page.getByRole("option", { name: status, exact: true }).click();
    };
    await page.goto(`/polishes/new/?id=${shadeId}`);
    await expect(quantity).toHaveValue("3");
    await expect(note).toHaveCount(0);
    await choose("Owned");
    await expect(quantity).toHaveValue("1");
    await expect(note).toBeVisible();
    await choose("Archived");
    await expect(quantity).toHaveValue("3");
    await choose("Owned");
    await quantity.fill("3");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(place).toBe("owned, 3");

    // Left at what the box says, it is one.
    await elsewhere(request, { status: "archived" });
    await page.goto(`/polishes/new/?id=${shadeId}`);
    await choose("Owned");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(place).toBe("owned, 1");
  });

  test("♡ off after a polish left the collection says how many bottles are back", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 3 });
    await elsewhere(request, { status: "wishlist" });
    const card = await openCard(page);
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect(toastText(page)).toContainText("Back in your collection, 3 bottles");
    expect(await place()).toBe("owned, 3");
  });

  test("archived with three bottles, Rebuy, then Add is one bottle", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 3 });
    await elsewhere(request, { status: "archived" });
    await openPolish(page);
    await page.getByRole("button", { name: "Rebuy" }).click();
    await expect.poll(place).toBe("wishlist, 3");
    await page.getByRole("button", { name: "Add to collection" }).click();
    await expect.poll(place).toBe("owned, 1");
  });

  test("the page reads in the order it is drawn in, and logs a mani from one button", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 1 });
    await openPolish(page);
    const top = async (name: string | RegExp) => (await page.getByText(name, { exact: true }).first().boundingBox())!.y;
    await expect(page.getByText("On the nail")).toBeVisible();
    expect(await top("Details")).toBeLessThan(await top("On the nail"));
    const text = await page.getByRole("main").innerText();
    expect(text.indexOf("Details")).toBeLessThan(text.indexOf("On the nail"));
    await expect(page.getByRole("button", { name: /^Log today's mani/ })).toHaveCount(1);
    await expect(page.getByRole("link", { name: /^Log / })).toHaveCount(1);
  });

  test("♡ off takes a polish with nothing of the user's own off the list", async ({ page }) => {
    const card = await openCard(page);
    await card.getByRole("button", { name: /^Add .* to wishlist/ }).click();
    await expect.poll(place).toBe("wishlist, 0");
    await card.getByRole("button", { name: /^Remove .* from wishlist/ }).click();
    await expect.poll(place).toBe(null);
  });
});

test.describe("Rapid Add", () => {
  test.beforeEach(async ({ request }) => {
    shadeId = await seedCatalogShade(SCANNED);
    await remove(request);
  });

  /** The two fixture photos: the match comes from the barcode on the second. */
  async function scan(page: Page) {
    await page.goto("/rapid-add/");
    for (const [prompt, file] of [
      ["Show the front of the bottle", "bottle-front.jpg"],
      ["Now the bottom", "bottle-bottom-barcode.jpg"],
    ]) {
      await expect(page.getByText(prompt)).toBeVisible();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload photo" }).click();
      const saved = page.waitForResponse((res) => /\/frame$/.test(res.url()) && res.request().method() === "POST");
      await (await chooser).setFiles(path.join(__dirname, "fixtures", file));
      await saved;
    }
  }

  test("Add to collection keeps the three bottles added since the check", async ({ page, request }) => {
    await scan(page);
    await expect(page.getByText("You don't own this yet")).toBeVisible();
    await elsewhere(request, { status: "owned", quantity: 3 });
    await page.getByRole("button", { name: "Add to collection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Already in your collection, you have 3 bottles" })).toBeVisible();
    expect(await place()).toBe("owned, 3");
  });

  test("a bottle counted on the shelf changes the card above it, and can be taken back after a reload", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 1 });
    const shelf = page.getByRole("region", { name: /This shelf/ });
    await scan(page);
    await expect(page.getByText("You have 1 bottle.")).toBeVisible();
    await page.getByRole("button", { name: "Scan next" }).click();
    // The same bottle in the hand again.
    await scan(page);
    await expect(page.getByText("You have 1 bottle.")).toBeVisible();
    await shelf.getByRole("button", { name: /^I bought another/ }).click();
    await expect(page.getByText("You have 2 bottles.")).toBeVisible();
    await expect(shelf.getByRole("status").filter({ hasText: "You now have 2 bottles." })).toBeVisible();
    expect(await place()).toBe("owned, 2");

    await page.reload();
    await shelf.getByRole("button", { name: /^Undo/ }).click();
    await expect(shelf.getByRole("status").filter({ hasText: "Undone, you still have 1" })).toBeVisible();
    expect(await place()).toBe("owned, 1");
    await expect(shelf.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
    await expect(shelf.getByRole("button", { name: /^I bought another/ })).toBeFocused();
  });

  test("I didn't buy another, sent again after a lost answer, leaves a count set since", async ({ page, request }) => {
    await elsewhere(request, { status: "owned", quantity: 1 });
    await scan(page);
    await page.getByRole("button", { name: "Add another bottle" }).click();
    await expect(page.getByText("so you now have 2")).toBeVisible();
    // The server does it, and its answer is lost.
    let lost = false;
    await page.route(/\/(undo|polishes\/\d+)$/, async (route) => {
      if (lost || !["POST", "PUT"].includes(route.request().method())) return route.fallback();
      lost = true;
      await route.fetch();
      return route.abort("connectionreset");
    });
    await page.getByRole("button", { name: "I didn't buy another" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(await place()).toBe("owned, 1");
    await elsewhere(request, { status: "owned", quantity: 5 });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    expect(await place()).toBe("owned, 5");
  });
});
