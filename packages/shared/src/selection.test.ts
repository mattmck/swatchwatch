import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addToSelection,
  emptySelection,
  isSelected,
  isSelectionFull,
  pageSelectionState,
  selectAllOffer,
  selectWholeList,
  selectedAllText,
  selectionClearedText,
  selectionText,
  togglePageSelected,
  toggleSelected,
} from "./selection";

const pick = (max: number, ...ids: string[]) => ids.reduce(toggleSelected, emptySelection(max));

describe("select mode", () => {
  it("ticks and unticks, in the order of the taps", () => {
    assert.deepEqual(pick(10, "3", "1", "2").ids, ["3", "1", "2"]);
    assert.deepEqual(pick(10, "3", "1", "3").ids, ["1"]);
    assert.equal(isSelected(pick(10, "3"), "3"), true);
  });

  it("stops at the most one request takes, and still unticks then", () => {
    const full = pick(2, "1", "2");
    assert.equal(isSelectionFull(full), true);
    assert.deepEqual(toggleSelected(full, "3").ids, ["1", "2"]);
    assert.deepEqual(toggleSelected(full, "1").ids, ["2"]);
    assert.equal(selectionText(full), "2 selected, the most at once");
  });

  it("knows how much of a page is ticked", () => {
    assert.equal(pageSelectionState(pick(10), ["1", "2"]), "none");
    assert.equal(pageSelectionState(pick(10, "1", "9"), ["1", "2"]), "some");
    assert.equal(pageSelectionState(pick(10, "2", "1"), ["1", "2"]), "all");
    assert.equal(pageSelectionState(pick(10, "1"), []), "none");
  });

  it("ticks the page on top of what was ticked on others, and unticks only the page", () => {
    const both = togglePageSelected(pick(10, "9", "2"), ["1", "2", "3"]);
    assert.deepEqual(both.ids, ["9", "2", "1", "3"]);
    assert.deepEqual(togglePageSelected(both, ["1", "2", "3"]).ids, ["9"]);
  });

  it("ticks a page only as far as there is room", () => {
    assert.deepEqual(togglePageSelected(pick(3, "9"), ["1", "2", "3"]).ids, ["9", "1", "2"]);
  });

  it("says how many", () => {
    assert.equal(selectionText(pick(10, "1", "2")), "2 selected");
    assert.deepEqual([1, 40].map(selectionClearedText), ["1 polish was ticked.", "40 polishes were ticked."]);
  });
});

describe("the rest of the list (#1134)", () => {
  const page = ["1", "2"];

  it("is offered once the page is ticked, and only when there is more", () => {
    assert.equal(selectAllOffer(pick(250), page, 140), null);
    assert.equal(selectAllOffer(pick(250, "1"), page, 140), null);
    assert.equal(selectAllOffer(pick(250, "1", "2"), page, 2), null);
    assert.deepEqual(selectAllOffer(pick(250, "2", "1", "9"), page, 140), { label: "Select all 140", note: null });
    assert.deepEqual(selectAllOffer(pick(250, "1", "2"), page, 250), { label: "Select all 250", note: null });
  });

  it("says how many one go takes when the list is longer", () => {
    assert.deepEqual(selectAllOffer(pick(250, "1", "2"), page, 1412), {
      label: "Select the first 250",
      note: "This list has 1,412, and 250 is the most at once.",
    });
    assert.equal(selectAllOffer(pick(2, "1", "2"), page, 1412), null, "nothing more fits");
  });

  it("says what is ticked then", () => {
    assert.equal(selectedAllText(140, 140), "All 140 are ticked.");
    assert.equal(selectedAllText(250, 1412), "The first 250 of 1,412 are ticked.");
  });

  it("ticks exactly the first ones of a list that is longer than one go, whatever page was ticked", () => {
    assert.deepEqual(selectWholeList(pick(3, "8", "9"), ["1", "2", "3"], 9).ids, ["1", "2", "3"]);
    assert.deepEqual(selectWholeList(pick(5, "8", "2"), ["1", "2", "3"], 3).ids, ["8", "2", "1", "3"]);
  });

  it("ticks them on top of what is ticked, each once, as far as there is room", () => {
    assert.deepEqual(addToSelection(pick(5, "9", "2"), ["1", "2", "3"]).ids, ["9", "2", "1", "3"]);
    assert.deepEqual(addToSelection(pick(3, "9", "2"), ["1", "2", "3"]).ids, ["9", "2", "1"]);
  });
});
