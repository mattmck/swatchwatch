/** The CSV import says what it does to a bottle count before anything is written (#1126). */
import { render, unmount } from "./render";
import { importFile } from "./setup";
import { BASE, inApp } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { PolishImportRow, PolishImportSession } from "swatchwatch-shared";
import ImportScreen from "@/app/(app)/import";

afterEach(unmount);

/** A row matched to polish `shadeId`, of which the user has `held` bottles. */
function row(rowNumber: number, name: string, quantity: number, held: number | null, shadeId = String(rowNumber)): PolishImportRow {
  return {
    rowNumber,
    values: { brand: "Mooncat", name, finishes: [], quantity },
    matchState: "matched",
    confidence: 1,
    candidates: [
      {
        shadeId, brand: "Mooncat", name, finishes: [], hex: "#C0392B", confidence: 1, userSubmitted: false, exactMatch: true,
        inCollection: held !== null,
        held: held === null ? null : { status: "owned", quantity: held },
      },
    ],
    action: "match",
    shadeId,
    warnings: [],
    errors: [],
  } as PolishImportRow;
}

async function review(rows: PolishImportRow[]) {
  importFile.picked = { name: "polishes.csv", text: "Brand,Name,Quantity\nMooncat,Teddy Girl,1\n" };
  const session = { id: "9", status: "review", rows } as unknown as PolishImportSession;
  const screen = await render(inApp(ImportScreen), { api: { ...BASE, "POST /polish-imports": session } });
  await screen.press("Choose a CSV file");
  await new Promise((resolve) => setTimeout(resolve, 60));
  await screen.press("Match to the catalog");
  return screen;
}

describe("the review of an import", () => {
  it("names every count it would lower, above the list and on its row", async () => {
    const screen = await review([row(2, "Teddy Girl", 1, 3), row(3, "Night Owl", 4, 2), row(4, "New Here", 1, null)]);
    assert.match(screen.text(), /1 polish will have fewer bottles than now\./);
    assert.match(screen.text(), /Mooncat Teddy Girl: 3 now, 1 after/);
    assert.match(screen.text(), /The number in your sheet replaces the one you have here\. To keep yours, choose “Skip”\./);
    assert.match(screen.text(), /You have 3 bottles\. This sets it to 1\./);
    assert.match(screen.text(), /You have 2 bottles\. This sets it to 4\./);
    assert.ok(screen.button("Import 3 polishes"));
  });

  it("says nothing of it once the row is skipped, or when no count goes down", async () => {
    const screen = await review([row(2, "Teddy Girl", 1, 3)]);
    await screen.press("Skip");
    assert.doesNotMatch(screen.text(), /fewer bottles|This sets it to/);
    assert.doesNotMatch((await review([row(2, "Night Owl", 4, 2)])).text(), /fewer bottles/);
  });

  it("a second row of one polish is skipped, and not counted", async () => {
    const screen = await review([row(2, "Teddy Girl", 1, 1, "7"), row(3, "Teddy Girl", 2, 1, "7")]);
    assert.match(screen.text(), /The same polish as row 2 of your sheet, so this row is skipped\./);
    assert.ok(screen.button("Import 1 polish"));
  });
});
