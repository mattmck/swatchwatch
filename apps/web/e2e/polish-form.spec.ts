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
  await expect(page.getByRole("alert").filter({ hasText: "#C2185B" })).toBeVisible();
  expect(bodies).toHaveLength(0);

  await page.getByRole("button", { name: "Use color #E14F65" }).click();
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

test("a price the browser rejects opens the folded details that hold it", async ({ page }) => {
  await page.goto("/polishes/new/");
  await fillRequired(page);
  const price = page.getByLabel("Purchase price");
  await expect(price).toBeHidden();
  await page.getByText("More details").click();
  await price.fill("-3");
  await page.getByText("More details").click();
  await expect(price).toBeHidden();
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(price).toBeVisible();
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
  for (const name of ["Use color #E14F65", "Rate 3 stars"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0), name).toBeGreaterThanOrEqual(44);
  }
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
  for (const answer of [1, 2, 3]) {
    await page.getByRole("button", { name: "Save Polish" }).click();
    await expect(page.getByRole("alert").filter({ hasText: `Answer ${answer}` })).toBeVisible();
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
