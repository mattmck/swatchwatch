import { expect, test } from "@playwright/test";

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
