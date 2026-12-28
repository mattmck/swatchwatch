/** "Remove from wishlist" on a polish's page (#1071), against an API with the server's rules. */
import { answerQuestions, refusal, render, unmount, type Api } from "./render";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import type { Polish, PolishDeleteRequest, PolishDetailKind } from "swatchwatch-shared";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

const REMOVE = "Remove from wishlist";

/** A wishlist polish. `from`: where it was before; `details`: what the API says it holds. */
function wishlisted(row: Partial<Polish>, { from, details = [] }: { from?: Partial<Polish>; details?: PolishDetailKind[] } = {}) {
  let now = { id: "7", shadeId: "7", brand: "OPI", name: "Big Apple Red", vendorHex: "#C0392B", finishes: ["creme"], status: "wishlist", quantity: 0, inventoryItemId: "70", createdAt: "2026-01-01", updatedAt: "2026-01-01", ...row } as Polish;
  const api: Api = {
    "GET /polishes/7": () => now,
    "GET /polishes/7/dupes": { dupeCount: 0, highCount: 0, dupes: [] },
    "GET /polishes?": { polishes: [], total: 0, page: 1, pageSize: 100 },
    "GET /inventory/": { photo: null },
    "DELETE /polishes/7": (body: unknown) => {
      const { offWishlist, confirmed } = (body ?? {}) as PolishDeleteRequest;
      if (!offWishlist) return refusal(409, { error: "An old app's delete.", code: "polish_has_details", details });
      if (from) now = { ...now, ...from };
      else if (details.length > 0 && !confirmed) return refusal(409, { error: "Not removed.", code: "polish_has_details", details });
      else now = { ...now, status: null, quantity: 0, inventoryItemId: undefined };
      return { message: "", id: "70", polish: now };
    },
  };
  return { api, now: () => now };
}
const open = (api: Api) => render(createElement(PolishDetailScreen), { api, params: { id: "7" } });

describe("Remove from wishlist", () => {
  afterEach(async () => {
    mock.restoreAll();
    await unmount();
  });

  it("takes a bare polish off the list without a question", async () => {
    const asked = answerQuestions(false);
    const server = wishlisted({});
    const screen = await open(server.api);
    await screen.press(REMOVE);
    assert.deepEqual([asked, screen.bodies("DELETE")], [[], [{ offWishlist: true }]]);
    assert.match(screen.text(), /Removed from your wishlist\./);
    assert.ok(screen.button("Add to wishlist"), "it is on no list now");
  });

  it("puts a polish back where it was before the wishlist, and says where", async () => {
    for (const [from, message] of [
      [{ status: "owned", quantity: 3 }, "Back in your collection, 3 bottles."],
      [{ status: "destash", quantity: 1 }, "Back in Destash, 1 bottle."],
      [{ status: "archived", quantity: 2 }, "Back in your archive. "],
    ] as const) {
      const asked = answerQuestions(false);
      const server = wishlisted({ notes: "Wedding polish", rating: 5 }, { from, details: ["rating", "notes"] });
      const screen = await open(server.api);
      await screen.press(REMOVE);
      assert.deepEqual([asked, screen.bodies("DELETE")], [[], [{ offWishlist: true }]]);
      assert.ok(screen.text().includes(message), screen.text());
      assert.equal(server.now().notes, "Wedding polish");
      assert.equal(screen.button(REMOVE), undefined);
    }
  });

  it("asks before it deletes what is the user's own, naming it, and keeps it on a no", async () => {
    const asked = answerQuestions(false);
    const server = wishlisted({ notes: "for spring" }, { details: ["notes", "photo"] });
    const screen = await open(server.api);
    await screen.press(REMOVE);
    assert.deepEqual(asked, ["Take OPI Big Apple Red off your wishlist?\n\nYour notes and nail photo for it are deleted for good."]);
    assert.deepEqual(screen.bodies("DELETE"), [{ offWishlist: true }]);
    assert.equal(server.now().status, "wishlist");
    assert.doesNotMatch(screen.text(), /Removed from your wishlist|Not removed/);
    assert.ok(screen.button(REMOVE), "it can be tried again");
  });

  it("deletes it after a yes", async () => {
    answerQuestions(true);
    const server = wishlisted({ notes: "for spring" }, { details: ["notes"] });
    const screen = await open(server.api);
    await screen.press(REMOVE);
    assert.deepEqual(screen.bodies("DELETE"), [{ offWishlist: true }, { offWishlist: true, confirmed: true }]);
    assert.equal(server.now().status, null);
    assert.match(screen.text(), /Removed from your wishlist\./);
  });

  it("shows any other refusal as the server words it", async () => {
    const asked = answerQuestions(true);
    const { api } = wishlisted({});
    const error = "This polish was changed somewhere else, so nothing was changed.";
    const screen = await open({ ...api, "DELETE /polishes/7": () => refusal(409, { error, code: "polish_changed" }) });
    await screen.press(REMOVE);
    assert.deepEqual([asked, screen.bodies("DELETE")], [[], [{ offWishlist: true }]]);
    assert.ok(screen.text().includes(error));
  });
});
