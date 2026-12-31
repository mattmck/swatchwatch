import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STORAGE_PLACE_NAME_MAX_LENGTH,
  allElsewhereMessage,
  canHavePlace,
  completeOrder,
  deletePlaceQuestion,
  findPlaceByName,
  lastUsedFirst,
  livesInText,
  moreElsewhereText,
  moveInOrder,
  moveToTop,
  moveUndoneMessage,
  movedMessage,
  parsePlaceFilter,
  parseStoragePlaceName,
  placeDeletedMessage,
  placeNameCount,
  placeOfPolish,
  placedElsewhere,
  searchPlaces,
  sortPlacesByName,
  suggestPlaceName,
} from "./storage-places";
import { POLISH_CSV_COLUMNS } from "./types/collection-export";
import { POLISH_STATUSES } from "./types/inventory";
import { matchImportHeader } from "./import/polish-import";

const places = [
  { id: "1", name: "Bin 1" },
  { id: "2", name: "Bin 2" },
  { id: "3", name: "Bin 3" },
];

describe("parseStoragePlaceName", () => {
  it("trims, keeps single spaces and drops control and invisible characters", () => {
    assert.deepEqual(parseStoragePlaceName("  Bin \n\t 3\u200B "), { ok: true, name: "Bin 3" });
    assert.deepEqual(parseStoragePlaceName("Mum’s bathroom"), { ok: true, name: "Mum’s bathroom" });
  });

  it("refuses no name, and one of only spaces", () => {
    for (const value of ["", "   ", "\u200B", undefined, null, 3, {}]) assert.equal(parseStoragePlaceName(value).ok, false);
  });

  it("counts characters as Postgres does, not UTF-16 units", () => {
    assert.equal(parseStoragePlaceName("💅".repeat(STORAGE_PLACE_NAME_MAX_LENGTH)).ok, true);
    assert.equal(parseStoragePlaceName("a".repeat(STORAGE_PLACE_NAME_MAX_LENGTH + 1)).ok, false);
  });
});

describe("the place of a polish", () => {
  it("is shown for owned and destash only, whatever the row still carries", () => {
    const storagePlace = places[0];
    const shown = POLISH_STATUSES.filter((status) => placeOfPolish({ status, storagePlace }) !== null);
    assert.deepEqual(shown, ["owned", "destash"]);
    assert.equal(placeOfPolish({ status: null, storagePlace }), null);
    assert.equal(placeOfPolish({ status: "owned" }), null);
    assert.equal(canHavePlace(undefined), false);
  });
});

describe("names", () => {
  it("finds a place however its name is written", () => {
    assert.equal(findPlaceByName(places, " bin 3")?.id, "3");
    assert.equal(findPlaceByName(places, "Bin 4"), undefined);
  });

  it("suggests the next free number after the last place, and nothing without a number", () => {
    assert.equal(suggestPlaceName(places), "Bin 4");
    for (const name of ["Bin 9999", "Bin 10000", "Bin 123456"]) assert.equal(suggestPlaceName([{ id: "1", name }]), "", name);
    assert.equal(suggestPlaceName([{ id: "9", name: "Bin 4" }, ...places]), "Bin 5");
    assert.equal(suggestPlaceName([{ id: "1", name: "In my bag" }]), "");
    assert.equal(suggestPlaceName([]), "");
    assert.equal(suggestPlaceName([{ id: "1", name: "7" }]), "8");
    assert.equal(suggestPlaceName([{ id: "1", name: "Box 007" }]), "Box 8");
    assert.equal(suggestPlaceName([{ id: "1", name: `${"0".repeat(50_000)}x` }]), "");
  });
});

describe("order", () => {
  it("moves one step and stops at the ends", () => {
    assert.deepEqual(moveInOrder(["1", "2", "3"], "2", "up"), ["2", "1", "3"]);
    assert.deepEqual(moveInOrder(["1", "2", "3"], "2", "down"), ["1", "3", "2"]);
    assert.deepEqual(moveInOrder(["1", "2", "3"], "1", "up"), ["1", "2", "3"]);
    assert.deepEqual(moveInOrder(["1", "2", "3"], "3", "down"), ["1", "2", "3"]);
    assert.deepEqual(moveInOrder(["1", "2", "3"], "9", "down"), ["1", "2", "3"]);
  });

  it("keeps a place that the new order does not name, after the others", () => {
    assert.deepEqual(completeOrder(["1", "2", "3"], ["3", "1"]), ["3", "1", "2"]);
    assert.deepEqual(completeOrder(["1", "2"], ["2", "2", "8", "1"]), ["2", "1"]);
  });
});

describe("parsePlaceFilter", () => {
  it("takes an id or none, and nothing else", () => {
    assert.equal(parsePlaceFilter("12"), "12");
    assert.equal(parsePlaceFilter(" NONE "), "none");
    for (const value of [null, undefined, "", "0", "-1", "1.5", "bin 3", "1".repeat(16)]) assert.equal(parsePlaceFilter(value), null);
  });
});

describe("words", () => {
  const to = places[2];

  it("says where a polish lives", () => {
    assert.equal(livesInText(to), "Lives in: Bin 3");
    assert.equal(livesInText(null), "Lives in: no place yet");
  });

  it("says how many moved, and why the others did not", () => {
    assert.deepEqual(movedMessage({ moved: 8, already: 0, skipped: 0 }, to), { title: "8 polishes moved to Bin 3" });
    assert.deepEqual(movedMessage({ moved: 1, already: 1, skipped: 2 }, to), {
      title: "1 polish moved to Bin 3",
      description: "1 polish was there already. 2 polishes are not in your collection, so they have no place.",
    });
    assert.deepEqual(movedMessage({ moved: 2, already: 0, skipped: 0 }, null), { title: "2 polishes have no place now" });
    assert.deepEqual(movedMessage({ moved: 0, already: 3, skipped: 0 }, to), { title: "Already in Bin 3" });
    assert.deepEqual(movedMessage({ moved: 0, already: 0, skipped: 1 }, to), {
      title: "Nothing was moved",
      description: "1 polish is not in your collection, so it has no place.",
    });
  });

  it("names the one polish it was about", () => {
    const one = { moved: 1, already: 0, skipped: 0 };
    assert.deepEqual(movedMessage(one, to, "OPI Big Apple Red"), { title: "Moved to Bin 3", description: "OPI Big Apple Red" });
    assert.deepEqual(movedMessage(one, null, "OPI Big Apple Red"), { title: "No place now", description: "OPI Big Apple Red" });
    assert.deepEqual(movedMessage({ moved: 0, already: 0, skipped: 1 }, to, "OPI Big Apple Red"), {
      title: "OPI Big Apple Red was not moved",
      description: "It is not in your collection, so it has no place.",
    });
  });

  it("does not call an undo complete when polishes were moved again since", () => {
    assert.deepEqual(moveUndoneMessage({ moved: 8, already: 0, skipped: 0 }), { title: "8 polishes put back" });
    assert.deepEqual(moveUndoneMessage({ moved: 0, already: 8, skipped: 0 }), { title: "8 polishes put back" }, "sent again");
    assert.equal(moveUndoneMessage({ moved: 6, already: 0, skipped: 2 }).description, "2 polishes changed since, so they were left alone.");
    assert.equal(moveUndoneMessage({ moved: 0, already: 0, skipped: 2 }).title, "Nothing was put back");
  });

  it("says how many polishes lose their place", () => {
    assert.deepEqual(deletePlaceQuestion({ name: "Bin 3", count: 12 }), {
      title: "Delete Bin 3?",
      description: "12 polishes will have no place. They stay in your collection.",
    });
    assert.equal(deletePlaceQuestion({ name: "Bin 3", count: 0 }).description, "No polish lives here.");
    assert.deepEqual(placeDeletedMessage({ name: "Bin 3", count: 1 }), {
      title: "Bin 3 deleted",
      description: "1 polish has no place now.",
    });
  });
});

describe("the export's Place column", () => {
  it("is the last one, and the importer leaves it alone", () => {
    assert.equal(POLISH_CSV_COLUMNS.at(-1)?.key, "place");
    assert.equal(matchImportHeader("Place"), null);
  });
});

describe("a place's polishes that a list leaves out", () => {
  it("are the ones of the other status, and only while the list has a status", () => {
    assert.deepEqual(placedElsewhere(["owned"], 12, 9), { status: "destash", count: 3 });
    assert.deepEqual(placedElsewhere(["destash", "archived"], 12, 0), { status: "owned", count: 12 });
    assert.equal(placedElsewhere(["owned"], 9, 9), null);
    assert.equal(placedElsewhere(["owned"], 8, 9), null, "the two numbers can be from different moments");
    assert.equal(placedElsewhere([], 12, 9), null);
    assert.equal(placedElsewhere(["owned", "destash"], 12, 9), null);
  });

  it("are named with their list", () => {
    assert.equal(moreElsewhereText({ status: "destash", count: 3 }), "3 more are on your Destash list");
    assert.equal(moreElsewhereText({ status: "owned", count: 1 }), "1 more is in My Collection");
    assert.deepEqual(allElsewhereMessage("Bin 1", { status: "owned", count: 9 }), {
      title: "No Destash polish lives in Bin 1",
      description: "9 polishes in My Collection do.",
    });
    assert.deepEqual(allElsewhereMessage(null, { status: "destash", count: 1 }), {
      title: "Every owned polish has a place",
      description: "1 polish on your Destash list has none.",
    });
  });
});

describe("many places (#1134)", () => {
  const many = ["Bin 10", "travel bag", "Bin 2", "Étagère", "Bin 1", "Travel box"].map((name, i) => ({ id: String(i), name }));
  const names = (list: { name: string }[]) => list.map((place) => place.name);

  it("moves one to the top, and leaves an unknown one alone", () => {
    assert.deepEqual(moveToTop(["1", "2", "3"], "3"), ["3", "1", "2"]);
    assert.deepEqual(moveToTop(["1", "2"], "1"), ["1", "2"]);
    assert.deepEqual(moveToTop(["1", "2"], "9"), ["1", "2"]);
  });

  it("sorts by name with the numbers as numbers", () => {
    assert.deepEqual(names(sortPlacesByName(many, "en")), ["Bin 1", "Bin 2", "Bin 10", "Étagère", "travel bag", "Travel box"]);
    assert.equal(many[0].name, "Bin 10", "the list itself stays as it is");
  });

  it("finds a place by a part of its name, whatever the case and the accents", () => {
    assert.deepEqual(names(searchPlaces(many, " TRAVEL ")), ["travel bag", "Travel box"]);
    assert.deepEqual(names(searchPlaces(many, "etag")), ["Étagère"]);
    assert.deepEqual(names(searchPlaces(many, "bin  1")), ["Bin 10", "Bin 1"]);
    assert.equal(searchPlaces(many, "").length, many.length);
    assert.deepEqual(searchPlaces(many, "shelf"), []);
  });

  it("offers the place used last first, and the rest in their own order", () => {
    assert.deepEqual(names(lastUsedFirst(many.slice(0, 3), "2")), ["Bin 2", "Bin 10", "travel bag"]);
    assert.deepEqual(names(lastUsedFirst(many.slice(0, 2), "gone")), ["Bin 10", "travel bag"]);
    assert.deepEqual(names(lastUsedFirst(many.slice(0, 2), null)), ["Bin 10", "travel bag"]);
  });
});

describe("the limit of a name, before it is saved", () => {
  it("counts near the limit, and says by how much it is over", () => {
    assert.equal(placeNameCount("Bin 1"), null);
    assert.equal(placeNameCount("x".repeat(29)), null);
    assert.deepEqual(placeNameCount("x".repeat(30)), { text: "30 of 40 characters", over: false });
    assert.deepEqual(placeNameCount("x".repeat(40)), { text: "40 of 40 characters", over: false });
    assert.deepEqual(placeNameCount("x".repeat(43)), { text: "43 of 40 characters, 3 too many", over: true });
  });

  it("agrees with the check about what counts", () => {
    for (const name of [`  ${"x".repeat(40)}  `, "é".normalize("NFD").repeat(40), "💅".repeat(40), `${"x".repeat(20)}   ${"y".repeat(19)}`, "x".repeat(41)]) {
      assert.equal(placeNameCount(name)!.over, !parseStoragePlaceName(name).ok, name);
    }
  });
});
