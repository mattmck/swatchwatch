/** The polish screen's own writes (#1043): the bottle count on "Edit details", and taking a polish off the wishlist. */
import { answerQuestions, answerWith, offline, render, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import type { Polish, PolishUpdateRequest } from "swatchwatch-shared";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(async () => {
  await unmount();
  mock.restoreAll();
});

function open(first: Partial<Polish>) {
  let stored = polish("1", "#C0392B", { inventoryItemId: "1", quantity: 2, ...first });
  const api: Api = {
    ...BASE,
    "GET /polishes/1": () => stored,
    "GET /polishes/1/dupes": { dupeCount: 0, dupes: [] },
    "PUT /polishes/1": (_url: URL, body: unknown) => (stored = { ...stored, ...(body as PolishUpdateRequest) } as Polish),
    "GET /manicures": { manicures: [], total: 0 },
    "GET /inventory/": { photo: null },
    "GET /polishes?category=color": page([]),
  };
  return { api, now: () => stored, become: (next: Partial<Polish>) => void (stored = { ...stored, ...next }) };
}
const start = async (api: Api) => {
  const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
  await screen.press("Edit details");
  return screen;
};
/** What is written is saved, but neither that answer nor the look after it arrives. */
function losesAnswers(api: Api, now: () => Polish) {
  const write = api["PUT /polishes/1"] as (url: URL, body: unknown) => unknown;
  let reads = 0;
  answerWith({ "PUT /polishes/1": (url: URL, body: unknown) => (write(url, body), offline()), "GET /polishes/1": () => (++reads === 1 ? now() : offline()) });
}
const puts = (screen: Rendered) => screen.bodies("PUT /polishes/1").map((body) => body.quantity);

describe("the bottle count on Edit details", () => {
  it("is saved when nobody changed it meanwhile", async () => {
    const { api, now } = open({});
    const screen = await start(api);
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.equal(now().quantity, 3);
    assert.match(screen.text(), /Details saved\./);
  });

  it("does not replace a count set on another device: the draft stays, and says how many there are", async () => {
    const { api, now, become } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await screen.press("One more bottle");
    become({ quantity: 5 });
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().quantity], [[], 5]);
    assert.match(screen.text(), /You have 5 bottles now: it was changed somewhere else, so nothing was saved\./);
    assert.equal(screen.valueOf("Notes"), "two coats");
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().quantity], [[3], 3], "now it was meant");
  });

  it("a polish archived meanwhile gets no bottles back, and the notes can still be saved", async () => {
    const { api, now, become } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await screen.press("One more bottle");
    become({ status: "archived" });
    await screen.press("Save");
    assert.match(screen.text(), /Shade 1 is archived now, so nothing was changed\./);
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().status, now().notes], [[undefined], "archived", "two coats"]);
  });

  it("a save that failed says so in the sheet, over the draft", async () => {
    const { api } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    answerWith({ "PUT /polishes/1": offline });
    await screen.press("Save");
    assert.match(document.querySelector('[data-testid="edit-failure"]')?.textContent ?? "", /Can't reach SwatchWatch/);
    assert.equal(screen.valueOf("Notes"), "two coats");
  });

  it("tried again after its own save got through without an answer, it is saved, not \"changed somewhere else\"", async () => {
    const { api, now } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await screen.press("One more bottle");
    losesAnswers(api, now);
    await screen.press("Save");
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    answerWith(api);
    await screen.press("Save");
    assert.deepEqual([puts(screen).length, now().quantity, now().notes], [1, 3, "two coats"], "nothing had to be sent again");
    assert.match(screen.text(), /Details saved\./);
    assert.doesNotMatch(screen.text(), /somewhere else/);
  });

  it("another count after such a save goes on from it", async () => {
    const { api, now } = open({});
    const screen = await start(api);
    await screen.press("One more bottle");
    losesAnswers(api, now);
    await screen.press("Save");
    answerWith(api);
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.equal(now().quantity, 4);
    assert.doesNotMatch(screen.text(), /somewhere else/);
  });
});

describe("I own it", () => {
  it("on a polish that was archived with three bottles and wanted again is one bottle", async () => {
    const { api, now } = open({ status: "archived", quantity: 3 });
    const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
    await screen.press("Rebuy (wishlist)");
    await screen.press("I own it");
    assert.deepEqual([now().status, now().quantity], ["owned", 1]);
    assert.match(screen.text(), /1 bottle/);
  });

  it("\"Own it again\" on an archived one too; Keep on one for destash keeps its bottles", async () => {
    const after = async (status: "archived" | "destash", button: string) => {
      const { api, now } = open({ status, quantity: 3 });
      await (await render(inApp(PolishDetailScreen), { api, params: { id: "1" } })).press(button);
      return [now().status, now().quantity];
    };
    assert.deepEqual(await after("archived", "Own it again"), ["owned", 1]);
    assert.deepEqual(await after("destash", "Keep (owned)"), ["owned", 3]);
  });
});

describe("Remove from wishlist", () => {
  const BARE = { status: "wishlist", quantity: 0 } as const;
  /** `change`: what another device did after the screen was drawn. */
  async function removal(first: Partial<Polish>, options: { answers?: boolean[]; photo?: unknown; change?: Partial<Polish> } = {}) {
    const asked = answerQuestions(...(options.answers ?? [false]));
    const { api, now, become } = open({ ...BARE, ...first });
    let deleted = false;
    const screen = await render(inApp(PolishDetailScreen), {
      api: {
        ...api,
        "GET /polishes/1": () => (deleted ? { ...now(), status: null, inventoryItemId: undefined } : now()),
        "GET /inventory/": options.photo ?? { photo: null },
        "DELETE /polishes/1": () => ((deleted = true), { id: 1 }),
      },
      params: { id: "1" },
    });
    become(options.change ?? {});
    await screen.press("Remove from wishlist");
    return { screen, asked, now, become, deletes: screen.bodies("DELETE /polishes/1"), isDeleted: () => deleted };
  }

  it("a bare one goes without a question", async () => {
    const { asked, isDeleted, screen } = await removal({});
    assert.deepEqual([asked, isDeleted()], [[], true]);
    assert.match(screen.text(), /Removed from your wishlist\./);
  });

  const DETAILS: [string, Partial<Polish>][] = [
    ["rating", { rating: 5 }],
    ["notes", { notes: "Wedding polish" }],
    ["tags", { tags: ["fave"] }],
    ["size", { size: "15 ml" }],
    ["price", { purchasePrice: 0 }],
    ["purchase date", { purchaseDate: "2026-01-02" }],
    ["tried date", { triedAt: "2026-01-02T00:00:00.000Z" }],
  ];
  for (const [name, detail] of DETAILS) {
    it(`asks before "${name}" goes, and "no" deletes nothing`, async () => {
      const { asked, isDeleted } = await removal(detail);
      assert.equal(asked.length, 1);
      assert.match(asked[0], /^Remove Shade 1 from your wishlist\?\n\nYour /);
      assert.ok(asked[0].includes(`Your ${name} for it go`));
      assert.equal(isDeleted(), false);
    });
  }

  it("names the nail photo, which this screen does not show for a wishlist polish", async () => {
    const { asked, isDeleted, deletes } = await removal({ notes: "x" }, { answers: [true], photo: { photo: { imageId: "9", url: null } } });
    assert.match(asked[0], /Your notes and nail photo for it go too\. This can't be undone\./);
    assert.deepEqual([isDeleted(), deletes], [true, [{ confirmed: true }]]);
  });

  it("removes nothing while it cannot tell whether there is a photo", async () => {
    const { screen, isDeleted } = await removal({}, { photo: offline });
    assert.equal(isDeleted(), false);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
  });

  it("sees a note written on another device since the screen was opened", async () => {
    const { asked, isDeleted } = await removal({}, { change: { notes: "for Mia" } });
    assert.match(asked[0], /Your notes for it go too/);
    assert.equal(isDeleted(), false);
  });

  it("asks again when something was added while the question was open", async () => {
    const { api, now, become } = open({ ...BARE, notes: "x" });
    const asked: string[] = [];
    answerQuestions(true);
    mock.method(globalThis as unknown as { confirm: (text: string) => boolean }, "confirm", (text: string) => {
      become({ rating: 4 });
      return asked.push(text) === 1;
    });
    const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
    await screen.press("Remove from wishlist");
    assert.match(asked[1], /Your rating and notes for it go too/);
    assert.equal(now().status, "wishlist");
  });

  const HELD: [string, Partial<Polish>][] = [
    ["was archived with bottles", { quantity: 3, notes: "Wedding polish", rating: 5 }],
    ["was worn", { wearCount: 2, lastWornAt: "2026-05-01" }],
  ];
  for (const [what, held] of HELD) {
    it(`one that ${what} goes to Archived with everything on it, without a question`, async () => {
      const { asked, isDeleted, now, screen } = await removal(held);
      assert.deepEqual([asked, isDeleted()], [[], false]);
      assert.deepEqual(screen.bodies("PUT /polishes/1"), [{ status: "archived" }]);
      assert.deepEqual({ ...now(), status: null }, { ...now(), ...held, status: null });
      assert.match(screen.text(), /Off your wishlist\. It is in Archived, with everything on it\./);
      assert.ok(screen.button("Own it again") !== undefined);
    });
  }

  it("a slip on Rebuy is undone, also for an archived polish that says nothing about itself", async () => {
    const { api, now } = open({ status: "archived", quantity: 0 });
    const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
    await screen.press("Rebuy (wishlist)");
    assert.equal(now().status, "wishlist");
    await screen.press("Remove from wishlist");
    assert.equal(now().status, "archived");
  });
});
