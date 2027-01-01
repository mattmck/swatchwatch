import { expect, test, type Page } from "@playwright/test";

/** The manual add form. The save is answered here, so nothing is written to the local database. */
async function captureSave(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  // An empty collection, so the duplicate check has nothing to ask about.
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 100 } }));
  await page.route("**/api/polishes", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 400, json: { error: "Stopped by the test" } });
  });
  return bodies;
}

async function fillRequired(page: Page) {
  await page.getByLabel(/^Brand/).fill("E2E Form");
  await page.getByLabel(/^Name/).fill("No Swatch");
  await page.getByPlaceholder("e.g. Red, Teal, Lavender").fill("Red");
}

test("a polish saved without picking a color is not saved as black", async ({ page }) => {
  const bodies = await captureSave(page);
  await page.goto("/polishes/new/");
  await fillRequired(page);
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Stopped by the test" })).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({ brand: "E2E Form", name: "No Swatch", color: "Red" });
  expect(bodies[0]).not.toHaveProperty("vendorHex");
});

test("a picked color is saved, and a broken color code is refused with the reason", async ({ page }) => {
  const bodies = await captureSave(page);
  await page.goto("/polishes/new/");
  await fillRequired(page);
  await page.getByLabel("Color code").fill("reddish");
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(page.getByLabel("Color code")).toHaveAccessibleDescription(/#C2185B/);
  expect(bodies).toHaveLength(0);

  await page.getByRole("button", { name: "Coral red" }).click();
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ vendorHex: "#E14F65" });
});

const heldPolish = {
  id: "7",
  shadeId: "7",
  brand: "OPI",
  name: "Big Apple Red",
  color: "Red",
  vendorHex: "#C2185B",
  finishes: ["creme"],
  collection: "NYC",
  status: "owned",
  quantity: 1,
  notes: "Three coats",
  size: "15ml",
  tags: ["favorite"],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

async function openEdit(page: Page, polish: Record<string, unknown>) {
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/polishes/7", (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: polish });
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: "Stopped by the test" } });
  });
  await page.goto("/polishes/new/?id=7");
  await expect(page.getByLabel("Notes")).toHaveValue("Three coats");
  return bodies;
}

test("notes, size and tags emptied on the edit page are sent as empty (#924)", async ({ page }) => {
  const bodies = await openEdit(page, heldPolish);
  await page.getByLabel("Notes").fill("");
  await page.getByLabel("Size").fill("");
  await page.getByLabel("Tags").fill("");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ notes: null, size: null, tags: null });
});

test("a catalog polish is named, and only the user's own fields can be edited and sent (#925)", async ({ page }) => {
  const bodies = await openEdit(page, heldPolish);
  await expect(page.getByText("OPI Big Apple Red")).toBeVisible();
  for (const field of ["Brand", "Name", "Color", "Swatch", "Collection"]) {
    await expect(page.getByLabel(new RegExp(`^${field}\\b`))).toHaveCount(0);
  }
  await expect(page.getByRole("group", { name: "Finishes" })).toHaveCount(0);
  await page.getByRole("button", { name: "Rate 4 stars" }).click();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ rating: 4 });
});

test("a polish the user added themselves keeps every field open (#925)", async ({ page }) => {
  const bodies = await openEdit(page, { ...heldPolish, ownSubmitted: true });
  await page.getByLabel(/^Name/).fill("Bigger Apple Red");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ brand: "OPI", name: "Bigger Apple Red" });
});

test("a price that is not one opens the folded details that hold it", async ({ page }) => {
  await page.goto("/polishes/new/");
  await fillRequired(page);
  const price = page.getByLabel("Purchase price");
  await expect(price).toBeHidden();
  await page.getByText("More details").click();
  await price.fill("-3");
  await page.getByText("More details").click();
  await expect(price).toBeHidden();
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(price).toBeFocused();
  await expect(price).toHaveAccessibleDescription("A price can't be negative.");
  await price.fill("12.345");
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(price).toHaveAccessibleDescription("Use at most 2 decimal places. For thousands, type 1500.");
});

test("the number of bottles can be replaced by typing", async ({ page }) => {
  const bodies = await openEdit(page, heldPolish);
  const quantity = page.getByLabel("Quantity");
  await quantity.click();
  await quantity.press("End");
  await quantity.press("Backspace");
  await expect(quantity).toHaveValue("");
  await quantity.pressSequentially("3");
  await expect(quantity).toHaveValue("3");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ quantity: 3 });
});

test("an edit whose polish could not be loaded shows no empty form to save over it", async ({ page }) => {
  let down = true;
  await page.route("**/api/polishes/7", (route) =>
    down ? route.fulfill({ status: 500, json: { error: "Failed to fetch polish" } }) : route.fulfill({ json: heldPolish })
  );
  await page.goto("/polishes/new/?id=7");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Changes" })).toHaveCount(0);
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Notes")).toHaveValue("Three coats");
});

test("the collection name of the user's own polish is sent, also when emptied", async ({ page }) => {
  const bodies = await openEdit(page, { ...heldPolish, ownSubmitted: true });
  await page.getByLabel("Collection").fill("");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ collection: "" });
});

test("rating stars and color presets are finger sized", async ({ page }) => {
  await page.goto("/polishes/new/");
  await page.getByText("More details").click();
  for (const name of ["Coral red", "Rate 3 stars"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0), name).toBeGreaterThanOrEqual(44);
  }
});

const phone = { width: 375, height: 812 };
const desktop = { width: 1280, height: 900 };

const catalogRow = (over: Record<string, unknown> = {}) => ({
  id: "12", shadeId: "12", brand: "OPI", name: "Big Apple Red", vendorHex: "#C4113C", finishes: ["creme"], collection: "Iconic Shades",
  ownSubmitted: false, productCategory: "color", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...over,
});

interface Mocks {
  /** Rows of `GET /polishes?search=`, by its search text. */
  search?: (text: string) => Record<string, unknown>[] | "fail";
  /** Rows of `GET /catalog/search`. */
  similar?: Record<string, unknown>[];
  /** What `GET /polishes-held` says the add would take. */
  held?: unknown;
  save?: (body: Record<string, unknown>) => { status: number; json: unknown };
}

/** The API of the add form, answered here; returns what was asked and what was saved. */
async function mockAddForm(page: Page, mocks: Mocks) {
  const searches: string[] = [];
  const saves: Record<string, unknown>[] = [];
  const list = (polishes: unknown[]) => ({ json: { polishes, total: polishes.length, page: 1, pageSize: 12 } });
  await page.route("**/api/polishes?*", async (route) => {
    const text = new URL(route.request().url()).searchParams.get("search");
    if (text === null) return route.fulfill(list([]));
    searches.push(text);
    const rows = mocks.search?.(text) ?? [];
    return rows === "fail" ? route.fulfill({ status: 500, json: { error: "down" } }) : route.fulfill(list(rows));
  });
  await page.route("**/api/catalog/search?*", (route) =>
    route.fulfill({ json: { results: mocks.similar ?? [], query: "", total: mocks.similar?.length ?? 0 } })
  );
  await page.route("**/api/polishes-held?*", (route) => route.fulfill({ json: { polish: mocks.held ?? null } }));
  await page.route("**/api/polishes/12", (route) => route.fulfill({ json: catalogRow() }));
  await page.route("**/api/polishes/*/dupes*", (route) => route.fulfill({ status: 404, json: { error: "none" } }));
  await page.route("**/api/polishes", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON();
    saves.push(body);
    await route.fulfill(mocks.save?.(body) ?? { status: 500, json: { error: "Stopped by the test" } });
  });
  await page.goto("/polishes/new/");
  await expect(page.getByLabel(/^Brand/)).toBeVisible();
  return { searches, saves };
}

for (const [device, viewport] of [["375 px", phone], ["desktop", desktop]] as const) {
  test.describe(`adding by hand, ${device} (#1008)`, () => {
    test.use(viewport === desktop ? { viewport, isMobile: false, hasTouch: false } : { viewport });

    test("a suggestion is chosen by keyboard and saved as the catalog's polish", async ({ page }) => {
      const { searches, saves } = await mockAddForm(page, {
        search: () => [catalogRow({ id: "11", name: "Big Apple Green" }), catalogRow()],
        save: () => ({ status: 201, json: { ...catalogRow({ status: "owned" }), saved: { as: "catalog", alreadyHeld: false } } }),
      });
      await page.getByLabel(/^Brand/).fill("opi");
      const name = page.getByLabel(/^Name/);
      await name.pressSequentially("big apple", { delay: 20 });
      const list = page.getByRole("listbox", { name: "Matching catalog polishes" });
      await expect(list.getByRole("option")).toHaveText([/Big Apple Green/, /Big Apple Red/, /Not listed/]);
      expect(searches, "one search when the typing pauses").toEqual(["opi big apple"]);
      await expect(name).toHaveAttribute("aria-expanded", "true");

      await name.press("ArrowDown");
      await name.press("ArrowDown");
      await expect(list.getByRole("option", { name: /Big Apple Red/ })).toHaveAttribute("aria-selected", "true");
      await expect(name).toHaveAttribute("aria-activedescendant", (await list.getByRole("option", { name: /Red/ }).getAttribute("id"))!);
      await name.press("Enter");
      const picked = page.getByTestId("picked-polish");
      await expect(picked).toBeFocused();
      await expect(picked).toContainText("OPI Big Apple Red");
      await expect(picked).toContainText("Saving adds this catalog polish");
      await expect(page.getByLabel(/^Color/)).toHaveCount(0);

      await page.getByText("More details").click();
      await page.getByLabel("Notes").fill("Two coats");
      await page.getByRole("button", { name: "Save Polish" }).click();
      await expect(page.getByRole("heading", { name: "Added from the catalog" })).toBeFocused();
      await expect(page.getByTestId("saved-polish")).not.toContainText("private");
      expect(saves).toHaveLength(1);
      expect(saves[0]).toMatchObject({ shadeId: "12", notes: "Two coats", status: "owned" });
      for (const key of ["vendorHex", "finish", "finishes", "collection"]) expect(saves[0]).not.toHaveProperty(key);
      await expect(page.getByRole("link", { name: "View polish" })).toHaveAttribute("href", /\/polishes\/detail\/?\?id=12&/);
    });

    test("Back after an add never shows the form again (#1152)", async ({ page }) => {
      const save = () => ({ status: 201, json: { ...catalogRow({ id: "90", ownSubmitted: true, status: "owned" }), saved: { as: "private", alreadyHeld: false } } });
      await mockAddForm(page, { save });
      for (const query of ["", `?returnTo=${encodeURIComponent("/polishes/gaps")}`]) {
        await page.goto("/account/");
        await page.goto(`/polishes/new/${query}`);
        await fillRequired(page);
        await page.getByRole("button", { name: "Save Polish" }).click();
        await page.getByRole("link", { name: "View polish" }).click();
        await expect(page).toHaveURL(/\/polishes\/detail/);
        await page.goBack();
        await expect(page).toHaveURL(/\/account/);
      }
    });

    test("a polish that is not listed is saved as the user's own, and the page says so", async ({ page }) => {
      const { saves } = await mockAddForm(page, {
        search: () => [catalogRow()],
        save: (body) => ({
          status: 201,
          json: { ...catalogRow({ ...body, id: "90", ownSubmitted: true, status: "owned" }), saved: { as: "private", alreadyHeld: false } },
        }),
      });
      await page.getByLabel(/^Brand/).fill("OPI");
      await page.getByLabel(/^Name/).fill("Big Apple");
      await page.getByRole("option", { name: "Not listed? Add my own polish" }).click();
      await expect(page.getByRole("listbox")).toHaveCount(0);
      await expect(page.getByText("You are adding your own polish.")).toBeVisible();
      await page.getByLabel(/^Color/).first().fill("Red");
      await page.getByRole("button", { name: "Save Polish" }).click();
      await expect(page.getByRole("heading", { name: "Saved as your own polish" })).toBeVisible();
      await expect(page.getByTestId("saved-polish")).toContainText("only you can see it");
      expect(saves[0]).toMatchObject({ brand: "OPI", name: "Big Apple", color: "Red" });
      expect(saves[0]).not.toHaveProperty("shadeId");

      await page.getByRole("button", { name: "Add another" }).click();
      await expect(page.getByLabel(/^Brand/)).toBeFocused();
      await expect(page.getByLabel(/^Name/)).toHaveValue("");
    });

    test("each field says what is wrong with it, and focus goes to the first one", async ({ page }) => {
      const { saves } = await mockAddForm(page, {});
      await page.getByText("More details").click();
      await page.getByLabel("Purchase price").fill("cheap");
      await page.getByLabel("Currency").fill("US");
      await page.getByText("More details").click();
      await page.getByRole("button", { name: "Save Polish" }).click();
      await expect(page.getByLabel(/^Brand/)).toBeFocused();
      for (const [label, message] of [
        [/^Brand/, /Enter the brand/],
        [/^Name/, /Enter the name/],
        [/^Color(?! code)/, /Enter the color/],
        ["Purchase price", /Enter a price such as 12\.50\./],
        ["Currency", /3-letter code/],
      ] as const) {
        const field = page.getByLabel(label);
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(field).toHaveAccessibleDescription(message);
      }
      await page.getByLabel(/^Brand/).fill("OPI");
      await expect(page.getByLabel(/^Brand/)).not.toHaveAttribute("aria-invalid");
      expect(saves).toHaveLength(0);
    });

    test("a failed save keeps everything typed, and a refused field is marked", async ({ page }) => {
      const answers = [
        { status: 500, json: { error: "The polish could not be saved" } },
        { status: 400, json: { error: "size must be at most 200 characters" } },
      ];
      const { saves } = await mockAddForm(page, { save: () => answers.shift()! });
      await fillRequired(page);
      await page.getByText("More details").click();
      await page.getByLabel("Size").fill("15ml");
      await page.getByRole("button", { name: "Rate 4 stars" }).click();
      await page.getByText("More details").click();
      const save = page.getByRole("button", { name: "Save Polish" });
      await save.click();
      await expect(page.getByRole("alert").filter({ hasText: "could not be saved" })).toBeVisible();
      await save.click();
      await expect(page.getByLabel("Size")).toBeFocused();
      await expect(page.getByLabel("Size")).toHaveAccessibleDescription("The size must be at most 200 characters.");
      await expect(page.getByLabel("Size")).toHaveValue("15ml");
      await expect(page.getByLabel(/^Name/)).toHaveValue("No Swatch");
      await expect(page.getByLabel(/^Color(?! code)/)).toHaveValue("Red");
      // The first may have been saved all the same, so the second says it is a repeat.
      expect(saves[1]).toEqual({ ...saves[0], retry: true });
      expect(saves[0]).toMatchObject({ size: "15ml", rating: 4 });
    });
  });
}

test("a misspelled name offers the closest ones, and a chosen one is loaded with its color (#1008)", async ({ page }) => {
  await mockAddForm(page, { similar: [{ shadeId: "12", brand: "OPI", name: "Big Apple Red", finishes: ["creme"], similarity: 0.8 }] });
  await page.getByLabel(/^Name/).fill("big aple red");
  await expect(page.getByText("Did you mean one of these?")).toBeVisible();
  await page.getByRole("option", { name: /Big Apple Red/ }).click();
  await expect(page.getByTestId("picked-polish")).toContainText("Iconic Shades");
  await page.getByRole("button", { name: "Not this one" }).click();
  await expect(page.getByLabel(/^Name/)).toHaveValue("big aple red");
});

test("no match and a failed search both leave the form usable (#1008)", async ({ page }) => {
  let down = true;
  await mockAddForm(page, { search: () => (down ? "fail" : []) });
  await page.getByLabel(/^Name/).fill("Unheard Of");
  await expect(page.getByText("The catalog could not be searched.")).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Nothing in the catalog matches. Fill in the rest")).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^Name/ })).toHaveAttribute("aria-expanded", "false");
});

test("an older search never replaces the answer for what is typed now (#1008)", async ({ page }) => {
  await mockAddForm(page, {});
  await page.route("**/api/polishes?*", async (route) => {
    const text = new URL(route.request().url()).searchParams.get("search") ?? "";
    if (text === "red") await new Promise((resolve) => setTimeout(resolve, 1500));
    await route
      .fulfill({ json: { polishes: [catalogRow({ name: `Result for ${text}` })], total: 1, page: 1, pageSize: 12 } })
      .catch(() => {}); // Cancelled by the page.
  });
  const cancelled = page.waitForEvent("requestfailed", (request) => request.url().includes("search=red&"));
  await page.getByLabel(/^Name/).fill("red");
  await page.waitForRequest((request) => request.url().includes("search=red&"));
  await page.getByLabel(/^Name/).fill("blue");
  await cancelled;
  await expect(page.getByRole("option", { name: /Result for blue/ })).toBeVisible();
  await page.waitForTimeout(1600);
  await expect(page.getByRole("option", { name: /Result for red/ })).toHaveCount(0);
});

test("a picked polish the user has is offered as another bottle, as its name typed is (#1041)", async ({ page }) => {
  const owned = catalogRow({ status: "owned", quantity: 3 });
  const { saves } = await mockAddForm(page, {
    search: () => [owned],
    save: () => ({ status: 201, json: { ...owned, quantity: 4, saved: { as: "catalog", alreadyHeld: true } } }),
  });
  await page.getByText("More details").click();
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Wishlist" }).click();
  await page.getByLabel(/^Name/).fill("Big Apple Red");
  await page.getByRole("option", { name: /Big Apple Red.*Owned/ }).click();
  await expect(page.getByTestId("picked-polish")).toContainText("You already have this polish");
  await expect(page.getByRole("link", { name: "Open it" })).toHaveAttribute("href", /id=12/);
  await expect(page.getByRole("combobox", { name: "Status" }), "a bottle to add is an owned one").toHaveCount(0);
  await page.getByRole("button", { name: "Add another bottle" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You now have 4 bottles" })).toBeFocused();
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({ shadeId: "12", addBottle: true, status: "owned" });
  expect(saves[0]).not.toHaveProperty("quantity");
});

test("the page says from where a polish moved, and sends the number in the box (#1041)", async ({ page }) => {
  for (const [from, title] of [["wishlist", "Moved from your wishlist"], ["archived", "Moved from your archive"]] as const) {
    const { saves } = await mockAddForm(page, {
      save: (body) => ({
        status: 201,
        json: { ...catalogRow({ status: "owned", quantity: body.quantity }), saved: { as: "catalog", alreadyHeld: true, movedFrom: from } },
      }),
    });
    await fillRequired(page);
    await page.getByRole("button", { name: "Save Polish" }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByTestId("saved-polish")).toContainText("You have 1 bottle of it.");
    await expect(page.getByTestId("saved-polish")).not.toContainText("nothing was added");
    expect(saves[0].quantity, "an archived polish does not come back with its old count").toBe(1);
  }
});

test("a polish saved without a swatch says what is missing and where to add it (#1041)", async ({ page }) => {
  await mockAddForm(page, {
    save: (body) => ({
      status: 201,
      json: { ...catalogRow({ ...body, id: "90", vendorHex: undefined, ownSubmitted: true, status: "owned" }), saved: { as: "private", alreadyHeld: false } },
    }),
  });
  await expect(page.getByText("Swatch (optional)")).toBeVisible();
  await expect(page.getByText(/leave a polish without one out/)).toBeVisible();
  await fillRequired(page);
  await page.getByRole("button", { name: "Save Polish" }).click();
  const saved = page.getByTestId("saved-polish");
  await expect(saved.getByTestId("no-color")).toHaveText("No color yet. Add one");
  await expect(saved.locator("[data-paint]"), "no made-up swatch").toHaveCount(0);

  await page.route("**/api/polishes/90", (route) => route.fulfill({ json: catalogRow({ id: "90", vendorHex: undefined, ownSubmitted: true, status: "owned" }) }));
  await saved.getByRole("link", { name: /Add one/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit Polish" })).toBeVisible();
  await expect(page.locator("#colorHex")).toBeFocused();
  await expect(page.getByRole("button", { name: "Mint" })).toBeInViewport();
});

for (const [device, viewport] of [["375 px", phone], ["desktop", desktop]] as const) {
  test.describe(`the dupe check of the add form, ${device} (#1041)`, () => {
    test.use(viewport === desktop ? { viewport, isMobile: false, hasTouch: false } : { viewport });

    const lilacs = [
      catalogRow({ id: "1", name: "Do You Lilac It?", vendorHex: "#C8A2C8", status: "owned" }),
      catalogRow({ id: "2", brand: "Cirque Colors", name: "Lullaby", vendorHex: "#B4A7D6", status: "owned" }),
      catalogRow({ id: "3", brand: "Zoya", name: "Willa", vendorHex: "#C9A0DC", status: "owned" }),
    ];
    async function add(page: Page, hex: string, finish: string, { held, name }: { held?: unknown; name?: string } = {}) {
      const { saves } = await mockAddForm(page, {
        held,
        save: (body) => ({
          status: 201,
          json: { ...catalogRow({ ...body, id: "90", ownSubmitted: true, status: body.status }), saved: { as: "private", alreadyHeld: false } },
        }),
      });
      await page.route("**/api/polishes?*status=owned*", (route) => route.fulfill({ json: { polishes: lilacs, total: 3, page: 1, pageSize: 250 } }));
      await fillRequired(page);
      if (name) await page.getByLabel(/^Name/).fill(name);
      await page.getByLabel("Color code").fill(hex);
      await page.getByRole("button", { name: finish, exact: true }).click();
      await page.getByRole("button", { name: "Save Polish" }).click();
      return saves;
    }

    test("a dusty rose is saved at once by someone who owns three lilacs", async ({ page }) => {
      const saves = await add(page, "#D4A0A0", "Creme");
      await expect(page.getByRole("heading", { name: "Saved as your own polish" })).toBeVisible();
      await expect(page.getByTestId("add-guard-dialog")).toHaveCount(0);
      await expect(page.getByTestId("similar-owned")).toHaveCount(0);
      expect(saves).toHaveLength(1);
    });

    test("another bottle of what they own, under the brand's other name, is no dupe of itself (#1127)", async ({ page }) => {
      const asked = page.waitForRequest("**/api/polishes-held?*");
      const saves = await add(page, "#C8A2C8", "Creme", { held: lilacs[0], name: "Do You Lilac It" });
      await expect.poll(() => saves.length).toBe(1);
      expect(Object.fromEntries(new URL((await asked).url()).searchParams)).toMatchObject({ brand: "E2E Form", name: "Do You Lilac It", finishes: "creme" });
      await expect(page.getByTestId("add-guard-dialog")).toHaveCount(0);
    });

    test("a true dupe still asks, with the names in full", async ({ page }) => {
      const saves = await add(page, "#C9A2C9", "Creme");
      const dialog = page.getByTestId("add-guard-dialog");
      await expect(dialog.getByRole("heading", { name: "You already own a close dupe" })).toBeVisible();
      const name = dialog.getByText("Do You Lilac It?");
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), "not cut short").toBe(true);
      await expect(dialog.getByRole("link", { name: /Lullaby/ }), "only what is close is listed").toHaveCount(0);
      expect(saves).toHaveLength(0);
      const save = page.getByRole("button", { name: "Save Polish" });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(save, "back to where it was asked from").toBeFocused();
      expect(saves).toHaveLength(0);
      await save.click();
      await dialog.getByRole("button", { name: "Add anyway" }).click();
      await expect.poll(() => saves.length).toBe(1);
    });

    test("what they own like it is asked for the polish that was saved, not for what was typed", async ({ page }) => {
      const asked: string[] = [];
      const like = {
        target: { shadeId: "90", displayHex: "#C8A2C8", displayHexSource: "vendor", finishes: ["glitter"] },
        dupes: [{ shadeId: "1", brand: "OPI", name: "Do You Lilac It?", finishes: ["creme"], displayHex: "#C8A2C8", displayHexSource: "vendor", distance: 0, colorGrade: "high", grade: "medium", finishCompatibility: "different" }],
        dupeCount: 1, highCount: 0, candidateCount: 3,
      };
      // Private and new; the catalog's polish instead of the typed one; one they had already.
      for (const [saved, ids] of [
        [{ as: "private", alreadyHeld: false }, ["90"]],
        [{ as: "catalog", alreadyHeld: false }, ["90", "90"]],
        [{ as: "catalog", alreadyHeld: true, anotherBottle: true }, ["90", "90"]],
      ] as const) {
        await mockAddForm(page, {
          save: (body) => ({ status: 201, json: { ...catalogRow({ ...body, id: "90", quantity: 2 }), saved } }),
        });
        await page.route("**/api/polishes/*/dupes*", (route) => {
          asked.push(new URL(route.request().url()).pathname.split("/")[3]);
          return route.fulfill({ json: like });
        });
        await page.route("**/api/polishes?*status=owned*", (route) => route.fulfill({ json: { polishes: lilacs, total: 3, page: 1, pageSize: 250 } }));
        await fillRequired(page);
        await page.getByLabel("Color code").fill("#C8A2C8");
        await page.getByRole("button", { name: "Glitter", exact: true }).click();
        await page.getByRole("button", { name: "Save Polish" }).click();
        await expect(page.getByTestId("saved-polish")).toBeVisible();
        await expect(page.getByTestId("add-guard-dialog")).toHaveCount(0);
        if (saved.alreadyHeld) {
          await expect(page.getByRole("heading", { name: "You now have 2 bottles" })).toBeVisible();
          await page.waitForLoadState("networkidle");
          await expect(page.getByTestId("similar-owned")).toHaveCount(0);
        } else {
          await expect(page.getByTestId("similar-owned")).toContainText("Similar to 1 you own");
          await expect(page.getByTestId("similar-owned").getByRole("link", { name: /Do You Lilac It\?.*Different finish/ })).toHaveAttribute("href", /id=1/);
        }
        expect(asked).toEqual(ids);
      }
    });
  });
}

test("the seeded catalog answers what is typed (real API, nothing saved)", async ({ page }) => {
  await page.goto("/polishes/new/");
  await page.getByLabel(/^Brand/).fill("OPI");
  await page.getByLabel(/^Name/).fill("big apple");
  await page.getByRole("option", { name: /Big Apple Red/ }).click();
  await expect(page.getByTestId("picked-polish")).toContainText("OPI Big Apple Red");
});

test("text typed after a pick, a later pick and a closed list all outdate a slow one (#1008)", async ({ page }) => {
  const similar = [
    { shadeId: "12", brand: "OPI", name: "Big Apple Red", finishes: ["creme"], similarity: 0.8 },
    { shadeId: "14", brand: "Orly", name: "The Big Apple", finishes: [], similarity: 0.5 },
  ];
  await mockAddForm(page, { similar });
  const waiting: (() => void)[] = [];
  await page.route("**/api/polishes/12", async (route) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    await route.fulfill({ json: catalogRow() }).catch(() => {});
  });
  await page.route("**/api/polishes/14", (route) => route.fulfill({ json: catalogRow({ id: "14", brand: "Orly", name: "The Big Apple" }) }));
  const name = page.getByLabel(/^Name/);
  const slow = async () => {
    const started = waiting.length;
    await page.getByRole("option", { name: /OPI Big Apple Red/ }).click();
    await expect.poll(() => waiting.length).toBe(started + 1);
  };
  const answerSlow = async () => {
    const answered = page.waitForResponse("**/api/polishes/12");
    waiting.at(-1)!();
    await answered;
    await page.waitForTimeout(200);
  };

  await name.fill("big aple");
  await slow();
  await name.fill("big aple r");
  await answerSlow();
  await expect(page.getByTestId("picked-polish")).toHaveCount(0);
  await expect(name).toHaveValue("big aple r");

  await slow();
  await name.press("Escape");
  await answerSlow();
  await expect(page.getByTestId("picked-polish")).toHaveCount(0);

  await page.getByRole("button", { name: "Show the catalog matches" }).click();
  await slow();
  await page.getByRole("option", { name: /Orly The Big Apple/ }).click();
  await expect(page.getByTestId("picked-polish")).toContainText("Orly The Big Apple");
  await answerSlow();
  await expect(page.getByTestId("picked-polish")).toContainText("Orly The Big Apple");
});

test("the highlight belongs to the list it was set in, and composing keys are left alone (#1008)", async ({ page }) => {
  let release: (() => void) | undefined;
  await mockAddForm(page, {});
  await page.route("**/api/polishes?*", async (route) => {
    const text = new URL(route.request().url()).searchParams.get("search") ?? "";
    const rows = text === "big" ? ["One", "Two", "Three"] : ["Four"];
    if (text === "bigger") await new Promise<void>((resolve) => (release = resolve));
    await route.fulfill({ json: { polishes: rows.map((n, i) => catalogRow({ id: `${text.length}${i}`, name: n })), total: rows.length, page: 1, pageSize: 12 } });
  });
  const name = page.getByLabel(/^Name/);
  await name.fill("big");
  await expect(page.getByRole("option", { name: /Three/ })).toBeVisible();
  await name.fill("bigger");
  await expect.poll(() => release !== undefined).toBe(true);
  // The old list is still shown while the new search runs: highlight its third row.
  for (let i = 0; i < 3; i += 1) await name.press("ArrowDown");
  await expect(page.getByRole("option", { name: /Three/ })).toHaveAttribute("aria-selected", "true");
  release!();
  await expect(page.getByRole("option", { name: /Four/ })).toBeVisible();
  await expect(name).not.toHaveAttribute("aria-activedescendant");
  await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(0);

  const press = (isComposing: boolean) =>
    name.evaluate((input, composing) => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, isComposing: composing }));
    }, isComposing);
  await press(true);
  await expect(name).not.toHaveAttribute("aria-activedescendant");
  await press(false);
  await expect(name).toHaveAttribute("aria-activedescendant", "catalog-suggestions-0");
});

test("a scan finished on a polish the user owns saves its barcode, with or without another bottle (#1008)", async ({ page }) => {
  const owned = catalogRow({ status: "owned", quantity: 3 });
  const { saves } = await mockAddForm(page, {
    search: () => [owned],
    save: (body) => ({ status: 201, json: { ...owned, quantity: body.addBottle ? 4 : 3, saved: { as: "catalog", alreadyHeld: true } } }),
  });
  const scan = "/polishes/new/?barcode=0036000291452&barcodeFormat=upc_a&capture=0b7f7a1e-3c55-4c0e-9a51-0a6f6d1c2b3a&name=Big+Apple+Red&returnTo=%2Frapid-add";
  for (const [button, addBottle] of [["Save the barcode to it", undefined], ["Add another bottle", true]] as const) {
    await page.goto(scan);
    // A count typed before the pick is about a new polish; it must not replace the one they have.
    await page.getByText("More details").click();
    await page.getByLabel("Quantity").fill("7");
    await page.getByRole("option", { name: /Big Apple Red.*Owned/ }).click();
    await expect(page.getByLabel("Quantity")).toHaveCount(0);
    await expect(page.getByTestId("picked-polish")).toContainText("You already have this polish. Save the barcode to it");
    await page.getByRole("button", { name: button }).click();
    await expect(page).toHaveURL(/\/rapid-add/);
    const body = saves.at(-1)!;
    expect(body).toMatchObject({ shadeId: "12", barcode: "0036000291452", captureId: "0b7f7a1e-3c55-4c0e-9a51-0a6f6d1c2b3a" });
    // The API adds to the count it has: the one on this page can be old.
    expect(body.addBottle).toBe(addBottle);
    expect(body).not.toHaveProperty("quantity");
    await expect(page.getByText(`Saved. You have ${addBottle ? 4 : 3} bottles`)).toBeVisible();
  }
  // Typed by hand and not picked: only the server knows that they have it (#1017).
  await page.goto(scan);
  await page.getByLabel(/^Brand/).fill("OPI");
  await page.getByLabel(/^Color/).first().fill("Red");
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(page.getByText("Saved. You have 3 bottles")).toBeVisible();
  await expect(page.getByText("Added to your collection")).toHaveCount(0);
  expect(saves).toHaveLength(3);
});

test("another bottle that got no answer is sent as a retry, but not once another polish is chosen", async ({ page }) => {
  const owned = catalogRow({ status: "owned", quantity: 3 });
  const other = catalogRow({ id: "11", name: "Big Apple Green", status: "owned", quantity: 1 });
  const { saves } = await mockAddForm(page, { search: () => [owned, other] });
  await page.goto("/polishes/new/?capture=0b7f7a1e-3c55-4c0e-9a51-0a6f6d1c2b3a&name=Big+Apple&returnTo=%2Frapid-add");
  await page.getByRole("option", { name: /Big Apple Red.*Owned/ }).click();
  const add = page.getByRole("button", { name: "Add another bottle" });
  for (const tries of [1, 2]) {
    await add.click();
    await expect.poll(() => saves.length).toBe(tries);
    await expect(add).toBeEnabled();
  }
  await page.getByRole("button", { name: "Not this one" }).click();
  await page.getByRole("option", { name: /Big Apple Green.*Owned/ }).click();
  await add.click();
  await expect.poll(() => saves.length).toBe(3);
  expect(saves.map((body) => [body.shadeId, body.addBottle, body.retry])).toEqual([["12", true, undefined], ["12", true, true], ["11", true, undefined]]);
});

test("an owned polish named again for another list stays, and the page says so", async ({ page }) => {
  for (const [status, list] of [["Wishlist", "wishlist"], ["Destash", "destash list"], ["Archived", "archive"]] as const) {
    await mockAddForm(page, { save: () => ({ status: 201, json: { ...catalogRow({ status: "owned", quantity: 3 }), saved: { as: "catalog", alreadyHeld: true } } }) });
    await fillRequired(page);
    await page.getByText("More details").click();
    await page.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: status }).click();
    await page.getByRole("button", { name: "Save Polish" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Already in your collection" })).toBeVisible();
    await expect(page.getByTestId("saved-polish")).toContainText(`with 3 bottles: it was not moved to your ${list}, and no bottle was added.`);
  }
});

test("a count that cannot be saved stays in the box with its error (#1008)", async ({ page }) => {
  const bodies = await openEdit(page, heldPolish);
  const quantity = page.getByLabel("Quantity");
  for (const wrong of ["-1", "1.5"]) {
    await quantity.fill(wrong);
    await quantity.press("Tab");
    await expect(quantity).toHaveValue(wrong);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(quantity).toBeFocused();
    await expect(quantity).toHaveAccessibleDescription(/whole number from 0/);
  }
  expect(bodies, "nothing was saved, so nothing was archived").toHaveLength(0);
  await quantity.fill("2");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ quantity: 2 });
});

test("leaving a stuck edit for Add Polish gives an empty form, not the edit's spinner", async ({ page }) => {
  await page.route("**/api/polishes/7", () => {}); // never answered
  await page.goto("/polishes/new/?id=7");
  await expect(page.getByText("Loading polish…")).toBeVisible();
  // As the "+ Add Polish" menu does: the same page without the id.
  await page.evaluate(() => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push("/polishes/new"));
  await expect(page.getByRole("heading", { level: 1, name: "Add Polish" })).toBeVisible();
  await expect(page.getByLabel(/^Brand/)).toHaveValue("");
});

test("an add sent again after no answer says so, one the API refused does not", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  const answers = [400, 500, 400];
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 100 } }));
  await page.route("**/api/polishes", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: answers[bodies.length - 1], json: { error: `Answer ${bodies.length}` } });
  });
  await page.goto("/polishes/new/");
  await fillRequired(page);
  // The API's words for what it refused; the page's own for a failure of the server (#1042).
  for (const said of ["Answer 1", "The polish could not be saved. Try again.", "Answer 3"]) {
    await page.getByRole("button", { name: "Save Polish" }).click();
    await expect(page.getByRole("alert").filter({ hasText: said })).toBeVisible();
  }
  expect(bodies.map((body) => body.retry)).toEqual([undefined, undefined, true]);
});

test("an edit sends only what was changed, and a polish deleted elsewhere says so", async ({ page }) => {
  const bodies = await openEdit(page, { ...heldPolish, ownSubmitted: true });
  await page.getByLabel("Notes").fill("Two coats");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ notes: "Two coats" });

  await page.route("**/api/polishes/7", (route) =>
    route.fulfill({ status: 404, json: { error: "This polish is no longer in your collection" } })
  );
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "no longer in your collection" })).toBeVisible();
});

test("a change undone after a save without an answer is sent, since the save may be stored", async ({ page }) => {
  const bodies = await openEdit(page, heldPolish);
  await page.route("**/api/polishes/7", (route) => (route.request().method() === "PUT" ? route.abort() : route.fallback()), { times: 2 });
  await page.getByLabel("Notes").fill("Two coats");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await page.getByLabel("Notes").fill("Three coats");
  // This one gets no answer either.
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ notes: "Three coats" });
});

for (const width of [375, 1280]) {
  test.describe(`a currency typed with the price at ${width} px (#1132)`, () => {
    const priced = { ...heldPolish, purchasePrice: null, purchaseCurrency: null };
    const fields = (page: Page) => ({ price: page.getByLabel("Purchase price"), currency: page.getByLabel("Currency") });
    test.beforeEach(({ page }) => page.setViewportSize({ width, height: 812 }));

    test("€9 is saved as euros, and the form shows it", async ({ page }) => {
      const bodies = await openEdit(page, priced);
      const { price, currency } = fields(page);
      await price.pressSequentially("€9");
      await expect(currency).toHaveValue("EUR");
      await expect(currency).toHaveAccessibleDescription("EUR, from the price you typed.");
      await expect(page.getByText("EUR, from the price you typed.")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect.poll(() => bodies.length).toBe(1);
      expect(bodies[0]).toEqual({ purchasePrice: 9, purchaseCurrency: "EUR" });
    });

    test("a new polish takes it too, by code, and it goes with the price", async ({ page }) => {
      const bodies = await captureSave(page);
      await page.goto("/polishes/new/");
      await fillRequired(page);
      await page.getByText("More details").click();
      const { price, currency } = fields(page);
      await price.pressSequentially("12,50 cad");
      await expect(currency).toHaveValue("CAD");
      await price.fill("");
      await expect(currency).toHaveValue("");
      await price.fill("£8");
      await page.getByRole("button", { name: "Save Polish" }).click();
      await expect.poll(() => bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ purchasePrice: 8, purchaseCurrency: "GBP" });
    });

    test("another currency in the field stays, and the form says so", async ({ page }) => {
      const bodies = await openEdit(page, { ...priced, purchasePrice: 12.5, purchaseCurrency: "USD" });
      const { price, currency } = fields(page);
      await price.fill("€9");
      await expect(currency).toHaveValue("USD");
      await expect(page.getByText("The price says EUR, but this stays USD unless you change it.")).toBeVisible();
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect.poll(() => bodies.length).toBe(1);
      expect(bodies[0]).toEqual({ purchasePrice: 9, purchaseCurrency: "USD" });
      await expect(page.getByRole("alert").filter({ hasText: "Stopped by the test" })).toBeVisible();

      // Emptied, it is filled from the price: also when the form is sent from the field itself.
      await currency.fill("");
      await currency.press("Enter");
      await expect.poll(() => bodies.length).toBe(2);
      expect(bodies[1]).toEqual({ purchasePrice: 9, purchaseCurrency: "EUR" });
      await expect(currency).toHaveValue("EUR");
    });

    test("€9 corrected to $9 is not saved as euros", async ({ page }) => {
      const bodies = await openEdit(page, priced);
      const { price, currency } = fields(page);
      await price.pressSequentially("€9");
      await expect(currency).toHaveValue("EUR");
      await price.press("ControlOrMeta+a");
      await price.pressSequentially("$9");
      await expect(price).toHaveValue("$9");
      await expect(currency).toHaveValue("");
      await expect(page.getByText("from the price you typed")).toHaveCount(0);
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect.poll(() => bodies.length).toBe(1);
      expect(bodies[0]).toEqual({ purchasePrice: 9, purchaseCurrency: null });
    });

    test("three letters that are no currency are refused", async ({ page }) => {
      const bodies = await openEdit(page, priced);
      const { price, currency } = fields(page);
      await price.fill("9 pcs");
      await expect(currency).toHaveValue("");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(price).toHaveAccessibleDescription("Enter a price such as 12.50.");
      expect(bodies).toHaveLength(0);
    });

    test("$ is not guessed", async ({ page }) => {
      const bodies = await openEdit(page, priced);
      const { price, currency } = fields(page);
      await price.fill("$9");
      await expect(currency).toHaveValue("");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect.poll(() => bodies.length).toBe(1);
      expect(bodies[0]).toEqual({ purchasePrice: 9, purchaseCurrency: null });
    });
  });
}
