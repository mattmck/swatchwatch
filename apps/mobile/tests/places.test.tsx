/** Storage places (#1117) on the real screens: said, changed, undone, filtered by, and nothing of it with the feature off. */
import { flags, kept, later, offline, refusal, render, settle, signOut, unmount, type Api } from "./render";
import { BASE, collectionOf, inApp, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { act } from "react";
import type { Polish, StoragePlaceAssignRequest, StoragePlaceRef } from "swatchwatch-shared";
import CollectionScreen from "@/app/(app)/(tabs)/index";
import DeleteAccountScreen from "@/app/(app)/account";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(unmount);

const BIN: StoragePlaceRef = { id: "31", name: "Bin 3" };
const BOX: StoragePlaceRef = { id: "32", name: "Box" };
const off = flags({ storagePlaces: false });

/** Polish 1 on a server that has places. */
function shelfOf(storagePlace: StoragePlaceRef | null, more: Partial<Polish> = {}, places = [BIN, BOX]) {
  const collection = collectionOf({ status: "owned", quantity: 1, storagePlace, ...more });
  const known = [...places];
  /** The next move is carried out and nobody hears of it. */
  const losing = { next: false };
  const list = () => ({
    places: known.map((place) => ({ ...place, count: collection.now().storagePlace?.id === place.id ? 1 : 0 })),
    withoutPlace: collection.now().storagePlace ? 0 : 1,
  });
  const api: Api = {
    ...collection.api,
    "GET /storage-places": list,
    "POST /storage-places": (_url: URL, sent: unknown) => {
      const place = { id: "40", name: (sent as { name: string }).name };
      known.push(place);
      return { place: { ...place, count: 0 }, ...list() };
    },
    "PUT /storage-places/assign": (_url: URL, sent: unknown) => {
      const body = sent as StoragePlaceAssignRequest;
      const from = collection.now().storagePlace ?? null;
      const to = "moves" in body ? body.moves[0].storagePlaceId : body.storagePlaceId;
      const place = known.find(({ id }) => id === to) ?? null;
      if (to && !place) return refusal(404, { error: "That place is not there any more.", code: "place_not_found" })();
      if (collection.now().status !== "owned") return { moved: 0, already: 0, skipped: 1, undo: [] };
      if ((from?.id ?? null) === to) return { moved: 0, already: 1, skipped: 0, undo: [] };
      if ("moves" in body && (from?.id ?? null) !== body.onlyFrom) return { moved: 0, already: 0, skipped: 1, undo: [] };
      collection.become({ storagePlace: place });
      if (losing.next) {
        losing.next = false;
        offline();
      }
      return { moved: 1, already: 0, skipped: 0, undo: [{ shadeId: "1", storagePlaceId: from?.id ?? null }] };
    },
  };
  return { ...collection, api, known, losing };
}
const open = (api: Api) => render(inApp(PolishDetailScreen), { api, params: { id: "1" } });

describe("the polish screen", () => {
  it("says where it lives, and one tap in the sheet changes it, with Undo", async () => {
    const server = shelfOf(BIN);
    const screen = await open(server.api);
    assert.match(screen.text(), /Lives in: Bin 3/);
    await screen.press("Change where Shade 1 lives");
    assert.match(screen.button("Bin 3, 1 polish")?.getAttribute("aria-label") ?? "", /Bin 3/);
    await screen.press("Box, 0 polishes");
    assert.match(screen.text(), /Lives in: Box/);
    assert.match(screen.text(), /Moved to Box\./);
    assert.deepEqual(screen.bodies("PUT /storage-places/assign"), [{ shadeIds: ["1"], storagePlaceId: "32" }]);
    await screen.press("Undo the move");
    assert.match(screen.text(), /Lives in: Bin 3/);
    assert.deepEqual(screen.bodies("PUT /storage-places/assign")[1], { moves: [{ shadeId: "1", storagePlaceId: "31" }], onlyFrom: "32" });
    assert.equal(server.now().storagePlace?.id, "31");
  });

  it("an Undo sent again after a lost answer finds the polish back already", async () => {
    const server = shelfOf(BIN);
    const screen = await open(server.api);
    await screen.press("Change where Shade 1 lives");
    await screen.press("Box, 0 polishes");
    server.losing.next = true;
    await screen.press("Undo the move");
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    await screen.press("Undo the move");
    assert.match(screen.text(), /Put back\./);
    assert.match(screen.text(), /Lives in: Bin 3/);
  });

  it("makes the first place there, by the shared rules for a name", async () => {
    const server = shelfOf(null, {}, []);
    const screen = await open(server.api);
    assert.match(screen.text(), /Lives in: no place yet/);
    await screen.press("Choose where Shade 1 lives");
    await screen.press("Add and use it");
    assert.match(document.body.textContent ?? "", /Give the place a name\./);
    await screen.type("Name of the new place", "  Top   drawer ");
    await screen.press("Add and use it");
    assert.deepEqual(screen.bodies("POST /storage-places"), [{ name: "Top drawer" }]);
    assert.match(screen.text(), /Lives in: Top drawer/);
  });

  it("says in the sheet that a place is gone, and shows what there is now", async () => {
    const server = shelfOf(null);
    const screen = await open(server.api);
    await screen.press("Choose where Shade 1 lives");
    server.known.shift();
    await screen.press("Bin 3, 0 polishes");
    await settle();
    assert.match(document.body.textContent ?? "", /That place is not there any more\./);
    assert.ok(screen.button("Bin 3, 0 polishes") === undefined);
    assert.ok(screen.button("Box, 0 polishes"));
    assert.equal(server.now().storagePlace, null);
  });

  it("does not say moved when the polish was archived meanwhile", async () => {
    const server = shelfOf(null);
    const screen = await open(server.api);
    await screen.press("Choose where Shade 1 lives");
    server.become({ status: "archived" });
    await screen.press("Bin 3, 0 polishes");
    assert.match(screen.text(), /Brand Shade 1 was not moved/);
    assert.doesNotMatch(screen.text(), /Lives in: Bin 3/);
  });

  it("keeps the sheet open while a place is being made, so that a failure is heard", async () => {
    const save = later(null);
    const failing = async () => {
      await save.answer();
      return refusal(500, { error: "x" })();
    };
    const screen = await open({ ...shelfOf(null, {}, []).api, "POST /storage-places": failing });
    await screen.press("Choose where Shade 1 lives");
    await screen.type("Name of the new place", "Bin 1");
    await screen.press("Add and use it");
    // Android back, or the sheet pulled down.
    await act(async () => void document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await save.arrive();
    assert.ok(screen.button("Add and use it") !== undefined, "the sheet is still there");
    assert.ok(document.querySelector("[role=alert]") !== null, "and says what went wrong");
  });

  it("offers no other move while an Undo is on its way", async () => {
    const server = shelfOf(BIN);
    const undo = later({ moved: 1, already: 0, skipped: 0, undo: [] });
    const assign = server.api["PUT /storage-places/assign"] as (url: URL, sent: unknown) => unknown;
    const screen = await open({
      ...server.api,
      "PUT /storage-places/assign": (url: URL, sent: unknown) => ("moves" in (sent as object) ? undo.answer() : assign(url, sent)),
    });
    await screen.press("Change where Shade 1 lives");
    await screen.press("Box, 0 polishes");
    await screen.press("Undo the move");
    assert.equal(screen.button("Change where Shade 1 lives")?.getAttribute("aria-disabled"), "true");
    await undo.arrive();
    assert.notEqual(screen.button("Change where Shade 1 lives")?.getAttribute("aria-disabled"), "true");
  });

  it("offers nothing for a polish the user does not have", async () => {
    for (const status of ["archived", "wishlist"] as const) {
      const screen = await open(shelfOf(BIN, { status }).api);
      assert.doesNotMatch(screen.text(), /Lives in|Bin 3/, status);
    }
  });
});

describe("the collection", () => {
  const rows = [polish("1", "#C0392B", { storagePlace: BIN }), polish("2", "#111111")];
  const api: Api = {
    ...BASE,
    "GET /polishes?": page([]),
    "GET /polishes?status=owned": (url: URL) => page(url.searchParams.get("place") === "31" ? rows.slice(0, 1) : rows),
    "GET /storage-places": { places: [{ ...BIN, count: 1 }], withoutPlace: 1 },
  };

  it("shows the place on a row, reads it out, and filters by it", async () => {
    const screen = await render(inApp(CollectionScreen), { api });
    assert.ok(document.querySelector("[aria-label='Brand Shade 1, lives in Bin 3']"));
    assert.ok(document.querySelector("[aria-label='Brand Shade 2']"));
    await screen.press("Filters");
    await screen.press("Lives in Bin 3");
    assert.ok(screen.requests.some((request) => request.includes("status=owned") && request.includes("place=31")), screen.requests.join("\n"));
    assert.equal(document.querySelector("[aria-label='Brand Shade 2']"), null);
    await screen.press("Clear filters");
    assert.ok(document.querySelector("[aria-label='Brand Shade 2']"));
  });

  it("a link to a place that is gone shows the collection", async () => {
    const screen = await render(inApp(CollectionScreen), { api, params: { place: "99" } });
    await settle();
    assert.ok(document.querySelector("[aria-label='Brand Shade 2']"));
    assert.doesNotMatch(screen.text(), /Filters \(1\)/);
  });

  it("goes by a link's place until an answer says that it is gone, not by a copy from before", async () => {
    const saved = { "storage-places": { places: [{ ...BIN, count: 1 }], withoutPlace: 0 } };
    const screen = await render(inApp(CollectionScreen), { api: { ...api, "GET /storage-places": offline }, saved, params: { place: "32" } });
    await settle();
    const lists = screen.requests.filter((request) => request.startsWith("GET /polishes?") && request.includes("sortBy"));
    assert.match(lists.at(-1) ?? "", /place=32/, screen.requests.join("\n"));
  });

  it("keeps the places for offline, and sign-out takes them off the phone", async () => {
    const saved = { "storage-places": { places: [{ ...BIN, count: 1 }], withoutPlace: 0 } };
    const screen = await render(inApp(CollectionScreen), { api: { ...api, "GET /storage-places": offline }, saved });
    await screen.press("Filters");
    assert.ok(screen.button("Lives in Bin 3"));
    const copies = async () => (await kept()).filter((key) => key.endsWith(":storage-places"));
    assert.equal((await copies()).length, 1);
    await signOut();
    assert.deepEqual(await copies(), []);
  });
});

it("deleting the account names the places, only with the feature on (#1152)", async () => {
  for (const on of [true, false]) {
    const screen = await render(inApp(DeleteAccountScreen), { api: { ...BASE, ...(on ? {} : { "GET /config/flags": off }) } });
    assert.match(screen.text(), /Your collection and wishlist/);
    assert.equal(/The places you keep them in/.test(screen.text()), on);
    await unmount();
  }
});

it("with the feature off nothing of it shows or is asked for", async () => {
  const screen = await open({ ...shelfOf(BIN).api, "GET /config/flags": off });
  assert.doesNotMatch(screen.text(), /Lives in|Bin 3/);
  assert.ok(!screen.requests.some((request) => request.includes("/storage-places")));
  await unmount();
  const list = await render(inApp(CollectionScreen), {
    api: {
      ...BASE,
      "GET /config/flags": off,
      "GET /polishes?": page([]),
      "GET /polishes?status=owned": page([polish("1", "#C0392B", { storagePlace: BIN })]),
    },
    params: { place: "31" },
  });
  assert.ok(document.querySelector("[aria-label='Brand Shade 1']"));
  assert.ok(!list.requests.some((request) => request.includes("place")), list.requests.join("\n"));
});
