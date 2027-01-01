import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { backWhereItWas, removalText } from "./off-wishlist";

describe("backWhereItWas", () => {
  it("names the list and the bottles it got back", () => {
    assert.equal(backWhereItWas({ status: "owned", quantity: 3 }), "Back in your collection, 3 bottles");
    assert.equal(backWhereItWas({ status: "destash", quantity: 1 }), "Back in Destash, 1 bottle");
    assert.equal(backWhereItWas({ status: "archived", quantity: 3 }), "Back in your archive", "an archived polish holds none");
  });

  it("is nothing for a polish on no list, or still on the wishlist", () => {
    for (const status of [null, undefined, "wishlist"] as const) assert.equal(backWhereItWas({ status, quantity: 2 }), null);
  });
});

describe("removalText", () => {
  it("names what goes, the photo included, and says that the mani log stays", () => {
    assert.equal(removalText(["rating", "notes", "photo"]), "Your rating, notes and nail photo for it are deleted for good.");
    assert.equal(removalText(["photo", "worn"]), "Your nail photo for it is deleted for good. Your mani log keeps the times you wore it.");
    assert.equal(removalText(["notes"]), "Your notes for it are deleted for good.");
    assert.equal(removalText(["worn"]), "Your mani log keeps the times you wore it.");
  });

  it("still says that something goes when the API did not say what", () => {
    assert.equal(removalText([]), "Everything you wrote on it is deleted for good, and your nail photo of it.");
  });
});
