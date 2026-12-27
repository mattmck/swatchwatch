import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ManicureCreateRequest, ManicureMutationResponse, ManicurePolish, ManicureUpdateRequest } from "swatchwatch-shared";
import { createFormLog, createQuickLogAttempts, quickLog } from "./log-mani";

const request = (ids: string[], wornOn = "2026-12-27", notes: string | null = null): ManicureCreateRequest => ({
  wornOn,
  notes,
  polishes: ids.map((shadeId) => ({ shadeId, role: "color" })),
});
const rows = (polishes: ManicureCreateRequest["polishes"]) =>
  polishes.map(({ shadeId, role }) => ({ shadeId: String(shadeId), role })) as ManicurePolish[];

/** The API's rule for `clientRequestId`, with manis that can be edited and deleted behind the app's back. */
function fakeServer() {
  const manis: (ManicureMutationResponse & { requestId?: string })[] = [];
  let nextId = 1;
  let loseAnswers = 0;
  const reply = <T,>(value: T): T => {
    if (loseAnswers > 0) {
      loseAnswers -= 1;
      throw new Error("no answer");
    }
    return structuredClone(value);
  };
  return {
    manis,
    loseNextAnswer: () => (loseAnswers += 1),
    create: async ({ clientRequestId, ...body }: ManicureCreateRequest) => {
      const known = manis.find((mani) => mani.requestId === clientRequestId);
      if (known) return reply({ ...known, alreadyLogged: true });
      const mani = { id: String(nextId++), wornOn: body.wornOn, notes: body.notes ?? null, polishes: rows(body.polishes), requestId: clientRequestId };
      manis.push(mani as (typeof manis)[number]);
      return reply(mani as (typeof manis)[number]);
    },
    update: async (id: string, body: ManicureUpdateRequest) => {
      const mani = manis.find((m) => m.id === id)!;
      Object.assign(mani, { wornOn: body.wornOn, notes: body.notes ?? null, polishes: rows(body.polishes ?? []) });
      return reply(mani);
    },
    holding: () => manis.map((mani) => mani.polishes.map((p) => p.shadeId).join("+")),
  };
}

let ids = 0;
const newId = () => `id-${++ids}`;

describe("quickLog", () => {
  const setup = () => {
    const server = fakeServer();
    const attempts = createQuickLogAttempts(newId);
    return { server, attempts, tap: (shades: string[], day?: string) => quickLog(request(shades, day), server.create, attempts) };
  };

  it("a second tap, on any button for the polish, finds the first mani and is a repeat", async () => {
    const { server, tap } = setup();
    const first = await tap(["1", "2"]);
    assert.equal(first.isRepeat, false);
    const again = await tap(["1"]);
    assert.deepEqual([again.isRepeat, again.logged.id], [true, first.logged.id]);
    assert.deepEqual(server.holding(), ["1+2"]);
  });

  it("a retry after a lost answer logs nothing twice, and is not called a repeat", async () => {
    const { server, tap } = setup();
    server.loseNextAnswer();
    await assert.rejects(tap(["1"]), /no answer/);
    assert.equal((await tap(["1"])).isRepeat, false);
    assert.deepEqual(server.holding(), ["1"]);
  });

  it("another polish, a pairing with one more, and another day are new manis", async () => {
    const { server, tap } = setup();
    await tap(["1"]);
    await tap(["2"]);
    await tap(["1", "3"]);
    await tap(["1"], "2026-12-28");
    assert.equal(server.manis.length, 4);
  });

  it("after an undo the next tap logs one again", async () => {
    const { server, tap } = setup();
    await tap(["1"]);
    server.manis.pop();
    assert.equal((await tap(["1"])).isRepeat, false);
    assert.deepEqual(server.holding(), ["1"]);
  });

  it("never reports a mani that was edited so that it no longer holds the polish", async () => {
    const { server, tap } = setup();
    await tap(["1"]);
    server.manis[0].polishes = rows([{ shadeId: "9" }]);
    const { logged } = await tap(["1"]);
    assert.deepEqual(logged.polishes.map((p) => p.shadeId), ["1"]);
    assert.deepEqual(server.holding(), ["9", "1"]);
  });

  it("forgets everything on sign-out", async () => {
    const { attempts } = setup();
    const before = attempts.find(request(["1"])).requestId;
    attempts.clear();
    assert.notEqual(attempts.find(request(["1"])).requestId, before);
  });
});

describe("createFormLog", () => {
  it("retries of one form are one mani", async () => {
    const server = fakeServer();
    const log = createFormLog(newId(), server);
    server.loseNextAnswer();
    await assert.rejects(log(request(["1"])));
    const logged = await log(request(["1"]));
    assert.equal(logged.alreadyLogged, true);
    assert.equal(server.manis.length, 1);
  });

  it("a retry with changed content changes the mani the lost try logged", async () => {
    const server = fakeServer();
    const log = createFormLog(newId(), server);
    server.loseNextAnswer();
    await assert.rejects(log(request(["1"])));
    await log(request(["1", "2"], "2026-12-27", "chipped"));
    assert.deepEqual(server.holding(), ["1+2"]);
    assert.equal(server.manis[0].notes, "chipped");
  });

  it("an unchanged retry does not overwrite an edit made elsewhere", async () => {
    const server = fakeServer();
    const log = createFormLog(newId(), server);
    server.loseNextAnswer();
    await assert.rejects(log(request(["1"])));
    server.manis[0].notes = "from the web";
    await log(request(["1"]));
    assert.equal(server.manis[0].notes, "from the web");
  });

  it("each opened form is a mani of its own", async () => {
    const server = fakeServer();
    await createFormLog(newId(), server)(request(["1"]));
    await createFormLog(newId(), server)(request(["1"]));
    assert.equal(server.manis.length, 2);
  });
});
