import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Manicure, Polish } from "swatchwatch-shared";
import { ApiError } from "./api";
import {
  ManiChangedError,
  ManiGoneError,
  ManiUnreadError,
  deleteShownMani,
  findNotLoggable,
  isSameMani,
  notLoggableText,
  readForUpdate,
  restoreRequest,
} from "./fresh-mani";

const worn = (shadeId: string, position: number, role: "base" | "color" = "color") =>
  ({ shadeId, inventoryItemId: null, role, position, brand: "OPI", name: `Shade ${shadeId}` }) as Manicure["polishes"][number];
const mani = (over: Partial<Manicure> = {}): Manicure => ({
  id: "5",
  wornOn: "2026-12-20",
  notes: "Two coats",
  photoImageId: null,
  photoUrl: null,
  polishes: [worn("1", 0), worn("2", 1, "base")],
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  ...over,
});
const gone = () => Promise.reject(new ApiError(404, "Manicure not found"));

/** An API that holds one mani and writes down what is deleted. */
function server(current: Manicure | null) {
  const deleted: string[] = [];
  return {
    deleted,
    api: {
      getManicure: () => (current ? Promise.resolve(current) : gone()),
      deleteManicure: async (id: string | number) => {
        deleted.push(String(id));
        return { message: "", id: String(id), wearStats: [] };
      },
    },
  };
}

describe("isSameMani", () => {
  it("compares the date, the notes and the polishes in their order, and the photo when asked", () => {
    assert.ok(isSameMani(mani(), mani({ updatedAt: "2026-12-27T00:00:00.000Z", polishes: [worn("2", 1, "base"), worn("1", 0)] })));
    for (const over of [{ notes: null }, { wornOn: "2026-12-21" }, { polishes: [worn("1", 0)] }]) {
      assert.equal(isSameMani(mani(), mani(over)), false, JSON.stringify(over));
    }
    assert.ok(isSameMani(mani(), mani({ photoImageId: "9" })));
    assert.equal(isSameMani(mani(), mani({ photoImageId: "9" }), { photo: true }), false);
  });
});

describe("deleteShownMani", () => {
  it("deletes what was shown", async () => {
    const { api, deleted } = server(mani());
    assert.deepEqual(await deleteShownMani(mani(), api), { byUs: true, wearStats: [] });
    assert.deepEqual(deleted, ["5"]);
  });

  it("never deletes a mani that holds something else by now", async () => {
    const current = mani({ notes: "Written on the phone" });
    const { api, deleted } = server(current);
    await assert.rejects(deleteShownMani(mani(), api), (err: unknown) => err instanceof ManiChangedError && err.current === current);
    assert.deepEqual(deleted, []);
  });

  it("says so when somebody else had deleted it, before the look or after it", async () => {
    const elsewhere = { byUs: false, wearStats: null };
    assert.deepEqual(await deleteShownMani(mani(), server(null).api), elsewhere);
    assert.deepEqual(await deleteShownMani(mani(), { ...server(mani()).api, deleteManicure: gone }), elsewhere);
  });

  it("nothing was sent when the mani could not be read", async () => {
    const { api, deleted } = server(mani());
    const down = () => Promise.reject(new ApiError(503, "no"));
    await assert.rejects(deleteShownMani(mani(), { ...api, getManicure: down }), ManiUnreadError);
    assert.deepEqual(deleted, []);
  });

  it("looks again when the answer to the delete was lost", async () => {
    let there = true;
    const lost = () => {
      there = false;
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    const read = () => (there ? Promise.resolve(mani()) : gone());
    assert.deepEqual(await deleteShownMani(mani(), { getManicure: read, deleteManicure: lost }), { byUs: true, wearStats: null });
  });

  it("a try after one that nothing could settle knows whose delete it was", async () => {
    const shown = mani({ id: "77" });
    let reads = 0;
    const offlineAfterwards = {
      getManicure: () => ((reads += 1) === 1 ? Promise.resolve(shown) : Promise.reject(new TypeError("Failed to fetch"))),
      deleteManicure: () => Promise.reject(new TypeError("Failed to fetch")),
    };
    await assert.rejects(deleteShownMani(shown, offlineAfterwards), TypeError);
    await assert.rejects(deleteShownMani(shown, offlineAfterwards), TypeError, "still not known, so not \"nothing was sent\"");
    assert.deepEqual(await deleteShownMani(shown, server(null).api), { byUs: true, wearStats: null });
  });
});

describe("readForUpdate", () => {
  const mine = { wornOn: "2026-12-20", notes: "B", polishes: [{ shadeId: "1", role: "color" as const }] };
  it("lets an edit through on the mani that was opened, or that an earlier try of this form wrote", async () => {
    await readForUpdate(mani(), [], server(mani()).api);
    await readForUpdate(mani(), [mine], server(mani({ notes: "B", polishes: [worn("1", 0)] })).api);
  });

  it("stops at a change made elsewhere", async () => {
    await assert.rejects(readForUpdate(mani(), [mine], server(mani({ notes: "C" })).api), ManiChangedError);
  });

  it("tells a deleted mani from one that could not be read", async () => {
    await assert.rejects(readForUpdate(mani(), [], server(null).api), ManiGoneError);
    const down = { getManicure: () => Promise.reject(new ApiError(503, "no")) };
    await assert.rejects(readForUpdate(mani(), [], down), ApiError);
  });
});

describe("restoreRequest", () => {
  it("is the mani as it was, or null when it could not come back whole", () => {
    assert.deepEqual(restoreRequest(mani({ polishes: [worn("2", 1, "base"), worn("1", 0)] }), () => true), {
      wornOn: "2026-12-20",
      notes: "Two coats",
      polishes: [
        { shadeId: "1", role: "color" },
        { shadeId: "2", role: "base" },
      ],
    });
    const look = { key: "french-modern:1,2", name: "Court date" };
    assert.deepEqual(restoreRequest(mani({ look }), () => true)?.look, look, "it is still that look");
    assert.equal(restoreRequest(mani({ photoImageId: "9" }), () => true), null, "the photo is deleted for good");
    assert.equal(restoreRequest(mani(), (id) => id !== "2"), null, "an archived polish cannot be logged again");
  });
});

describe("a polish that cannot be logged any more", () => {
  const polish = (id: string, over: Partial<Polish>) => ({ id, brand: "OPI", name: `Shade ${id}`, status: "owned", ...over }) as Polish;
  it("is found and named", async () => {
    const rows = new Map([["1", polish("1", {})], ["2", polish("2", { status: "archived" })]]);
    const found = await findNotLoggable(["1", "2"], async (id) => rows.get(String(id))!);
    assert.equal(notLoggableText(found!), "OPI Shade 2 is archived, so it can't be logged as worn.");
    assert.equal(await findNotLoggable(["1"], async (id) => rows.get(String(id))!), null);
    assert.equal(await findNotLoggable(["1"], gone), null, "not known: the API's own words are used");
  });

  it("says what it is now", () => {
    assert.match(notLoggableText(polish("1", { status: null })), /is no longer in your collection or on your wishlist, so/);
    assert.match(notLoggableText(polish("1", { productCategory: "accessory" })), /is marked as an accessory/);
  });
});
