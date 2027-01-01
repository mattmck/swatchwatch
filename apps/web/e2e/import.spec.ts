import { expect, test, type Page } from "@playwright/test";

/** The import page up to the match request, at phone width. Nothing is sent to the API. */
test("a file that is not text is refused with what to do instead", async ({ page }) => {
  await page.goto("/polishes/import/");
  await page.locator("input[type=file]").setInputFiles({
    name: "photo.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0xff, 0xfe]),
  });
  await expect(page.getByText("That file isn't a readable CSV")).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose file" })).toBeVisible();
});

test("the column pickers fit the screen", async ({ page }) => {
  await page.goto("/polishes/import/");
  await page.locator("input[type=file]").setInputFiles({
    name: "list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Brand,Shade Name,Finish\nOPI,Big Apple Red,creme\n"),
  });
  const card = await page.getByRole("table").locator("..").boundingBox();
  for (const column of ["Brand", "Shade Name", "Finish"]) {
    const box = await page.getByRole("combobox", { name: `Import ${column} as` }).boundingBox();
    expect(box!.x + box!.width, column).toBeLessThanOrEqual(card!.x + card!.width);
  }
  await expect(page.getByRole("button", { name: "Match 1 row" })).toBeEnabled();
});

/** The review of a file of three rows, answered here: two lower a count, one is found by search. */
async function review(
  page: Page,
  held: (shadeId: string) => { status: string; quantity: number } | null,
  change: (rows: { values: { quantity: number }; shadeId: string; candidates: unknown[] }[]) => void = () => {}
) {
  const row = (rowNumber: number, name: string, quantity: number) => ({
    rowNumber,
    values: { brand: "OPI", name, finishes: [], quantity },
    matchState: "matched",
    confidence: 1,
    candidates: [
      { shadeId: String(rowNumber), brand: "OPI", name, finishes: [], hex: "#C4113C", confidence: 1, inCollection: held(String(rowNumber)) !== null, held: held(String(rowNumber)), userSubmitted: false, exactMatch: true },
    ],
    action: "match",
    shadeId: String(rowNumber),
    warnings: [],
    errors: [],
  });
  const rows = [row(2, "Big Apple Red", 1), row(3, "Cajun Shrimp", 4), row(4, "Lincoln Park", 0)];
  change(rows);
  const session = {
    id: "0b7f7a1e-3c55-4c0e-9a51-0a6f6d1c2b3a", fileName: "mine.csv", status: "review", delimiter: ",", headers: [], headerRowIndex: 0,
    mapping: { brand: 0, name: 1, quantity: 2 }, rows, counts: { total: 3, matched: 3, ambiguous: 0, unmatched: 0, invalid: 0 },
    createdAt: "2026-12-28T00:00:00.000Z", expiresAt: "2027-01-28T00:00:00.000Z", committedAt: null, result: null,
  };
  await page.route("**/api/polish-imports**", (route) => route.fulfill({ status: 201, json: session }));
  await page.goto("/polishes/import/");
  await page.locator("input[type=file]").setInputFiles({
    name: "mine.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Brand,Shade Name,Quantity\nOPI,Big Apple Red,1\nOPI,Cajun Shrimp,4\nOPI,Lincoln Park,0\n"),
  });
  await page.getByRole("button", { name: "Match 3 rows" }).click();
  await expect(page.getByText("Review matches")).toBeVisible();
}

for (const width of [375, 1280]) {
  test.describe(`the counts an import lowers, ${width} px (#1041)`, () => {
    test.use({ viewport: { width, height: 812 } });

    test("are named before anything is written, and on their own rows", async ({ page }) => {
      await review(page, (id) => ({ status: "owned", quantity: { "2": 3, "3": 1 }[id] ?? 2 }));
      const note = page.getByTestId("lowered-counts");
      await expect(note).toContainText("1 polish will have fewer bottles than now.");
      await expect(note).toContainText("OPI Big Apple Red: 3 now, 1 after");
      await expect(page.getByTestId("row-plan")).toHaveText(["You have 3 bottles. This sets it to 1.", "You have 1 bottle. This sets it to 4."]);
      // 0 in the sheet lowers a count too, once the user has said what it means.
      await page.getByRole("button", { name: "Mark as archived" }).click();
      await expect(note).toContainText("2 polishes will have fewer bottles than now.");
      await expect(note).toContainText("OPI Lincoln Park: 2 now, 0 after");
      await page.getByRole("combobox", { name: "Decision for row 2" }).click();
      await page.getByRole("option", { name: "Skip this row" }).click();
      await expect(note).not.toContainText("Big Apple Red");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
    });
  });
}

test("an import that lowers nothing says nothing about it, and a polish found by search is looked up (#1041)", async ({ page }) => {
  await review(page, () => null);
  await expect(page.getByTestId("lowered-counts")).toHaveCount(0);
  await expect(page.getByTestId("row-plan")).toHaveCount(0);

  await page.route("**/api/catalog/search?*", (route) =>
    route.fulfill({ json: { results: [{ shadeId: "9", brand: "OPI", name: "Big Apple Blue", similarity: 0.7 }], query: "", total: 1 } })
  );
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/polishes/9", async (route) => {
    await asked;
    await route.fulfill({ json: { id: "9", brand: "OPI", name: "Big Apple Blue", status: "owned", quantity: 5 } });
  });
  await page.getByRole("button", { name: "Search" }).first().click();
  await page.getByRole("button", { name: /Big Apple Blue/ }).click();
  await expect(page.getByTestId("row-plan")).toHaveText("If you have this polish already, its count becomes 1.");
  answer();
  await expect(page.getByTestId("row-plan")).toHaveText("You have 5 bottles. This sets it to 1.");
  await expect(page.getByTestId("lowered-counts")).toContainText("5 now, 1 after");
});

test("a second row of one polish says that it is skipped, and is not counted (#1041)", async ({ page }) => {
  await review(page, () => ({ status: "owned", quantity: 2 }), (rows) => {
    const [first, second] = rows;
    first.values.quantity = 2;
    Object.assign(second, { shadeId: first.shadeId, candidates: first.candidates });
    second.values.quantity = 1;
  });
  await expect(page.getByTestId("row-plan")).toHaveText(["The same polish as row 2 of your sheet, so this row is skipped."]);
  await expect(page.getByTestId("lowered-counts")).toHaveCount(0);
  // The third row still waits for its status.
  await expect(page.getByRole("button", { name: "Import 1 polish" })).toBeEnabled();
});
