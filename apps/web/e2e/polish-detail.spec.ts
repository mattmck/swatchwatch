import { expect, test } from "@playwright/test";

/** `/polishes/detail` at phone width, with the polish answered here. */
const catalogPolish = {
  id: "7",
  shadeId: "7",
  brand: "OPI",
  name: "Big Apple Red",
  color: "Big Apple Red",
  colorFamily: "red",
  vendorHex: "#C2185B",
  finishes: ["creme"],
  status: null,
  sourceImageUrls: Array.from({ length: 9 }, (_, i) => `http://localhost:1/${i}.jpg`),
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

test("a catalog polish can be added from its own page", async ({ page }) => {
  const updates: unknown[] = [];
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) => 
    route.fulfill({ json: { target: { shadeId: "7", displayHex: "#C2185B", displayHexSource: "vendor", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
  );
  await page.route("**/api/polishes/7", (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: catalogPolish });
    updates.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...catalogPolish, status: "owned", quantity: 1 } });
  });
  await page.goto("/polishes/detail/?id=7");
  const main = page.getByRole("main");
  await expect(main.getByText("Not added")).toBeVisible();
  // Nothing to remove, no bottles and no rating while it is not on the user's list.
  await expect(main.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(main.getByText("Bottles")).toHaveCount(0);

  await expect(main.getByRole("link", { name: /picture/ })).toHaveCount(6);
  await main.getByRole("button", { name: "Show all 9 pictures" }).click();
  await expect(main.getByRole("link", { name: /picture/ })).toHaveCount(9);

  await main.getByRole("button", { name: "Add to collection" }).click();
  await expect(main.getByText("Owned", { exact: true })).toBeVisible();
  // With how the polish was when it was read (#1039).
  expect(updates).toEqual([{ quantity: 1, status: "owned", expected: { status: null } }]);
  await expect(main.getByRole("button", { name: "Add to collection" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Remove" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Edit" })).toBeVisible();
});

test("similar colors ask for color polishes only, and a guessed color is not graded", async ({ page }) => {
  const queries: string[] = [];
  await page.route("**/api/polishes?*", (route) => {
    queries.push(new URL(route.request().url()).search);
    const guessed = { ...catalogPolish, id: "8", shadeId: "8", name: "Mirage", vendorHex: undefined, nameHex: "#C2185C", colorDistance: 0.01 };
    return route.fulfill({ json: { polishes: [guessed], total: 1, page: 1, pageSize: 6 } });
  });
  await page.route("**/api/polishes/7/dupes*", (route) =>
    route.fulfill({ json: { target: { shadeId: "7", displayHex: "#C2185B", displayHexSource: "vendor", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 3 } })
  );
  await page.route("**/api/polishes/7", (route) => route.fulfill({ json: catalogPolish }));
  await page.goto("/polishes/detail/?id=7");
  const similar = page.getByRole("link", { name: /Mirage/ });
  await expect(similar).toContainText("Estimated color");
  await expect(similar).not.toContainText("%");
  expect(queries.filter((query) => query.includes("nearHex="))).not.toHaveLength(0);
  for (const query of queries.filter((q) => q.includes("nearHex="))) expect(query).toContain("category=color");
  // The check ran and found nothing: no card about dupes at all.
  await expect(page.getByTestId("dupes-unchecked")).toHaveCount(0);
});

test("a color guessed from the name says the dupe check could not run", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) =>
    route.fulfill({ json: { target: { shadeId: "7", displayHex: "#C2185B", displayHexSource: "name", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
  );
  await page.route("**/api/polishes/7", (route) =>
    route.fulfill({ json: { ...catalogPolish, vendorHex: undefined, nameHex: "#C2185B" } })
  );
  await page.goto("/polishes/detail/?id=7");
  await expect(page.getByTestId("dupes-unchecked")).toContainText("only a guess from its name");
});

test("a polish that is not there leads back to the collection; one that failed to load is asked for again", async ({ page }) => {
  let answer = { status: 500, json: { error: "Failed to fetch polish" } as Record<string, unknown> };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/polishes/7", (route) => route.fulfill(answer));
  await page.goto("/polishes/detail/?id=7");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  answer = { status: 200, json: catalogPolish };
  await retry.click();
  await expect(page.getByRole("heading", { level: 1, name: "Big Apple Red" })).toBeVisible();

  answer = { status: 404, json: { error: "Polish not found" } };
  await page.reload();
  await expect(page.getByText("This polish isn't here")).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to Polishes" })).toHaveAttribute("href", /\/polishes\/?\?status=owned/);
});

test("nothing is a match % away from a color that is only a guess", async ({ page }) => {
  const near = { ...catalogPolish, id: "8", shadeId: "8", name: "Mirage", colorDistance: 0 };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [near], total: 1, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/polishes/7", (route) => route.fulfill({ json: { ...catalogPolish, vendorHex: undefined, nameHex: "#C2185B" } }));
  await page.goto("/polishes/detail/?id=7");
  await expect(page.getByRole("link", { name: /Mirage/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Mirage/ })).not.toContainText("%");
  await expect(page.getByText(/guessed from this polish's name/)).toBeVisible();
});

for (const width of [320, 375, 1280]) {
  test(`the shine never runs under a long name at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const long = { ...catalogPolish, name: "I Will Go Insane and I Will Take You With Me", finishes: ["holographic"] };
    await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
    await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/polishes/7", (route) => route.fulfill({ json: long }));
    await page.goto("/polishes/detail/?id=7");
    const words = (await page.getByTestId("polish-words").boundingBox())!;
    const shine = (await page.getByTestId("polish-shine").boundingBox())!;
    const apart = words.y >= shine.y + shine.height || words.x + words.width <= shine.x;
    expect(apart, JSON.stringify({ words, shine })).toBe(true);
  });
}

test("a finish read from the photo is shown as a guess", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  let answer: Record<string, unknown> = { ...catalogPolish, finishes: [], detectedFinishes: ["shimmer"] };
  await page.route("**/api/polishes/7", (route) => route.fulfill({ json: answer }));
  await page.goto("/polishes/detail/?id=7");
  const finish = page.getByRole("definition").filter({ hasText: "Shimmer" });
  await expect(finish).toContainText("Guessed from the photo");

  answer = { ...catalogPolish, finishes: ["shimmer"] };
  await page.reload();
  await expect(finish).toBeVisible();
  await expect(finish).not.toContainText("uessed");
});

test("a polish without a color shows no dot for one, and one's own leads to adding it (#1042)", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
  await page.route("**/api/polishes/7", (route) =>
    route.fulfill({ json: { ...catalogPolish, vendorHex: undefined, color: "Teal", ownSubmitted: true, status: "owned", quantity: 1 } })
  );
  await page.goto("/polishes/detail/?id=7");
  const color = page.locator("dl > div").filter({ hasText: /^Color/ });
  await expect(color).toContainText("Teal");
  await expect(color.locator("[style*=background-color]")).toHaveCount(0);
  await expect(color.getByRole("link", { name: /^Add one/ })).toHaveAttribute("href", /\/polishes\/new\/?\?id=7&returnTo=.*#swatch$/);
});

for (const width of [375, 1280]) {
  test(`a color an admin picked is not called the brand's at ${width} px (#1132)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let answer: Record<string, unknown> = { ...catalogPolish, vendorHexChecked: true, status: "owned", quantity: 1, inventoryItemId: "70" };
    await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 6 } }));
    await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/inventory/70/nail-photo", (route) => route.fulfill({ json: { photo: null } }));
    await page.route("**/api/polishes/7", (route) => route.fulfill({ json: answer }));
    await page.goto("/polishes/detail/?id=7");
    await expect(page.getByTestId("polish-words")).toContainText("#C2185B, checked by SwatchWatch");
    await expect(page.getByRole("img", { name: "Checked color: #C2185B" })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/from the brand|Brand's color/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // The brand's own color still says so.
    answer = { ...answer, vendorHexChecked: false };
    await page.reload();
    await expect(page.getByTestId("polish-words")).toContainText("#C2185B, from the brand");
    await expect(page.getByRole("img", { name: "Brand's color: #C2185B" })).toBeVisible();
  });

  test(`a shop's list is no collection and no finish on the polish page at ${width} px (#1132)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let answer: Record<string, unknown> = { ...catalogPolish, brand: "Mooncat", collection: "all-products", finish: "all-products", finishes: [] };
    await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [{ ...answer, id: "8", shadeId: "8", name: "Neighbor", colorDistance: 0.01 }], total: 1, page: 1, pageSize: 6 } }));
    await page.route("**/api/polishes/7/dupes*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/polishes/7", (route) => route.fulfill({ json: answer }));
    await page.goto("/polishes/detail/?id=7");
    const fact = (label: RegExp) => page.locator("dl > div").filter({ hasText: label });
    await expect(fact(/^Finish/)).toContainText("Not known yet");
    await expect(fact(/^Collection/)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Neighbor/ })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/all-products/i);

    answer = { ...answer, collection: "danse-macabre" };
    await page.reload();
    await expect(fact(/^Collection/)).toContainText("danse-macabre");
  });
}

test("an address without a polish says so, with a way back (#1152)", async ({ page }) => {
  await page.goto("/polishes/detail/");
  await expect(page.getByText("No polish here")).toBeVisible();
  await page.getByRole("link", { name: "Back to Polishes" }).click();
  await expect(page).toHaveURL(/\/polishes\/?\?status=owned/);
});
