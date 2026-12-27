import { answerWith, flags, kept, later, offline, pending, render, route, signOut, switchFeatures, unmount, type Api } from "./render";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement, type ComponentType } from "react";
import type { CollectionStatsResponse, Manicure, Polish } from "swatchwatch-shared";
import GapsRoute from "@/app/(app)/gaps";
import InsightsRoute from "@/app/(app)/insights";
import LooksRoute from "@/app/(app)/looks";
import MatchRoute from "@/app/(app)/match";
import CollectionScreen from "@/app/(app)/(tabs)/index";
import ManisRoute from "@/app/(app)/(tabs)/manis";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";
import { useUserFeaturesLifecycle } from "@/lib/use-user-features";

/** The screen inside what `(app)/_layout` does: nothing is drawn before the features are known. */
function inApp(Screen: ComponentType) {
  return createElement(function App() {
    return useUserFeaturesLifecycle("1") ? createElement(Screen) : null;
  });
}

const polish = (id: string, vendorHex: string, extra: Partial<Polish> = {}): Polish =>
  ({ id, shadeId: id, userId: "1", brand: "Brand", name: `Shade ${id}`, status: "owned", quantity: 1, vendorHex, finishes: ["creme"], createdAt: "2026-01-01", updatedAt: "", ...extra }) as Polish;
const page = (polishes: Polish[]) => ({ polishes, total: polishes.length, page: 1, pageSize: 250 });
const OWNED = ["#D8BFAA", "#A8846A", "#C0392B", "#1F3A93", "#F4C2C2", "#111111"].map((hex, i) => polish(String(i + 1), hex));
const mani = (id: string, wornOn: string, name: string): Manicure =>
  ({ id, wornOn, notes: null, photoImageId: null, photoUrl: null, polishes: [{ ...polish("1", "#C0392B"), name, role: "color", position: 0, inventoryItemId: "1" }], createdAt: "", updatedAt: "" }) as unknown as Manicure;

const BASE: Api = { "GET /config/flags": flags() };

afterEach(unmount);

describe("a feature that is off", () => {
  it("shows only that it isn't available, with a way back, and asks for nothing of its own", async () => {
    const screen = await render(inApp(GapsRoute), { api: { "GET /config/flags": flags({ gapMap: false }) }, saved: {} });
    assert.match(screen.text(), /This isn't available yet/);
    assert.deepEqual(screen.requests, ["GET /config/flags"]);
    await screen.press("Back to your collection");
    assert.deepEqual(route.visited, ["/"]);
  });
});

describe("Looks", () => {
  const api = { ...BASE, "GET /looks": { looks: [] }, "GET /polishes?": page([]), "GET /polishes?status=owned": page(OWNED) };

  it("loading", async () => {
    const screen = await render(inApp(LooksRoute), { api: { ...api, "GET /polishes?status=owned": pending, "GET /looks": pending } });
    assert.match(screen.text(), /Mixing your looks/);
    await screen.press("Saved");
    assert.match(screen.text(), /Loading your saved looks/);
    assert.doesNotMatch(screen.text(), /No saved looks/);
  });

  it("empty: explains only when nothing is owned", async () => {
    const screen = await render(inApp(LooksRoute), { api: { ...api, "GET /polishes?status=owned": page([]) } });
    assert.match(screen.text(), /Looks need polishes to work with/);
  });

  it("error: never tells someone with a collection to add polishes, and Retry works", async () => {
    const screen = await render(inApp(LooksRoute), { api: { ...api, "GET /polishes?status=owned": offline, "GET /looks": offline } });
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    assert.doesNotMatch(screen.text(), /Looks need polishes|No looks yet/);
    answerWith(api);
    await screen.press("Retry");
    assert.match(screen.text(), /From 6 owned polishes/);
    await screen.press("Saved");
    await screen.press("Retry");
    assert.match(screen.text(), /No saved looks/);
  });

  it("a catalog request that failed is said, not shown as a color nobody makes", async () => {
    const screen = await render(inApp(LooksRoute), { api: { ...api, "GET /polishes?status=owned": page(OWNED.slice(0, 1)), "GET /polishes?": offline } });
    assert.match(screen.text(), /Some catalog shades couldn't be loaded/);
  });
});

describe("Manis", () => {
  const list = (...manicures: Manicure[]) => ({ manicures, total: manicures.length, page: 1, pageSize: 20 });
  const all = list(mani("1", "2026-10-02", "Everyday Red"), mani("2", "2026-10-01", "Old Blue"));

  it("loading, then empty", async () => {
    const loading = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": pending } });
    assert.doesNotMatch(loading.text(), /Log your first mani/);
    const empty = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": list() } });
    assert.match(empty.text(), /Log your first mani/);
  });

  it("error without a saved copy, and with one", async () => {
    const failed = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": offline } });
    assert.match(failed.text(), /Can't reach SwatchWatch/);
    assert.doesNotMatch(failed.text(), /Log your first mani/);
    const saved = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": offline }, saved: { manis: { items: all.manicures, total: 2 } } });
    assert.match(saved.text(), /Showing your last saved manis/);
    assert.match(saved.text(), /Everyday Red/);
  });

  it("a filter that cannot be loaded shows no other manis", async () => {
    const screen = await render(inApp(ManisRoute), {
      api: { ...BASE, "GET /manicures": all, "GET /manicures?shadeId=9": offline },
      saved: { manis: { items: all.manicures, total: 2 } },
      params: { shade: "9" },
    });
    assert.doesNotMatch(screen.text(), /Everyday Red|Old Blue/);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
  });

  it("a link to log a polish that cannot be opened says so", async () => {
    const screen = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": all, "GET /polishes/9": offline }, params: { log: "9" } });
    assert.match(screen.text(), /Couldn't open that polish to log a mani with it/);
    assert.match(screen.text(), /Everyday Red/);
    await screen.press("Dismiss");
    assert.doesNotMatch(screen.text(), /Couldn't open that polish/);
  });
});

describe("Gap Map", () => {
  const api = {
    ...BASE,
    "GET /polishes?category=color": page([...OWNED, polish("7", "#C0392B")]),
    "GET /catalog/gap-squares": { squares: { "greens:medium": { available: 9, measured: 9 }, "yellows-golds:dark": { available: 4, measured: 0 } } },
  };

  it("loading and empty", async () => {
    const loading = await render(inApp(GapsRoute), { api: { ...api, "GET /polishes?category=color": pending } });
    assert.match(loading.text(), /Sorting your colors/);
    const empty = await render(inApp(GapsRoute), { api: { ...api, "GET /polishes?category=color": page(OWNED.slice(0, 2)) } });
    assert.match(empty.text(), /needs a few more polishes/);
  });

  it("names its squares, counts every polish, and suggests only what the catalog can fill", async () => {
    const screen = await render(inApp(GapsRoute), { api });
    assert.ok(screen.button(/^Reds, medium: 2 polishes/));
    assert.ok(screen.button("Greens, medium: none yet"));
    assert.ok(screen.button("Show medium greens to add"));
    assert.equal(screen.button("Show dark yellows/golds to add"), undefined);
    assert.equal(screen.requests.filter((r) => !r.includes("flags")).length, 2);
  });

  it("a square asks for its own few rows; a failure there leaves the map", async () => {
    const screen = await render(inApp(GapsRoute), { api: { ...api, "GET /polishes?nearHex": offline } });
    await screen.press("Greens, medium: none yet");
    assert.match(screen.requests.at(-1) ?? "", /gap=greens%3Amedium&availability=not-owned&pageSize=6/);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    assert.ok(screen.button(/^Reds, medium: 2 polishes/));
  });

  it("error without a saved copy, and with one", async () => {
    const down = { ...api, "GET /polishes?category=color": offline, "GET /catalog/gap-squares": offline };
    const failed = await render(inApp(GapsRoute), { api: down });
    assert.match(failed.text(), /Can't reach SwatchWatch/);
    const saved = await render(inApp(GapsRoute), { api: down, saved: { "gaps-colors": OWNED.map((p) => p.vendorHex) } });
    assert.match(saved.text(), /Showing your last saved map/);
    assert.match(saved.text(), /Couldn't check what the catalog has/);
    assert.ok(saved.button(/^Reds, medium: 1 polish/));
  });
});

describe("Insights", () => {
  const stats = {
    totals: { byStatus: { owned: 2, wishlist: 1, destash: 0, archived: 0 } },
    spend: { currencies: [], unpricedCount: 2 },
    costPerWear: { currencies: [] },
    wornVsWaiting: { worn: 1, waiting: 1 },
    untried: { owned: 2, untried: 1, percent: 50 },
    mostWorn: [],
  } as unknown as CollectionStatsResponse;
  const api = { ...BASE, "GET /stats/collection": stats, "GET /polishes?status=wishlist": page([]) };

  it("loading ends in an error with Retry when the wishlist fails, beside good stats", async () => {
    const screen = await render(inApp(InsightsRoute), { api: { ...api, "GET /polishes?status=wishlist": offline } });
    assert.match(screen.text(), /50% worn/);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    answerWith(api);
    await screen.press("Retry");
    assert.match(screen.text(), /Your wishlist is empty/);
  });

  it("empty, without wear words while the mani log is off", async () => {
    const none = { ...stats, totals: { byStatus: { owned: 0, wishlist: 0, destash: 0, archived: 0 } } };
    const screen = await render(inApp(InsightsRoute), { api: { ...api, "GET /config/flags": flags({ maniLog: false }), "GET /stats/collection": none } });
    assert.match(screen.text(), /Stats fill in as you go/);
    assert.doesNotMatch(screen.text(), /wear|worn/i);
  });

  it("error without a saved copy, and with one", async () => {
    const down = { ...api, "GET /stats/collection": offline };
    const failed = await render(inApp(InsightsRoute), { api: down });
    assert.match(failed.text(), /Can't reach SwatchWatch/);
    assert.doesNotMatch(failed.text(), /Stats fill in/);
    const saved = await render(inApp(InsightsRoute), { api: down, saved: { "collection-stats": stats } });
    assert.match(saved.text(), /Showing your last saved stats/);
    assert.match(saved.text(), /50% worn/);
  });
});

describe("Photo Match", () => {
  const catalogPolish = polish("50", "#1D3B8F", { status: null });
  const answer = (polishes: Polish[], candidateCount: number) => ({
    extractedColors: [{ hex: "#1D3B8F", fraction: 0.6, kind: "color" }],
    matches: [],
    candidateCount,
    colorMatches: [{ hex: "#1D3B8F", matches: polishes.map((p) => ({ polish: p, distance: 0.01, confidence: "high", matchedColor: "#1D3B8F" })) }],
  });

  it("starts by saying that the photo is not stored; a refused camera is said", async () => {
    const screen = await render(inApp(MatchRoute), { api: BASE });
    assert.match(screen.text(), /It is not stored/);
    await screen.press("Take a photo");
    assert.match(screen.text(), /Camera access is off/);
  });

  it("nothing close offers the whole catalog", async () => {
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": answer([], 12) } });
    await screen.press("Choose photo");
    assert.match(screen.text(), /No close matches/);
    answerWith({ "POST /polishes/match-image": answer([catalogPolish], 6000) });
    await screen.press("Search the whole catalog");
    assert.match(screen.text(), /Shade 50/);
    assert.match(screen.text(), /6,000 polishes in the catalog/);
  });

  it("a failed Add keeps the matches and does not match again", async () => {
    const api = { ...BASE, "POST /polishes/match-image": answer([catalogPolish], 6000), "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] }, "PUT /polishes/50": offline };
    const screen = await render(inApp(MatchRoute), { api });
    await screen.press("Choose photo");
    await screen.press("Add Brand Shade 50 to your collection");
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    assert.match(screen.text(), /Dark blue/);
    assert.equal(screen.button("Retry"), undefined);
    answerWith({ "PUT /polishes/50": { ...catalogPolish, status: "owned" } });
    await screen.press("Add Brand Shade 50 to your collection");
    assert.match(screen.text(), /Owned/);
    assert.equal(screen.requests.filter((r) => r.startsWith("POST /polishes/match-image")).length, 1);
  });

  it("a failed match offers Retry", async () => {
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": offline } });
    await screen.press("Choose photo");
    answerWith({ "POST /polishes/match-image": answer([catalogPolish], 6000) });
    await screen.press("Retry");
    assert.match(screen.text(), /Shade 50/);
  });
});

describe("signing out while a request is on its way", () => {
  const owned = page(OWNED);
  const cases: { name: string; screen: ComponentType; asks: string; answers: unknown; rest: Api }[] = [
    { name: "Manis", screen: ManisRoute, asks: "GET /manicures", answers: { manicures: [{ ...mani("1", "2026-10-02", "Red"), notes: "private note" }], total: 1 }, rest: {} },
    { name: "Gap Map", screen: GapsRoute, asks: "GET /polishes?category=color", answers: owned, rest: { "GET /catalog/gap-squares": { squares: {} } } },
    { name: "Collection and Home", screen: CollectionScreen, asks: "GET /polishes?status=", answers: owned, rest: {} },
    { name: "Insights", screen: InsightsRoute, asks: "GET /", answers: { ...owned, totals: { byStatus: {} } }, rest: {} },
  ];
  for (const { name, screen, asks, answers, rest } of cases) {
    it(`${name}: the answer is not put back on the device`, async () => {
      const slow = later(answers);
      await render(inApp(screen), { api: { ...rest, ...BASE, [asks]: slow.answer } });
      await signOut();
      assert.deepEqual(await kept(), []);
      await slow.arrive();
      assert.deepEqual(await kept(), []);
    });
  }

  it("while signed in the same answers are kept", async () => {
    const slow = later({ manicures: [mani("1", "2026-10-02", "Red")], total: 1 });
    await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": slow.answer } });
    await slow.arrive();
    assert.ok((await kept()).some((key) => key.endsWith(":manis")));
  });
});

describe("the log sheet", () => {
  const saved = { ...mani("5", "2026-10-02", "Shade 1"), wearStats: [] };
  const api: Api = { ...BASE, "GET /manicures": { manicures: [], total: 0 }, "GET /polishes/1": OWNED[0], "POST /manicures": saved };
  const open = (more: Api = {}) => render(inApp(ManisRoute), { api: { ...api, ...more }, params: { log: "1" } });
  const posts = (requests: string[]) => requests.filter((r) => r.startsWith("POST /manicures")).length;

  it("a photo that could not be saved stays there to try again, and the mani is logged once", async () => {
    const screen = await open({ "PUT /manicures/5/photo": offline });
    await screen.press("Choose photo");
    await screen.press("Log mani");
    assert.match(screen.text(), /Your mani is logged, but its photo isn't saved/);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    await screen.press("Try the photo again");
    assert.match(screen.text(), /its photo isn't saved/, "it failed again");

    answerWith({ "PUT /manicures/5/photo": { manicureId: "5", photoImageId: "9", photoUrl: null } });
    await screen.press("Try the photo again");
    assert.doesNotMatch(screen.text(), /its photo isn't saved/);
    assert.match(screen.text(), /Logged the mani from Fri, Oct 2\./);
    assert.equal(posts(screen.requests), 1);
  });

  it("going on without the photo says so", async () => {
    const screen = await open({ "PUT /manicures/5/photo": offline });
    await screen.press("Choose photo");
    await screen.press("Log mani");
    await screen.press("Go on without the photo");
    assert.match(screen.text(), /without its photo/);
    assert.equal(posts(screen.requests), 1);
  });

  it("keeps the draft when the feature is switched off, saves it, and only then closes the screen", async () => {
    const screen = await open();
    await screen.type("Notes", "chipped on day three");
    await switchFeatures({ maniLog: false });
    assert.equal(screen.valueOf("Notes"), "chipped on day three");
    assert.doesNotMatch(screen.text(), /This isn't available yet/);
    await screen.press("Log mani");
    assert.equal(posts(screen.requests), 1);
    assert.match(screen.text(), /This isn't available yet/);
  });

  it("closes the screen at once when nothing is being filled in", async () => {
    const screen = await render(inApp(ManisRoute), { api });
    await switchFeatures({ maniLog: false });
    assert.match(screen.text(), /This isn't available yet/);
  });
});

describe("untried is about color polishes and toppers (#1003)", () => {
  const coats = (["base_coat", "top_coat", "treatment", "accessory"] as const).map((productCategory, i) => polish(`9${i}`, "#FFFFFF", { productCategory }));

  it("Home divides by them: three untried colors beside four other products are 100%", async () => {
    const screen = await render(inApp(CollectionScreen), {
      api: { ...BASE, "GET /polishes?status=owned": page([...OWNED.slice(0, 3), ...coats]), "GET /polishes?status=wishlist": page([]) },
    });
    assert.equal(document.querySelector('[data-testid="stat-owned"]')?.textContent, "7");
    assert.equal(document.querySelector('[data-testid="stat-untried"]')?.textContent, "3");
    assert.match(screen.text(), /Untried · 100%/);
  });

  it("Insights says what it counts, beside the totals that count every product", async () => {
    const stats = {
      totals: { byStatus: { owned: 7, wishlist: 0, destash: 0, archived: 0 } },
      spend: { currencies: [], unpricedCount: 7 },
      costPerWear: { currencies: [] },
      wornVsWaiting: { worn: 0, waiting: 3 },
      untried: { owned: 3, untried: 3, percent: 100 },
      mostWorn: [],
    } as unknown as CollectionStatsResponse;
    const screen = await render(inApp(InsightsRoute), { api: { ...BASE, "GET /stats/collection": stats, "GET /polishes?status=wishlist": page([]) } });
    assert.match(screen.text(), /7 owned/);
    assert.match(screen.text(), /3 of 3 color polishes untried \(100%\)/);
    assert.match(screen.text(), /Color polishes you own and have worn at least once/);
  });

  for (const [what, item, said] of [["a color polish", OWNED[0], /Not worn yet · untried/], ["a top coat", coats[1], /Not worn yet(?! · untried)/]] as const) {
    it(`the screen of ${what}`, async () => {
      const screen = await render(inApp(PolishDetailScreen), {
        api: {
          ...BASE,
          [`GET /polishes/${item.id}`]: { ...item, inventoryItemId: "1", isUntried: item === OWNED[0] },
          "GET /manicures": { manicures: [], total: 0 },
          "GET /inventory/1/nail-photo": { photo: null },
          "GET /polishes?category=color": page([]),
        },
        params: { id: item.id },
      });
      const line = document.querySelector('[data-testid="wear-stats"]')?.textContent ?? "";
      assert.match(line, said);
      assert.equal(screen.button("Mark tried today") !== undefined, item === OWNED[0]);
    });
  }
});
