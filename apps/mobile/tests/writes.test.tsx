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
});

describe("Remove from wishlist", () => {
  const removal = async (first: Partial<Polish>, yes: boolean) => {
    const asked = answerQuestions(yes);
    const { api } = open({ status: "wishlist", quantity: 0, ...first });
    const screen = await render(inApp(PolishDetailScreen), { api: { ...api, "DELETE /polishes/1": { id: 1 } }, params: { id: "1" } });
    await screen.press("Remove from wishlist");
    return { asked, deleted: screen.requests.filter((r) => r.startsWith("DELETE")).length };
  };

  it("asks before it takes notes and a rating with it", async () => {
    const kept = await removal({ notes: "Wedding polish", rating: 5 }, false);
    assert.match(kept.asked[0], /Remove Shade 1\?\n\nYour notes, rating and other details for it go too\./);
    assert.equal(kept.deleted, 0);
    assert.equal((await removal({ rating: 5 }, true)).deleted, 1);
  });

  it("does not ask for a bare one", async () => {
    assert.deepEqual(await removal({}, false), { asked: [], deleted: 1 });
  });
});
