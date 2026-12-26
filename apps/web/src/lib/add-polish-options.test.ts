import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { allUserFeatures } from "swatchwatch-shared";
import { ADD_POLISH_OPTIONS, PRIMARY_ADD_POLISH_OPTION, addPolishOptions } from "./add-polish-options";
import { GETTING_STARTED_STEPS } from "./onboarding";

describe("ADD_POLISH_OPTIONS", () => {
  it("offers scan, import and manual, in that order", () => {
    assert.deepEqual(
      ADD_POLISH_OPTIONS.map((option) => [option.id, option.href, option.title]),
      [
        ["scan", "/rapid-add", "Scan a bottle"],
        ["import", "/polishes/import", "Import a spreadsheet"],
        ["manual", "/polishes/new", "Add manually"],
      ]
    );
  });

  it("describes scanning as photos of the bottle, with no barcode promise", () => {
    assert.match(PRIMARY_ADD_POLISH_OPTION.description, /photos of the bottle/);
    for (const option of ADD_POLISH_OPTIONS) {
      assert.doesNotMatch(`${option.title} ${option.description}`, /barcode/i, option.id);
    }
  });

  it("leads with scanning", () => {
    assert.equal(PRIMARY_ADD_POLISH_OPTION.id, "scan");
    assert.equal(PRIMARY_ADD_POLISH_OPTION.href, "/rapid-add");
  });

  it("gives every option a one-sentence description", () => {
    for (const option of ADD_POLISH_OPTIONS) {
      assert.ok(option.description.length > 0, option.id);
      assert.ok(option.description.endsWith("."), option.id);
      assert.equal(option.description.split(".").length - 1, 1, option.id);
      assert.equal(option.description.includes("!"), false, option.id);
    }
  });

  it("sends scan and import to the same pages as the getting-started checklist", () => {
    const stepHref = (id: string) => GETTING_STARTED_STEPS.find((step) => step.id === id)?.href;
    assert.equal(ADD_POLISH_OPTIONS.find((option) => option.id === "scan")?.href, stepHref("scan"));
    assert.equal(ADD_POLISH_OPTIONS.find((option) => option.id === "import")?.href, stepHref("import"));
  });
});

describe("addPolishOptions", () => {
  it("leaves out only the manual form while adding by hand is off", () => {
    const ids = (on: boolean) => addPolishOptions(allUserFeatures(on)).map((option) => option.id);
    assert.deepEqual(ids(true), ["scan", "import", "manual"]);
    assert.deepEqual(ids(false), ["scan", "import"]);
  });
});
