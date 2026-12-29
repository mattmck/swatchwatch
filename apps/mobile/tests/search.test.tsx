/** Search by color shows the API's order (#1028), and colors are said in the web's words (#1043). */
import { answerWith, later, offline, render, settle, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, OWNED, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { CollectionStatsResponse, Polish } from "swatchwatch-shared";
import InsightsRoute from "@/app/(app)/insights";
import MatchRoute from "@/app/(app)/match";
import SearchScreen from "@/app/(app)/(tabs)/search";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(unmount);

const row = (id: string, vendorHex: string, colorDistance: number) => polish(id, vendorHex, { status: null, quantity: 0, colorDistance });
/** Nearest first by the API's word. By the hexes alone this app would put 72 before 71. */
const RANKED = [row("71", "#1F4E9C", 0.01), row("72", "#C0392B", 0.02), row("73", "#111111", 0.3)];
const COLOR = "GET /polishes?category=color";
const api: Api = { ...BASE, [COLOR]: page(RANKED), [`${COLOR}&status=owned`]: page([]) };
const shades = () => [...document.querySelectorAll<HTMLElement>("[aria-label^='Brand Shade']")].map((el) => el.getAttribute("aria-label")!.slice(-2));

async function catalog(more: Api = {}): Promise<Rendered> {
  const screen = await render(inApp(SearchScreen), { api: { ...api, ...more } });
  await screen.press("By color");
  await screen.press("Catalog");
  await settle(300);
  return screen;
}

describe("the catalog by color", () => {
  it("is shown in the API's order, not sorted again on the phone", async () => {
    const screen = await catalog();
    assert.match(screen.requests.at(-1) ?? "", /nearHex=/);
    assert.deepEqual(shades(), ["71", "72", "73"]);
  });

  it("so are the catalog shades under a small collection", async () => {
    const screen = await render(inApp(SearchScreen), { api: { ...api, [`${COLOR}&status=owned`]: page(OWNED.slice(0, 1)) } });
    await screen.press("By color");
    await settle(300);
    assert.match(screen.text(), /From the catalog/);
    assert.deepEqual(shades(), [" 1", "71", "72", "73"]);
  });

  it("another color shows nothing until the API has ranked for it", async () => {
    const screen = await catalog();
    const slow = later(page([row("74", "#1F4E9C", 0.02)]));
    answerWith({ [COLOR]: slow.answer });
    await screen.press("Dark");
    await settle(300);
    assert.deepEqual(shades(), [], "the old rows were asked for another color");
    assert.doesNotMatch(screen.text(), /No color polishes/);
    await slow.arrive();
    assert.deepEqual(shades(), ["74"]);
  });

  it("a failed request is not \"no polishes\", also when the collection loads after it; Retry works", async () => {
    const owned = later(page([]));
    const screen = await render(inApp(SearchScreen), { api: { ...api, [COLOR]: offline, [`${COLOR}&status=owned`]: owned.answer } });
    await screen.press("By color");
    await screen.press("Catalog");
    await settle(300);
    await owned.arrive();
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    assert.doesNotMatch(screen.text(), /No color polishes to match yet/);
    answerWith(api);
    await screen.press("Retry");
    await settle(300);
    assert.deepEqual(shades(), ["71", "72", "73"]);
    assert.doesNotMatch(screen.text(), /Can't reach/);
  });
});

describe("words", () => {
  it("a clear orange-red in a photo is coral", async () => {
    const answer = { extractedColors: [{ hex: "#E8664D", fraction: 0.6, kind: "color" }], matches: [], candidateCount: 9, colorMatches: [{ hex: "#E8664D", matches: [{ polish: OWNED[2], distance: 0.05, confidence: "high", matchedColor: "#E8664D" }] }] };
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": answer } });
    await screen.press("Choose photo");
    assert.match(screen.text(), /Coral · 60% of the photo/);
    assert.ok(screen.button("Search coral polishes") !== undefined);
  });

  const detail = async (item: Polish) =>
    (
      await render(inApp(PolishDetailScreen), {
        api: { ...BASE, [`GET /polishes/${item.id}`]: item, "GET /manicures": { manicures: [], total: 0 }, "GET /inventory/": { photo: null }, [COLOR]: page([]) },
        params: { id: item.id },
      })
    ).text();

  it("a polish's colors say where they come from", async () => {
    const text = await detail(polish("1", "#55663A", { detectedHex: "#1F4E9C", nameHex: "#C0392B" }));
    assert.match(text, /Green, from the brand/);
    assert.match(text, /(Blue|Dark blue), measured from a photo/);
    assert.doesNotMatch(text, /Vendor|guessed from the name/, "a guess says nothing beside a measured color");
  });

  it("a guess from the name is said when it is all there is, and so is no color at all", async () => {
    assert.match(await detail(polish("1", "", { vendorHex: undefined, nameHex: "#C0392B" })), /Red, guessed from the name/);
    assert.match(await detail(polish("1", "", { vendorHex: undefined })), /No color recorded\./);
  });

  it("a color another user picked is not the brand's either", async () => {
    const text = await detail(polish("1", "#55663A", { vendorHexPicked: true }));
    assert.match(text, /Green, picked by a user/);
    assert.doesNotMatch(text, /from the brand|picked by you/);
  });

  it("a color an admin picked is not the brand's either (#1132)", async () => {
    const text = await detail(polish("1", "#55663A", { vendorHexChecked: true }));
    assert.match(text, /Green, checked by SwatchWatch/);
    assert.doesNotMatch(text, /from the brand/);
  });

  it("a shop's list is no collection and no finish (#1132)", async () => {
    const text = await detail(polish("1", "#55663A", { collection: "all-products", finish: "all-products", finishes: [] }));
    assert.match(text, /No finish recorded\./);
    assert.doesNotMatch(text, /all-products/i);
    assert.match(await detail(polish("1", "#55663A", { collection: "danse-macabre" })), /danse-macabre/);
  });

  it("a color the user picked is not the brand's", async () => {
    const text = await detail(polish("1", "#55663A", { ownSubmitted: true }));
    assert.match(text, /Green, picked by you/);
    assert.doesNotMatch(text, /from the brand/);
  });

  it("days are words, not dates", async () => {
    const text = await detail(polish("1", "#55663A", { inventoryItemId: "1", wearCount: 1, lastWornAt: "2025-09-12", triedAt: "2025-09-12T00:00:00.000Z" }));
    assert.match(text, /last worn Fri, Sep 12, 2025 · tried Fri, Sep 12, 2025/);
  });

  it("cost per wear is lowest and highest, not best and worst", async () => {
    const entry = (id: string, costPerWear: number) => ({ inventoryItemId: id, shadeId: id, brand: "Brand", name: `Shade ${id}`, price: 10, wearCount: 2, costPerWear });
    const stats = {
      totals: { byStatus: { owned: 2, wishlist: 0, destash: 0, archived: 0 } },
      spend: { currencies: [], unpricedCount: 0 },
      costPerWear: { currencies: [{ currency: "USD", best: [entry("1", 1)], worst: [entry("2", 5)], pricedUnwornCount: 0 }] },
      wornVsWaiting: { worn: 2, waiting: 0 },
      untried: { owned: 2, untried: 0, percent: 0 },
      mostWorn: [],
    } as unknown as CollectionStatsResponse;
    const screen = await render(inApp(InsightsRoute), { api: { ...BASE, "GET /stats/collection": stats } });
    assert.match(screen.text(), /Lowest per wear.*Highest per wear/);
    assert.doesNotMatch(screen.text(), /Worst|Best value/);
  });
});
