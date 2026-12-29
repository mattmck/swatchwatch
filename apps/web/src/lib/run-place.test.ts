import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./api";
import { createRunPlace, RUN_PLACE_KEY } from "./run-place";

const BIN = { id: "31", name: "Bin 3" };
const gone = () => new ApiError(404, "That place is not there any more.", { code: "place_not_found" });

function setup({ on = true, stored }: { on?: boolean; stored?: string } = {}) {
  const values = new Map(stored === undefined ? [] : [[RUN_PLACE_KEY, stored]]);
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
  const feature = { on };
  return { values, feature, runPlace: createRunPlace(() => storage, () => feature.on) };
}

describe("Putting these in: Bin 3", () => {
  it("is kept through a reload of the tab, and is nothing after rubbish in the storage", () => {
    const { values, runPlace } = setup();
    runPlace.set(BIN);
    assert.deepEqual(setup({ stored: values.get(RUN_PLACE_KEY) }).runPlace.get(), BIN);
    runPlace.clear();
    assert.equal(setup({ stored: values.get(RUN_PLACE_KEY) }).runPlace.get(), null);
    for (const stored of ["{", "[]", '{"id":3}', "null"]) assert.equal(setup({ stored }).runPlace.get(), null);
  });

  it("puts nothing anywhere while the feature is off", async () => {
    const { feature, runPlace } = setup();
    runPlace.set(BIN);
    feature.on = false;
    assert.equal(runPlace.get(), null);
    assert.deepEqual(await runPlace.save(async (body) => body), {});
    assert.deepEqual(await runPlace.save(async (body) => body, { to: BIN }), {});
  });

  it("sends the place with a save, or the one the bottle was scanned at", async () => {
    const { runPlace } = setup();
    assert.deepEqual(await runPlace.save(async (body) => body), {}, "no field at all without a place");
    runPlace.set(BIN);
    assert.deepEqual(await runPlace.save(async (body) => body), { storagePlaceId: "31" });
    assert.deepEqual(await runPlace.save(async (body) => body, { to: { id: "7", name: "Box" } }), { storagePlaceId: "7" });
    assert.deepEqual(await runPlace.save(async (body) => body, { to: null }), {}, "scanned when nothing was set");
  });

  it("saves the bottle without a place when the place is gone, says so, and forgets it", async () => {
    const { runPlace } = setup();
    runPlace.set(BIN);
    const sent: unknown[] = [];
    const told: unknown[] = [];
    const saved = await runPlace.save(
      async (body) => {
        sent.push(body);
        if (body.storagePlaceId) throw gone();
        return "saved";
      },
      { onGone: (...gone) => void told.push(gone) }
    );
    assert.deepEqual([saved, sent, told, runPlace.get()], ["saved", [{ storagePlaceId: "31" }, {}], [["Bin 3", true]], null]);
  });

  it("keeps the run's place when it is an older bottle's that is gone", async () => {
    const { runPlace } = setup();
    runPlace.set(BIN);
    const told: unknown[] = [];
    await runPlace.save(async (body) => (body.storagePlaceId ? Promise.reject(gone()) : 1), {
      to: { id: "7", name: "Box" },
      onGone: (...gone) => void told.push(gone),
    });
    assert.deepEqual([runPlace.get(), told], [BIN, [["Box", false]]]);
  });

  it("does not send a failed save again", async () => {
    const { runPlace } = setup();
    runPlace.set(BIN);
    let calls = 0;
    await assert.rejects(runPlace.save(async () => ((calls += 1), Promise.reject(new ApiError(500, "no"))))); 
    assert.equal(calls, 1);
  });
});
