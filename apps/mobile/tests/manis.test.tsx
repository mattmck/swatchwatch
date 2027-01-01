/** Deleting a mani and its Undo (#1043): the web's rules, on a server that keeps what is written. */
import { answerQuestions, behindAnotherScreen, offline, refusal, render, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, mani as shadeMani, OWNED, page } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { formatWornOn, type Manicure, type ManicureCreateRequest, type Polish } from "swatchwatch-shared";
import CollectionScreen from "@/app/(app)/(tabs)/index";
import ManisRoute from "@/app/(app)/(tabs)/manis";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";
import { clearQuickLogs, deleteMani, restoreMani } from "@/lib/quick-log";
import { localIsoDate } from "@/lib/status";

afterEach(async () => {
  await unmount();
  clearQuickLogs();
  mock.restoreAll();
});

const [one, two] = [
  { ...shadeMani("1", "2026-10-02", "Red").polishes[0], shadeId: "1" },
  { ...shadeMani("1", "2026-10-02", "Gold").polishes[0], shadeId: "2", role: "accent" as const, position: 1 },
];
const LOOK = { key: "french-modern:1,2", name: "Office Friday" };
const MANI = { ...shadeMani("1", "2026-10-02", "Red"), notes: "two coats", look: LOOK, polishes: [two, one] } as Manicure;

/** `fail`: what the next requests of a kind come to instead; "lost" is carried out, but nobody hears of it. */
function server(first: Manicure[], polishes: Polish[] = OWNED) {
  let manis: (Manicure & { requestId?: string })[] = first.map((m) => ({ ...m }));
  const fail: Record<"read" | "delete" | "create", ("lost" | "offline" | "refused" | "slow")[]> = { read: [], delete: [], create: [] };
  const failed = (kind: keyof typeof fail) => {
    const how = fail[kind].shift();
    if (how === "offline") offline();
    if (how === "refused") return refusal(400, { error: "Only polishes you own can be logged as worn." })();
    return how;
  };
  let nextId = 100;
  const gone = refusal(404, { error: "Manicure not found" });
  const api: Api = {
    ...BASE,
    "GET /manicures": () => ({ manicures: manis, total: manis.length }),
    "GET /manicures/": (url: URL) => {
      const how = failed("read");
      if (how) return how;
      return manis.find((m) => url.pathname.endsWith(`/${m.id}`)) ?? gone();
    },
    "DELETE /manicures/": (url: URL) => {
      const how = failed("delete");
      if (how instanceof Response) return how;
      const id = url.pathname.split("/").at(-1);
      if (!manis.some((m) => m.id === id)) return gone();
      manis = manis.filter((m) => m.id !== id);
      if (how === "lost") offline();
      return { id, message: "", wearStats: [] };
    },
    "POST /manicures": (_url: URL, body: unknown) => {
      const how = failed("create");
      if (how instanceof Response) return how;
      const { clientRequestId, ...request } = body as ManicureCreateRequest;
      let found = manis.find((m) => m.requestId === clientRequestId);
      const alreadyLogged = Boolean(found);
      if (!found) {
        const rows = request.polishes.map((p, position) => ({ ...one, ...p, shadeId: String(p.shadeId), position }));
        found = { ...shadeMani(String(nextId++), request.wornOn!, "Red"), notes: request.notes ?? null, look: request.look, polishes: rows, requestId: clientRequestId } as Manicure & { requestId?: string };
        manis = [found, ...manis];
      }
      if (how === "lost") offline();
      return { ...found, wearStats: [], alreadyLogged };
    },
    "GET /polishes/": (url: URL) => polishes.find((p) => url.pathname.endsWith(`/${p.id}`)) ?? refusal(404, {})(),
    "GET /polishes?category=color": page([]),
    "GET /polishes/1/dupes": { dupeCount: 0, dupes: [] },
  };
  return { api, fail, now: () => manis, become: (next: Manicure[]) => void (manis = next) };
}

/** "Fri, Oct 2" in 2026, "Fri, Oct 2, 2026" after it: the label carries the year once it is not this one. */
const DAY = formatWornOn("2026-10-02");
const DELETE = `Delete the mani from ${DAY}`;
const UNDO = `Undo deleting the mani from ${DAY}`;
const deletes = (screen: Rendered) => screen.requests.filter((r) => r.startsWith("DELETE ")).length;
const offers = (screen: Rendered, name: string) => screen.button(name) !== undefined;
const open = (api: Api) => render(inApp(ManisRoute), { api });

describe("deleting a mani", () => {
  it("that can come back: no question, and Undo puts it back as it was, its look included", async () => {
    const asked = answerQuestions(true);
    const { api, now } = server([MANI]);
    const screen = await open(api);
    await screen.press(DELETE);
    assert.deepEqual(asked, []);
    assert.deepEqual(now(), []);
    assert.match(screen.text(), /Mani deleted\./);
    assert.match(screen.text(), /Log your first mani/);
    await screen.press(UNDO);
    const [{ clientRequestId, ...sent }] = screen.bodies("POST /manicures");
    assert.match(String(clientRequestId), /^[0-9a-f-]{36}$/);
    assert.deepEqual(sent, { wornOn: "2026-10-02", notes: "two coats", polishes: [{ shadeId: "1", role: "color" }, { shadeId: "2", role: "accent" }], look: LOOK });
    assert.match(screen.text(), /The mani is back in your log\./);
    assert.match(screen.text(), /Look: Office Friday/);
    assert.equal(offers(screen, UNDO), false);
  });

  const archived = OWNED.map((p) => (p.id === "2" ? { ...p, status: "archived" as const } : p));
  const asks: [string, Manicure[], Polish[], RegExp][] = [
    ["with a photo", [{ ...MANI, photoImageId: "9" }], OWNED, /Its photo is deleted with it, so this can't be undone\./],
    ["with a polish that is no longer owned", [MANI], archived, /Brand Shade 2 is archived now, so the mani can't be put back: this can't be undone\./],
  ];
  for (const [what, manis, polishes, question] of asks) {
    it(`${what}: asks first, and "no" deletes nothing`, async () => {
      const asked = answerQuestions(false, true);
      const { api, now } = server(manis, polishes);
      const screen = await open(api);
      await screen.press(DELETE);
      assert.match(asked[0], question);
      assert.equal(deletes(screen), 0);
      await screen.press(DELETE);
      assert.deepEqual(now(), []);
      assert.match(screen.text(), /Mani deleted\./);
      assert.equal(offers(screen, UNDO), false, "nothing puts it back, so nothing is offered");
    });
  }

  it("changed on another device: nothing is sent, and the log shows how it is now", async () => {
    const { api, become } = server([MANI]);
    const screen = await open(api);
    become([{ ...MANI, notes: "chipped on day three" }]);
    await screen.press(DELETE);
    assert.equal(deletes(screen), 0);
    assert.match(screen.text(), /The mani wasn't deleted: it was changed somewhere else\./);
    assert.match(screen.text(), /chipped on day three/);
  });

  it("changed while the question was open: nothing is sent", async () => {
    const { api, become } = server([{ ...MANI, photoImageId: "9" }]);
    answerQuestions(true);
    mock.method(globalThis as unknown as { confirm: () => boolean }, "confirm", () => (become([{ ...MANI, photoImageId: "10" }]), true));
    const screen = await open(api);
    await screen.press(DELETE);
    assert.equal(deletes(screen), 0);
    assert.match(screen.text(), /changed somewhere else/);
  });

  it("deleted on another device already: says so, without an Undo for what somebody else did", async () => {
    const { api, become } = server([MANI]);
    const screen = await open(api);
    become([]);
    await screen.press(DELETE);
    assert.match(screen.text(), /That mani was already deleted\./);
    assert.equal(offers(screen, UNDO), false);
    assert.equal(offers(screen, DELETE), false);
  });

  it("without a connection it is not deleted, and nothing was sent", async () => {
    const { api, fail } = server([MANI]);
    const screen = await open(api);
    fail.read.push("offline");
    await screen.press(DELETE);
    assert.match(screen.text(), /The mani wasn't deleted\. Can't reach SwatchWatch/);
    assert.equal(deletes(screen), 0);
    await screen.press("Try again");
    assert.match(screen.text(), /Mani deleted\./);
  });

  describe("when the answer is lost", () => {
    it("it looks again: gone is deleted, with Undo", async () => {
      const { api, fail, now } = server([MANI]);
      const screen = await open(api);
      fail.delete.push("lost");
      await screen.press(DELETE);
      assert.match(screen.text(), /Mani deleted\./);
      assert.doesNotMatch(screen.text(), /Can't reach/);
      await screen.press(UNDO);
      assert.equal(now().length, 1);
    });

    it("still there is not deleted", async () => {
      const { api, fail } = server([MANI]);
      const screen = await open(api);
      fail.delete.push("offline");
      await screen.press(DELETE);
      assert.match(screen.text(), /The mani wasn't deleted\. Can't reach SwatchWatch/);
      assert.ok(offers(screen, DELETE));
    });

    it("when looking fails too it says that it does not know; Try again finds out and still offers Undo", async () => {
      const { api, fail, now } = server([MANI]);
      const screen = await open(api);
      fail.delete.push("lost");
      const { "GET /manicures/": read } = api as { "GET /manicures/": (url: URL) => unknown };
      let reads = 0;
      api["GET /manicures/"] = (url: URL) => (++reads === 2 ? offline() : read(url));
      await screen.press(DELETE);
      assert.match(screen.text(), /The mani may not be deleted\. Can't reach SwatchWatch/);
      await screen.press("Try again");
      assert.match(screen.text(), /Mani deleted\./);
      await screen.press(UNDO);
      assert.equal(now().length, 1);
    });
  });

  it("an Undo whose answer was lost is tried again as the same mani", async () => {
    const { api, fail, now } = server([MANI]);
    const screen = await open(api);
    await screen.press(DELETE);
    fail.create.push("lost");
    await screen.press(UNDO);
    assert.match(screen.text(), /The mani may not be back yet\. Can't reach SwatchWatch/);
    await screen.press("Try again");
    assert.match(screen.text(), /The mani is back in your log\./);
    assert.equal(now().length, 1);
  });

  it("an Undo that is refused names the polish that is in the way", async () => {
    const polishes = OWNED.map((p) => ({ ...p }));
    const { api, fail } = server([MANI], polishes);
    const screen = await open(api);
    await screen.press(DELETE);
    polishes[0].status = "archived";
    fail.create.push("refused");
    await screen.press(UNDO);
    assert.match(screen.text(), /The mani wasn't put back\. Brand Shade 1 is archived now, so it can't be logged as worn\./);
  });
});

describe("the one-tap button", () => {
  const owned = OWNED.map((p) => ({ ...p, isUntried: false }));
  const openPolish = (api: Api) => render(inApp(PolishDetailScreen), { api, params: { id: "1" } });

  it("does not log a mani again that was deleted and put back", async () => {
    const { api, now } = server([], owned);
    await (await openPolish(api)).press("Log today's mani");
    const log = await open(api);
    await log.press("Delete the mani from Today");
    await log.press("Undo deleting the mani from Today");
    const [restored] = now();
    const again = await openPolish(api);
    await again.press("Log today's mani");
    assert.deepEqual(now().map((m) => m.id), [restored.id]);
    assert.match(again.text(), /Already in today's log/);
  });

  /** What the Manis screen does when its Delete and Undo are tapped, while the other screen stays open under it. */
  const deleteAndPutBack = async (mani: Manicure) => {
    const deleted = await deleteMani(mani, async () => true);
    assert.ok(deleted.kind === "deleted" && deleted.restore);
    await restoreMani(mani.id, { ...deleted.restore, clientRequestId: crypto.randomUUID() });
  };
  const places: [string, (api: Api) => Promise<Rendered>][] = [
    ["the polish screen", (api) => openPolish(api)],
    [
      "Home",
      async (api) => {
        const home = await render(inApp(CollectionScreen), {
          api: { ...api, "GET /polishes?": page([]), "GET /polishes?status=owned": page([owned[0]]) },
          saved: { "getting-started": { started: false, dismissed: true, opened: [] } },
        });
        await home.press("Pick for me");
        return home;
      },
    ],
  ];
  for (const [where, start] of places) {
    it(`${where}: its Undo takes away the mani that was deleted and put back meanwhile`, async () => {
      const { api, now } = server([], owned);
      const screen = await start(api);
      await screen.press("Log today's mani");
      const [first] = now();
      await behindAnotherScreen(() => deleteAndPutBack(first));
      await behindAnotherScreen(() => deleteAndPutBack(now()[0]));
      assert.notEqual(now()[0].id, first.id);
      await screen.press("Undo logging today's mani");
      assert.deepEqual(now(), []);
      assert.match(screen.text(), /Mani log undone\./);
    });

    it(`${where}: the one put back keeps what was added to it since`, async () => {
      const { api, now, become } = server([], owned);
      const screen = await start(api);
      await screen.press("Log today's mani");
      await behindAnotherScreen(() => deleteAndPutBack(now()[0]));
      become(now().map((m) => ({ ...m, photoImageId: "9" })));
      await screen.press("Undo logging today's mani");
      assert.equal(now().length, 1);
      assert.match(screen.text(), /That mani was changed since, so it wasn't undone\./);
    });

    it(`${where}: a mani that is really gone is not called undone`, async () => {
      const { api, now } = server([], owned);
      const screen = await start(api);
      await screen.press("Log today's mani");
      await behindAnotherScreen(() => deleteMani(now()[0], async () => true));
      await screen.press("Undo logging today's mani");
      assert.match(screen.text(), /That mani was already removed\./);
      assert.doesNotMatch(screen.text(), /Mani log undone/);
    });
  }

  it("offers no Undo for an earlier mani that holds more than it logged", async () => {
    const { api, now, become } = server([], owned);
    const first = await openPolish(api);
    await first.press("Log today's mani");
    assert.ok(offers(first, "Undo logging today's mani"));
    become(now().map((m) => ({ ...m, photoImageId: "9" })));
    const again = await openPolish(api);
    await again.press("Log today's mani");
    assert.match(again.text(), /Already in today's log/);
    assert.equal(offers(again, "Undo logging today's mani"), false);
  });

  it("its Undo leaves a mani alone that was changed since", async () => {
    const { api, now, become } = server([], owned);
    const screen = await openPolish(api);
    await screen.press("Log today's mani");
    become(now().map((m) => ({ ...m, notes: "with a photo to come" })));
    await screen.press("Undo logging today's mani");
    assert.equal(deletes(screen), 0);
    assert.equal(now()[0].wornOn, localIsoDate());
    assert.match(screen.text(), /That mani was changed since, so it wasn't undone\./);
  });

  it("its Undo, when the answer is lost, looks again", async () => {
    const { api, fail, now } = server([], owned);
    const screen = await openPolish(api);
    await screen.press("Log today's mani");
    fail.delete.push("lost");
    await screen.press("Undo logging today's mani");
    assert.deepEqual(now(), []);
    assert.match(screen.text(), /Mani log undone\./);
  });
});
