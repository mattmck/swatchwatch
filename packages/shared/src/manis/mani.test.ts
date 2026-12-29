import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Manicure } from "../types/manicure";
import type { Polish } from "../types/polish";
import { findNotLoggable, isSameMani, maniMatchesRequest, restoreRequest, whatIsLostForGood, withWearStat } from "./mani";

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

describe("restoreRequest", () => {
  it("is the mani as it was, its look too", () => {
    assert.deepEqual(restoreRequest(mani({ polishes: [worn("2", 1, "base"), worn("1", 0)] })), {
      wornOn: "2026-12-20",
      notes: "Two coats",
      polishes: [
        { shadeId: "1", role: "color" },
        { shadeId: "2", role: "base" },
      ],
    });
    const look = { key: "french-modern:1,2", name: "Court date" };
    assert.deepEqual(restoreRequest(mani({ look }))?.look, look, "it is still that look");
  });
});

describe("maniMatchesRequest", () => {
  it("maniMatchesRequest tells whether an update is still needed", () => {
    const saved = mani({ wornOn: "2026-10-17", polishes: [worn("2", 1, "base"), worn("1", 0)], notes: "glossy" });
    const request = { wornOn: "2026-10-17", notes: "glossy" as string | null, polishes: [{ shadeId: 1, role: "color" as const }, { shadeId: "2", role: "base" as const }] };
    assert.equal(maniMatchesRequest(saved, request), true);
    assert.equal(maniMatchesRequest(saved, { ...request, notes: null }), false);
    assert.equal(maniMatchesRequest(saved, { ...request, wornOn: "2026-10-16" }), false);
    assert.equal(maniMatchesRequest(saved, { ...request, polishes: [...request.polishes].reverse() }), false);
    assert.equal(maniMatchesRequest(saved, { ...request, polishes: request.polishes.map((polish) => ({ ...polish, role: "accent" as const })) }), false, "another role");
    assert.equal(maniMatchesRequest({ ...saved, notes: null }, { ...request, notes: null }), true);
  });
});

describe("what could not be put back", () => {
  const polish = (id: string, over: Partial<Polish> = {}) => ({ id, brand: "OPI", name: `Shade ${id}`, status: "owned", ...over }) as Polish;
  const rows = new Map([["1", polish("1")], ["2", polish("2", { status: "archived" })], ["3", polish("3", { productCategory: "accessory" })]]);
  const read = async (id: string) => rows.get(id)!;
  const down = () => Promise.reject(new TypeError("Failed to fetch"));

  it("finds the first polish that cannot be logged now, each read once", async () => {
    const asked: string[] = [];
    const counting = (id: string) => (asked.push(id), read(id));
    assert.equal((await findNotLoggable(["1", "2", "1"], counting))?.id, "2");
    assert.deepEqual(asked, ["1", "2"]);
    assert.equal((await findNotLoggable(["3"], read))?.id, "3");
    assert.equal(await findNotLoggable(["1"], read), null);
  });

  it("a failed read is not \"all can be logged\"", async () => {
    await assert.rejects(findNotLoggable(["1"], down), TypeError);
  });

  it("says why a mani is lost for good, and when nobody can tell", async () => {
    const one = mani({ polishes: [worn("1", 0)] });
    assert.equal(await whatIsLostForGood(one, read), null);
    assert.deepEqual(await whatIsLostForGood(mani({ photoImageId: "9" }), down), { kind: "photo" }, "nothing to read for that");
    assert.deepEqual(await whatIsLostForGood(mani(), read), { kind: "polish", polish: rows.get("2") });
    assert.deepEqual(await whatIsLostForGood(one, down), { kind: "unknown" });
  });
});

describe("wear stats on a polish", () => {
  const coat = { id: "9", status: "owned", productCategory: "top_coat", triedAt: null, wearCount: 0 } as Polish;
  const color = { ...coat, id: "1", productCategory: "color", isUntried: true } as Polish;
  const stat = (shadeId: string, triedAt: string | null) => ({ shadeId, inventoryItemId: "1", wearCount: 1, lastWornAt: "2026-10-18", triedAt });

  it("a log makes a color polish tried; a coat was never untried", () => {
    assert.equal(withWearStat(color, [stat("1", "2026-10-18")]).isUntried, false);
    assert.equal(withWearStat(color, [stat("1", null)]).isUntried, true);
    assert.equal(withWearStat(coat, [stat("9", null)]).isUntried, false);
    assert.equal(withWearStat(color, [stat("2", "2026-10-18")]), color);
  });
});
