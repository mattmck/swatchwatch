import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptySelection,
  isSelected,
  isSelectionFull,
  pageSelectionState,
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
