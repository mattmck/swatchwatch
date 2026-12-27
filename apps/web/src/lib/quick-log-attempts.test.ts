import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ManicureCreateRequest, ManicureMutationResponse, ManicurePolish } from "swatchwatch-shared";
import { createQuickLogAttempts, isBareQuickLog, isStillQuickLog, quickLog } from "./quick-log-attempts";

const request = (ids: string[], wornOn = "2026-12-27") => ({ wornOn, polishes: ids.map((shadeId) => ({ shadeId, role: "color" as const })) });

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    keys: () => [...values.keys()],
  };
}

describe("quick log attempts", () => {
  it("two buttons for one polish, and a page loaded again, mean the same mani", () => {
    const storage = memoryStorage();
    const page = createQuickLogAttempts(() => storage);
    const first = page.find(request(["1"]));
    assert.equal(page.find(request(["1"])).requestId, first.requestId);
    page.confirm(first.requestId, { id: "5", wornOn: "2026-12-27", polishes: [{ shadeId: "1" }] as ManicurePolish[] });
    const reloaded = createQuickLogAttempts(() => storage).find(request(["1"]));
    assert.deepEqual([reloaded.requestId, reloaded.confirmed], [first.requestId, true]);
  });

  it("a mani that was deleted and put back is still the one the buttons mean (#1017)", () => {
    const page = createQuickLogAttempts(() => null);
    const first = page.find(request(["1"]));
    page.confirm(first.requestId, { id: "5", wornOn: "2026-12-27", polishes: [{ shadeId: "1" }] as ManicurePolish[] });
    page.replace("4", "another-mani", "6");
    assert.equal(page.find(request(["1"])).requestId, first.requestId);
    page.replace("5", "restored", "7");
    assert.deepEqual([page.find(request(["1"])).requestId, page.find(request(["1"])).confirmed], ["restored", true]);
  });

  it("clear forgets them on the page and in the browser", () => {
    const storage = memoryStorage();
    const page = createQuickLogAttempts(() => storage);
    const first = page.find(request(["1"]));
    assert.equal(storage.keys().length, 1);
    page.clear();
    assert.deepEqual(storage.keys(), []);
    assert.notEqual(page.find(request(["1"])).requestId, first.requestId);
  });

  it("a mani that has the polish with others counts; one with more polishes than were logged does not", () => {
    const page = createQuickLogAttempts(() => null);
    const pair = page.find(request(["1", "2"]));
    assert.equal(page.find(request(["1"])).requestId, pair.requestId);
    assert.notEqual(page.find(request(["1", "3"])).requestId, pair.requestId);
  });

  it("another polish and another day are new ones", () => {
    const page = createQuickLogAttempts(() => null);
    const first = page.find(request(["1"]));
    assert.notEqual(page.find(request(["2"])).requestId, first.requestId);
    assert.notEqual(page.find(request(["1"], "2026-12-28")).requestId, first.requestId);
  });

  it("works with storage that is blocked or holds something else", () => {
    const blocked = { getItem: () => "{not json", setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } };
    const page = createQuickLogAttempts(() => blocked);
    assert.equal(page.find(request(["1"])).requestId, page.find(request(["1"])).requestId);
  });

  it("isBareQuickLog is false once anything was added in the log (#1017)", () => {
    const bare = { wornOn: "2026-12-27", notes: null, photoImageId: null, polishes: [{ shadeId: "1" }] as ManicurePolish[] };
    assert.equal(isBareQuickLog(bare, request(["1"])), true);
    const more = [{ shadeId: "1" }, { shadeId: "2" }] as ManicurePolish[];
    for (const added of [{ notes: "Chipped" }, { photoImageId: "9" }, { polishes: more }]) {
      assert.equal(isBareQuickLog({ ...bare, ...added }, request(["1"])), false, JSON.stringify(added));
    }
  });

  it("isStillQuickLog notices a mani that was edited since", () => {
    const polishes = [{ shadeId: "1" }, { shadeId: "2" }] as ManicurePolish[];
    assert.equal(isStillQuickLog({ wornOn: "2026-12-27", polishes }, request(["1"])), true);
    assert.equal(isStillQuickLog({ wornOn: "2026-12-26", polishes }, request(["1"])), false);
    assert.equal(isStillQuickLog({ wornOn: "2026-12-27", polishes }, request(["3"])), false);
  });
});

/** The API's rule for `clientRequestId`, with manis that can be edited and deleted behind the page's back. */
function fakeServer() {
  const manis: (ManicureMutationResponse & { requestId?: string })[] = [];
  let nextId = 1;
  const answer = (mani: ManicureMutationResponse) => structuredClone(mani);
  return {
    manis,
    create: async ({ clientRequestId, wornOn, polishes }: ManicureCreateRequest) => {
      const known = manis.find((mani) => mani.requestId === clientRequestId);
      if (known) return { ...answer(known), alreadyLogged: true };
      const rows = polishes.map(({ shadeId }) => ({ shadeId: String(shadeId) }) as ManicurePolish);
      const mani = { id: String(nextId++), wornOn, polishes: rows, requestId: clientRequestId } as (typeof manis)[number];
      manis.push(mani);
      return answer(mani);
    },
    remove: (id: string) => void manis.splice(manis.findIndex((mani) => mani.id === id), 1),
    setPolishes: (id: string, ids: string[]) => {
      manis.find((mani) => mani.id === id)!.polishes = ids.map((shadeId) => ({ shadeId }) as ManicurePolish);
    },
    holding: () => manis.map((mani) => mani.polishes.map((polish) => polish.shadeId).join("+")),
  };
}

describe("quickLog", () => {
  const setup = () => {
    const server = fakeServer();
    const attempts = createQuickLogAttempts(() => null);
    const tap = (ids: string[]) => quickLog(request(ids), server.create, attempts);
    return { server, tap };
  };

  it("a second tap finds the first mani", async () => {
    const { server, tap } = setup();
    assert.equal((await tap(["1"])).isRepeat, false);
    assert.equal((await tap(["1"])).isRepeat, true);
    assert.deepEqual(server.holding(), ["1"]);
  });

  it("a retry after a lost answer is not called a repeat", async () => {
    const { server } = setup();
    const attempts = createQuickLogAttempts(() => null);
    const lost = async (body: ManicureCreateRequest) => {
      await server.create(body);
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(quickLog(request(["1"]), lost, attempts));
    assert.equal((await quickLog(request(["1"]), server.create, attempts)).isRepeat, false);
    assert.deepEqual(server.holding(), ["1"]);
  });

  it("after an undo the next tap logs one mani, also when the undo is repeated late", async () => {
    const { server, tap } = setup();
    const first = await tap(["1"]);
    server.remove(first.logged.id); // undone, but the answer is lost
    const second = await tap(["1"]);
    assert.equal(second.isRepeat, false);
    // The undo is tried again and finds nothing; the next tap still means the second mani.
    assert.equal((await tap(["1"])).logged.id, second.logged.id);
    assert.deepEqual(server.holding(), ["1"]);
  });

  it("taking one polish out of a mani keeps the other one's", async () => {
    const { server, tap } = setup();
    const both = await tap(["1", "2"]);
    server.setPolishes(both.logged.id, ["2"]);
    assert.equal((await tap(["1"])).isRepeat, false);
    assert.equal((await tap(["2"])).logged.id, both.logged.id);
    assert.deepEqual(server.holding(), ["2", "1"]);
  });

  it("never reports a mani that does not hold the polish, however many were edited", async () => {
    const { server, tap } = setup();
    for (const other of ["2", "3"]) server.setPolishes((await tap(["1", other])).logged.id, [other]);
    const { logged } = await tap(["1"]);
    assert.deepEqual(logged.polishes.map((polish) => polish.shadeId), ["1"]);
    assert.deepEqual(server.holding(), ["2", "3", "1"]);
  });

  it("a mani moved to another day is left there", async () => {
    const { server, tap } = setup();
    const first = await tap(["1"]);
    server.manis[0].wornOn = "2026-12-26";
    assert.notEqual((await tap(["1"])).logged.id, first.logged.id);
    assert.equal(server.manis.length, 2);
  });
});
