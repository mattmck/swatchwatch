import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addToSelection,
  emptySelection,
  isSelected,
  isSelectionFull,
  pageSelectionState,
  selectAllOffer,
  selectOnly,
  selectedAllText,
  selectionClearedText,
  selectionText,
  wholeListOverflow,
  wholeListOverflowOffer,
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
    assert.deepEqual(selectOnly(pick(3, "8", "9"), ["1", "2", "3"]).ids, ["1", "2", "3"]);
    assert.deepEqual(selectOnly(pick(3, "8", "9"), ["1", "2", "3", "4"]).ids, ["1", "2", "3"]);
    assert.equal(selectAllOffer(pick(5, "1", "2"), page, 9)!.label, "Select the first 5");
    assert.equal(selectAllOffer(pick(5, "1", "2", "8"), page, 9)!.label, "Select only the first 5", "the 8 is let go");
  });

  it("does not fit when ticks of another search take the room, and says how many would", () => {
    const list = Array.from({ length: 100 }, (_, i) => `l${i}`);
    const others = Array.from({ length: 200 }, (_, i) => `o${i}`);
    const ticked = addToSelection(emptySelection(250), [...others, ...list.slice(0, 25)]);
    const overflow = wholeListOverflow(ticked, list);
    assert.deepEqual(overflow, { fits: 50, others: 200 });
    assert.deepEqual(wholeListOverflowOffer(ticked, overflow!, 100), {
      label: "Select only these 100",
      note: "Only 50 of these 100 fit beside the 200 ticked elsewhere. 250 is the most at once.",
    });
  });

  it("fits up to the last one, and what is on both lists counts once", () => {
    assert.equal(wholeListOverflow(pick(5, "8", "9"), ["1", "2", "3"]), null);
    assert.equal(wholeListOverflow(pick(5, "8", "9", "3"), ["1", "2", "3"]), null);
    assert.deepEqual(wholeListOverflow(pick(5, "7", "8", "9"), ["1", "2", "3"]), { fits: 2, others: 3 });
    assert.deepEqual(wholeListOverflow(pick(2, "8", "9"), ["1"]), { fits: 0, others: 2 });
  });

  it("ticks them on top of what is ticked, each once, as far as there is room", () => {
    assert.deepEqual(addToSelection(pick(5, "9", "2"), ["1", "2", "3"]).ids, ["9", "2", "1", "3"]);
    assert.deepEqual(addToSelection(pick(3, "9", "2"), ["1", "2", "3"]).ids, ["9", "2", "1"]);
  });
});
