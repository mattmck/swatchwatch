import { answerWith, behindAnotherScreen, flags, kept, later, offline, pending, refusal, render, route, settle, signOut, switchFeatures, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, mani, OWNED, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act, type ComponentType } from "react";
import { formatWornOn, type CollectionStatsResponse, type Manicure, type Polish } from "swatchwatch-shared";
import GapsRoute from "@/app/(app)/gaps";
import InsightsRoute from "@/app/(app)/insights";
import LooksRoute from "@/app/(app)/looks";
import MatchRoute from "@/app/(app)/match";
import CollectionScreen from "@/app/(app)/(tabs)/index";
import RapidAddScreen from "@/app/(app)/(tabs)/add";
import ManisRoute from "@/app/(app)/(tabs)/manis";
import SearchScreen from "@/app/(app)/(tabs)/search";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";
import { deletePolish, updatePolish } from "@/api/client";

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

  describe("a saved look", () => {
    const step = (shadeId: string, source: "owned" | "catalog", role: "base" | "accent" = "base") =>
      ({ role, label: role === "base" ? "Base" : "Accent nail", hex: "#C0392B", source, shadeId, brand: "Brand", name: `Shade ${shadeId}` });
    const look = { id: "french|1", templateId: "french", name: "French Modern", savedAt: "2026-12-01", vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: false }, steps: [step("1", "owned"), step("77", "owned", "accent"), step("2", "catalog", "accent")] };
    const withLook = { ...api, "GET /looks": { looks: [look] }, "DELETE /looks": {} };
    const asked: string[] = [];
    beforeEach(() => {
      asked.length = 0;
      (globalThis as { confirm?: unknown }).confirm = (text: string) => (asked.push(text), true);
    });
    afterEach(() => void delete (globalThis as { confirm?: unknown }).confirm);

    const links: [string, Api[string], RegExp][] = [
      ["with a share link", { shares: [{ lookKey: look.id }] }, /on the web\. Its share link will stop working\.$/],
      ["without one", { shares: [{ lookKey: "other" }] }, /on the web\.$/],
      ["when that is not known", offline, /on the web\. If it has a share link, that link will stop working\.$/],
      ["while sharing looks is off", refusal(404, { error: "Not found", code: "feature_disabled" }), /on the web\.$/],
    ];
    for (const [when, shares, question] of links) {
      it(`${when}: the question before deleting it`, async () => {
        const screen = await render(inApp(LooksRoute), { api: { ...withLook, "GET /look-share": shares } });
        await screen.press("Saved, 1 of 30");
        await screen.press("Delete French Modern");
        assert.equal(asked.length, 1);
        assert.match(asked[0], question);
        assert.match(screen.text(), /No saved looks/);
      });
    }

    it("is worn with the polishes owned today, not with those owned when it was saved", async () => {
      const screen = await render(inApp(LooksRoute), { api: withLook });
      await screen.press("Saved, 1 of 30");
      await screen.press(/^Wear this/);
      assert.ok(screen.button("Remove Shade 1") !== undefined);
      assert.ok(screen.button("Remove Shade 2") !== undefined, "bought since");
      assert.equal(screen.button("Remove Shade 77") === undefined, true, "used up since");
    });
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
    wishlist: { count: 12, listPrices: { byCurrency: [{ currency: "USD", total: 148, count: 9 }], unpricedCount: 3, latestSeenAt: null } },
  } as unknown as CollectionStatsResponse;
  const NO_PRICES = { byCurrency: [], unpricedCount: 0, latestSeenAt: null };
  const api = { ...BASE, "GET /stats/collection": stats };

  it("asks once, and takes the wishlist's value from the same answer", async () => {
    const screen = await render(inApp(InsightsRoute), { api });
    assert.deepEqual(screen.requests.filter((r) => !r.includes("flags")), ["GET /stats/collection"]);
    assert.match(screen.text(), /50% worn/);
    assert.match(screen.text(), /12 polishes · \$148\.00 \(9 priced\) · 3 without a price/);
    const none = await render(inApp(InsightsRoute), { api: { ...api, "GET /stats/collection": { ...stats, wishlist: { count: 0, listPrices: NO_PRICES } } } });
    assert.match(none.text(), /Your wishlist is empty/);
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
    const api = { ...BASE, "POST /polishes/match-image": answer([catalogPolish], 6000), "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] }, "GET /polishes/50": catalogPolish, "PUT /polishes/50": offline };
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

  it("a color of the photo opens in Search", async () => {
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": answer([catalogPolish], 6000) } });
    await screen.press("Choose photo");
    await screen.press("Search dark blue polishes");
    const [to] = route.visited as { pathname: string; params: { hex: string } }[];
    assert.deepEqual([to.pathname, to.params.hex], ["/search", "1D3B8F"]);
  });

  it("a failed match offers Retry", async () => {
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": offline } });
    await screen.press("Choose photo");
    answerWith({ "POST /polishes/match-image": answer([catalogPolish], 6000) });
    await screen.press("Retry");
    assert.match(screen.text(), /Shade 50/);
  });
});

/**
 * #1013: a list kept on screen while the polish is added on its own page went on offering
 * "♡ Wishlist", and a tap moved the bottle out of the collection. Every list with status buttons.
 */
describe("a polish that changed while its row was behind another screen", () => {
  // Looks deals from a random seed: always the same ones here.
  beforeEach(() => void mock.method(Math, "random", () => 0));
  afterEach(() => mock.restoreAll());

  const NONE = polish("50", "#1D3B8F", { status: null, quantity: 0 });
  const OWNED_NOW = { ...NONE, status: "owned" as const, quantity: 1 };
  const matches = (p: Polish) => ({
    extractedColors: [{ hex: "#1D3B8F", fraction: 0.6, kind: "color" }],
    matches: [],
    candidateCount: 6000,
    colorMatches: [{ hex: "#1D3B8F", matches: [{ polish: p, distance: 0.01, confidence: "high", matchedColor: "#1D3B8F" }] }],
  });
  /** Not the element itself: printing one when an assertion fails takes minutes. */
  const offers = (screen: { button: (name: string) => unknown }, name: string) => screen.button(name) !== undefined;
  const writes = (requests: string[]) => requests.filter((r) => /^(PUT|DELETE) /.test(r));
  /** Whatever color a look asks for first is polish 50's; the ones asked for next are others'. */
  const nearest = (p: Polish) => {
    const colors: string[] = [];
    return (url: URL) => {
      const hex = url.searchParams.get("nearHex")?.split(",")[0];
      if (!hex) return page([]);
      if (!colors.includes(hex)) colors.push(hex);
      return page([polish(String(50 + colors.indexOf(hex)), `#${hex.replace("#", "")}`, { status: null, quantity: 0, ...(hex === colors[0] ? { status: p.status } : {}) })]);
    };
  };
  /** On its own page, or on any other screen: the API client is the one place that writes. */
  const added = () => updatePolish("50", { status: "owned", quantity: 1 });

  const lists: { name: string; screen: ComponentType; api: (p: Polish) => Api; open: (s: Awaited<ReturnType<typeof render>>) => Promise<void>; wishlist: string; add: string }[] = [
    {
      name: "Photo Match",
      screen: MatchRoute,
      api: (p) => ({ "POST /polishes/match-image": matches(p) }),
      open: (s) => s.press("Choose photo"),
      wishlist: "Wishlist Brand Shade 50",
      add: "Add Brand Shade 50 to your collection",
    },
    {
      name: "Search by text",
      screen: SearchScreen,
      api: (p) => ({ "GET /polishes?search=shade": page([p]) }),
      open: async (s) => {
        await s.type("Search the catalog", "shade");
        await settle(400);
      },
      wishlist: "Wishlist Shade 50",
      add: "Add Shade 50 to collection",
    },
    {
      name: "Search by color",
      screen: SearchScreen,
      api: (p) => ({ "GET /polishes?category=color": page([p]), "GET /polishes?status=owned": page([]) }),
      open: async (s) => {
        await s.press("By color");
        await s.press("Catalog");
        await settle(300);
      },
      wishlist: "Wishlist Shade 50",
      add: "Add Shade 50 to collection",
    },
    {
      name: "a square of the gap map",
      screen: GapsRoute,
      api: (p) => ({ "GET /polishes?category=color": page(OWNED), "GET /catalog/gap-squares": { squares: {} }, "GET /polishes?nearHex": page([p]) }),
      open: (s) => s.press("Greens, medium: none yet"),
      wishlist: "Wishlist Shade 50",
      add: "Add Shade 50 to collection",
    },
    {
      name: "What a look is missing",
      screen: LooksRoute,
      api: (p) => ({ "GET /looks": { looks: [] }, "GET /polishes?": nearest(p), "GET /polishes?status=owned": page([polish("1", "#1D3B90")]) }),
      open: (s) => s.press(/^What to add/),
      wishlist: "Add Shade 50 to wishlist",
      add: "Add Shade 50 to your collection",
    },
  ];

  for (const { name, screen: Screen, api, open, wishlist, add } of lists) {
    const start = async (polishNow: Polish = NONE) => {
      const screen = await render(inApp(Screen), {
        api: { ...BASE, ...api(polishNow), "GET /polishes/50": polishNow, "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] }, "PUT /polishes/50": OWNED_NOW, "DELETE /polishes/50": { id: "50" } },
      });
      await open(screen);
      return screen;
    };

    it(`${name}: added elsewhere, the row says owned on the way back and offers nothing`, async () => {
      const screen = await start();
      assert.ok(offers(screen, wishlist), "offered before");
      await behindAnotherScreen(added);
      assert.equal(offers(screen, wishlist), false);
      assert.equal(offers(screen, add), false);
      assert.match(screen.text(), /Owned/);
    });

    it(`${name}: owned on another device, a tap on the old ♡ sends nothing and says why`, async () => {
      const screen = await start();
      answerWith({ "GET /polishes/50": OWNED_NOW });
      await screen.press(wishlist);
      assert.deepEqual(writes(screen.requests), []);
      assert.match(screen.text(), /Shade 50 is already in your collection, so nothing was changed\./);
      assert.equal(offers(screen, wishlist), false);
    });

    it(`${name}: bought elsewhere right before the ♡ arrived, it is not moved and the row says owned`, async () => {
      const screen = await start();
      answerWith({ "PUT /polishes/50": refusal(409, { error: "changed", code: "polish_changed", polish: OWNED_NOW }) });
      await screen.press(wishlist);
      assert.deepEqual(screen.bodies("PUT /polishes/50"), [{ status: "wishlist", expected: { status: null } }], "sent once, with its condition");
      assert.match(screen.text(), /Shade 50 is already in your collection, so nothing was changed\./);
      assert.equal(offers(screen, wishlist), false);
    });

    it(`${name}: taken off the wishlist elsewhere, the rows are asked for again`, async () => {
      const screen = await start({ ...NONE, status: "wishlist" });
      assert.equal(offers(screen, wishlist), false);
      answerWith({ ...api(NONE), "GET /polishes/50": NONE });
      await behindAnotherScreen(() => deletePolish("50"));
      await settle(300);
      assert.ok(offers(screen, wishlist));
    });
  }

  it("Photo Match: when the matches cannot be asked for again, that is said and they stay", async () => {
    const screen = await render(inApp(MatchRoute), { api: { ...BASE, "POST /polishes/match-image": matches(NONE), "DELETE /polishes/9": { id: "9" } } });
    await screen.press("Choose photo");
    answerWith({ "POST /polishes/match-image": offline });
    await behindAnotherScreen(() => deletePolish("9"));
    assert.match(screen.text(), /some of these matches may be out of date/);
    assert.match(screen.text(), /Shade 50/);
    answerWith({ "POST /polishes/match-image": matches(OWNED_NOW) });
    await screen.press("Retry");
    assert.doesNotMatch(screen.text(), /out of date/);
    assert.match(screen.text(), /Owned/);
  });

  it("a polish's own page, open twice: the first one shows what the second one did, and its buttons follow", async () => {
    const wished = { ...NONE, status: "wishlist" as const };
    const screen = await render(inApp(PolishDetailScreen), {
      api: { ...BASE, "GET /polishes/50": wished, "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] }, "GET /polishes?category=color": page([]), "PUT /polishes/50": OWNED_NOW, "GET /inventory/": { photo: null } },
      params: { id: "50" },
    });
    assert.ok(offers(screen, "Remove from wishlist"));
    answerWith({ "GET /polishes/50": OWNED_NOW });
    await screen.press("Remove from wishlist");
    assert.deepEqual(writes(screen.requests), [], "bought on another device: not deleted");
    assert.match(screen.text(), /already in your collection, so nothing was changed/);
    answerWith({ "PUT /polishes/50": { ...NONE, status: "archived" } });
    await behindAnotherScreen(() => updatePolish("50", { status: "archived" }));
    assert.ok(offers(screen, "Own it again"));
  });
});

/** Coming back to a list asks for it again; Add can be tapped before that older answer is in (#1013). */
describe("an answer from before the last tap", () => {
  const NONE = polish("50", "#1D3B8F", { status: null, quantity: 0 });
  const answers = {
    "Photo Match": {
      screen: MatchRoute,
      asks: "POST /polishes/match-image",
      rows: { extractedColors: [{ hex: "#1D3B8F", fraction: 0.6, kind: "color" }], matches: [], candidateCount: 9, colorMatches: [{ hex: "#1D3B8F", matches: [{ polish: NONE, distance: 0.01, confidence: "high", matchedColor: "#1D3B8F" }] }] },
      open: (s: Rendered) => s.press("Choose photo"),
      add: "Add Brand Shade 50 to your collection",
    },
    "Search by text": {
      screen: SearchScreen,
      asks: "GET /polishes?search=shade",
      rows: page([NONE]),
      open: async (s: Rendered) => {
        await s.type("Search the catalog", "shade");
        await settle(400);
      },
      add: "Add Shade 50 to collection",
    },
  };
  for (const [name, { screen: Screen, asks, rows, open, add }] of Object.entries(answers)) {
    it(`${name}: does not take the Add back`, async () => {
      const screen = await render(inApp(Screen), {
        api: { ...BASE, [asks]: rows, "GET /polishes/50": NONE, "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] }, "PUT /polishes/50": { ...NONE, status: "owned", quantity: 1 }, "DELETE /polishes/9": {} },
      });
      await open(screen);
      const slow = later(rows);
      answerWith({ [asks]: slow.answer });
      await behindAnotherScreen(() => deletePolish("9"));
      await screen.press(add);
      assert.equal(screen.button(add) === undefined, true);
      await slow.arrive();
      assert.equal(screen.button(add) === undefined, true, "still owned after the older answer");
      assert.match(screen.text(), /Owned/);
    });
  }

  it("Search asks again for what is in the field, also when that search had failed", async () => {
    const screen = await render(inApp(SearchScreen), { api: { ...BASE, "GET /polishes?search=red": page([polish("60", "#C0392B", { name: "Red One", status: null })]), "GET /polishes?search=blue": offline, "DELETE /polishes/9": {} } });
    await screen.type("Search the catalog", "red");
    await settle(400);
    await screen.type("Search the catalog", "blue");
    await settle(400);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    answerWith({ "GET /polishes?search=blue": page([polish("61", "#1D3B8F", { name: "Blue One", status: null })]) });
    await behindAnotherScreen(() => deletePolish("9"));
    assert.match(screen.text(), /Blue One/);
    assert.doesNotMatch(screen.text(), /Red One|Can't reach/);
  });
});

/** The card stays while the shelf below it is used, and the shelf is kept for days (#1013). */
describe("Rapid Add", () => {
  const candidate = { entityType: "shade", entityId: "50", shadeId: "50", display: "Brand — Shade 50", confidence: 0.95, hex: "#1D3B8F", ownership: { relationship: "notOwned" } };
  const NONE = polish("50", "#1D3B8F", { status: null, quantity: 0 });

  /** The scanned polish on a server that keeps what is written; the bodies sent are in `sent`. */
  async function scan(now: Polish = NONE) {
    let stored = now;
    const sent: Record<string, unknown>[] = [];
    const realFetch = globalThis.fetch;
    mock.method(globalThis, "fetch", (input: string | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        sent.push(body);
        stored = { ...stored, ...body } as Polish;
      }
      return realFetch(input, init);
    });
    const screen = await render(inApp(RapidAddScreen), {
      api: {
        ...BASE,
        "POST /capture/start": { captureId: "cap-1", status: "processing" },
        "POST /capture/cap-1/check": { captureId: "cap-1", status: "processing", outcome: "matched", confidence: 0.95, match: candidate, candidates: [candidate] },
        "GET /polishes/50/dupes": { dupeCount: 0, dupes: [] },
        "GET /polishes/50": () => stored,
        "PUT /polishes/50": () => stored,
      },
    });
    await screen.press("Know the name? Add hints");
    await screen.type("Shade hint", "shade 50");
    await screen.press("Check my collection");
    assert.match(screen.text(), /You don't own this yet/);
    return { screen, sent, now: () => stored, become: (next: Partial<Polish>) => void (stored = { ...stored, ...next }) };
  }
  afterEach(() => mock.restoreAll());

  it("Add on the card, after Add and another bottle on its shelf entry, keeps the two bottles", async () => {
    const { screen, sent } = await scan();
    await screen.press("Add: Brand — Shade 50");
    await screen.press("I bought another: Brand — Shade 50");
    assert.deepEqual(sent.map((body) => body.quantity), [1, 2]);
    await screen.press("Add to collection");
    assert.equal(sent.length, 2, "nothing more was sent");
    assert.match(screen.text(), /You have 2 bottles\. Nothing was added\./);
  });

  it("another bottle on the card counts from what is there now", async () => {
    const { screen, sent, become } = await scan();
    become({ status: "owned", quantity: 1 });
    await screen.press("Add to collection");
    become({ quantity: 4 });
    await screen.press("I bought another");
    assert.deepEqual(sent, [{ status: "owned", quantity: 5, captureId: "cap-1", expected: { status: "owned", quantity: 4 } }]);
    assert.match(screen.text(), /You now have 5 bottles/);
  });

  it("another bottle, when one was added elsewhere right before it arrived, is one more than that", async () => {
    const { screen, become, now } = await scan();
    become({ status: "owned", quantity: 1 });
    await screen.press("Add to collection");
    let refused = false;
    answerWith({
      "PUT /polishes/50": () => {
        if (refused) return now();
        refused = true;
        become({ quantity: 4 });
        return refusal(409, { error: "changed", code: "polish_changed", polish: now() })();
      },
    });
    await screen.press("I bought another");
    assert.deepEqual(screen.bodies("PUT /polishes/50").map((body) => body.quantity), [2, 5]);
    assert.match(screen.text(), /You now have 5 bottles/);
  });

  it("another bottle whose answer was lost is looked up, and said as it is", async () => {
    const { screen, sent, become } = await scan();
    become({ status: "owned", quantity: 1 });
    await screen.press("Add to collection");
    answerWith({ "PUT /polishes/50": offline });
    await screen.press("I bought another");
    assert.deepEqual(sent.map((body) => body.quantity), [2]);
    assert.match(screen.text(), /You now have 2 bottles/);
    assert.doesNotMatch(screen.text(), /Can't reach/);
  });

  it("another bottle, tried again after its answer was lost, is one bottle", async () => {
    const { screen, sent, become, now } = await scan();
    become({ status: "owned", quantity: 1 });
    await screen.press("Add to collection");
    // Neither the write nor the look after it is answered.
    let reads = 0;
    answerWith({ "PUT /polishes/50": offline, "GET /polishes/50": () => (++reads === 2 ? offline() : now()) });
    await screen.press("I bought another");
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    await screen.press("I bought another");
    assert.deepEqual(sent.map((body) => body.quantity), [2], "it had gone through");
    assert.match(screen.text(), /You now have 2 bottles/);
  });

  /** Destash 2 becomes owned 3 by the tap here, and 4 by another device before the app can look. */
  for (const { when, reads } of [{ when: "looked up", reads: [] }, { when: "not looked up either", reads: [2] }]) {
    it(`another bottle whose answer was lost and which another device counted on from, ${when}, is not added twice`, async () => {
      const { screen, sent, become, now } = await scan();
      become({ status: "owned", quantity: 1 });
      await screen.press("Add to collection");
      become({ status: "destash", quantity: 2 });
      let read = 0;
      answerWith({ "PUT /polishes/50": () => (become({ quantity: 4 }), offline()), "GET /polishes/50": () => ((reads as number[]).includes(++read) ? offline() : now()) });
      await screen.press("I bought another");
      if (reads.length > 0) {
        assert.match(screen.text(), /Can't reach SwatchWatch/);
        await screen.press("I bought another");
      }
      assert.match(screen.text(), /This changed somewhere else\. Check the count\./);
      await screen.press("I bought another");
      assert.deepEqual([sent.map((body) => body.quantity), now().quantity], [[3], 4]);
      assert.match(screen.text(), /You now have 4 bottles/);
      answerWith({ "PUT /polishes/50": () => now() });
      await screen.press("I bought another: Brand — Shade 50");
      assert.equal(now().quantity, 5, "the next tap is another bottle");
    });
  }

  it("a plain Add still says which scan it came from", async () => {
    const { screen, sent } = await scan();
    await screen.press("Add to collection");
    assert.deepEqual(sent, [{ status: "owned", quantity: 1, captureId: "cap-1", expected: { status: null } }]);
    assert.match(screen.text(), /Added to your collection/);
  });

  for (const where of ["Wishlist", "Wishlist: Brand — Shade 50"]) {
    it(`${where}: a polish marked for destash stays there, and that is said`, async () => {
      const { screen, sent, become } = await scan();
      become({ status: "destash", quantity: 2 });
      await screen.press(where);
      assert.deepEqual(sent, []);
      assert.match(screen.text(), /Shade 50 is marked for destash now, so nothing was changed\./);
      assert.doesNotMatch(screen.text(), /Added to your wishlist|Wishlisted/);
    });
  }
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
  beforeEach(() => void ((globalThis as { confirm?: unknown }).confirm ??= () => false));
  afterEach(() => mock.restoreAll());

  const saved = { ...mani("5", "2026-10-02", "Shade 1"), wearStats: [] };
  /** With the year once 2026 is over, as the screen says it. */
  const LOGGED = `Logged the mani from ${formatWornOn("2026-10-02")}.`;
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
    assert.ok(screen.text().includes(LOGGED), screen.text());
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

  it("switched off meanwhile: keeps the draft, saves it, and says so before the screen goes", async () => {
    const screen = await open();
    await screen.type("Notes", "chipped on day three");
    await switchFeatures({ maniLog: false });
    assert.equal(screen.valueOf("Notes"), "chipped on day three");
    assert.doesNotMatch(screen.text(), /This isn't available yet/);
    await screen.press("Log mani");
    assert.equal(posts(screen.requests), 1);
    assert.ok(screen.text().includes(LOGGED), screen.text());
    assert.match(screen.text(), /Your mani is saved/);
    assert.doesNotMatch(screen.text(), /This isn't available yet/);
    await screen.press("Done");
    assert.match(screen.text(), /This isn't available yet/);
  });

  it("switched off while the mani is being saved: still confirmed before the screen goes", async () => {
    const slow = later(saved);
    const screen = await open({ "POST /manicures": slow.answer });
    await screen.press("Log mani");
    await switchFeatures({ maniLog: false });
    await slow.arrive();
    assert.match(screen.text(), /Your mani is saved/);
    assert.doesNotMatch(screen.text(), /This isn't available yet/);
  });

  /** What the user was asked, and how they answered. */
  function answerQuestions(yes: boolean): string[] {
    const asked: string[] = [];
    mock.method(globalThis as { confirm: (text: string) => boolean }, "confirm", (text: string) => (asked.push(text), yes));
    return asked;
  }
  const isOpen = (screen: Rendered) => screen.valueOf("Notes") !== undefined;
  /** What swiping the sheet down and Android back come to: the sheet's `onRequestClose` (Escape on the web). */
  const systemClose = async () => {
    await act(async () => void document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
  };
  const ways: [string, (screen: Rendered) => Promise<void>][] = [
    ["Cancel", (screen) => screen.press("Cancel")],
    ["the system's way of closing", systemClose],
  ];

  for (const [name, close] of ways) {
    it(`${name}: an untouched sheet closes without a question, a changed one asks and is kept`, async () => {
      const asked = answerQuestions(false);
      const untouched = await open();
      await close(untouched);
      assert.equal(isOpen(untouched), false);
      assert.deepEqual(asked, []);

      const screen = await open();
      await screen.type("Notes", "my draft");
      await close(screen);
      assert.equal(asked.length, 1);
      assert.match(asked[0], /Discard this mani\?/);
      assert.equal(screen.valueOf("Notes"), "my draft");
    });

    it(`${name}: does nothing while the mani is being saved`, async () => {
      const asked = answerQuestions(true);
      const slow = later(saved);
      const screen = await open({ "POST /manicures": slow.answer });
      await screen.type("Notes", "my draft");
      await screen.press("Log mani");
      await close(screen);
      assert.equal(isOpen(screen), true);
      assert.deepEqual(asked, []);
      await slow.arrive();
      assert.ok(screen.text().includes(LOGGED), screen.text());
    });
  }

  it("discarding closes it, and it opens empty the next time", async () => {
    answerQuestions(true);
    const screen = await open();
    await screen.type("Notes", "my draft");
    await screen.press("Cancel");
    assert.equal(isOpen(screen), false);
    await screen.press("Log a mani");
    assert.equal(screen.valueOf("Notes"), "");
  });

  it("after a save without an answer it says the mani may be in the log, and leaving looks there again", async () => {
    const asked = answerQuestions(true);
    const screen = await open({ "POST /manicures": offline });
    await screen.press("Log mani");
    assert.match(screen.text(), /The mani may already be in your log\. If you try again, it won't be logged twice\./);
    answerWith({ "GET /manicures": { manicures: [mani("5", "2026-10-02", "Everyday Red")], total: 1 } });
    await screen.press("Cancel");
    assert.match(asked[0], /this mani may already be in your log/);
    assert.equal(isOpen(screen), false);
    assert.match(screen.text(), /Everyday Red/);
  });

  it("a refused save does not say that the mani may be in the log", async () => {
    const asked = answerQuestions(true);
    const screen = await open({
      "POST /manicures": refusal(400, { error: "Only polishes you own can be logged as worn." }),
    });
    await screen.press("Log mani");
    assert.match(screen.text(), /Only polishes you own can be logged/);
    assert.doesNotMatch(screen.text(), /may already be in your log/);
    await screen.press("Cancel");
    assert.deepEqual(asked, [], "nothing was changed, so nothing is lost");
  });

  it("closing on a photo that could not be saved asks first", async () => {
    const asked = answerQuestions(false);
    const screen = await open({ "PUT /manicures/5/photo": offline });
    await screen.press("Choose photo");
    await screen.press("Log mani");
    await systemClose();
    assert.match(asked[0], /its photo isn't saved/);
    assert.match(screen.text(), /Try the photo again/);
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
    const screen = await render(inApp(InsightsRoute), { api: { ...BASE, "GET /stats/collection": stats } });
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

describe("the polish screen", () => {
  const open = (item: Polish, more: Api = {}) =>
    render(inApp(PolishDetailScreen), {
      api: { ...BASE, [`GET /polishes/${item.id}`]: item, "GET /manicures": { manicures: [], total: 0 }, "GET /inventory/1/nail-photo": { photo: null }, "GET /polishes?category=color": page([]), ...more },
      params: { id: item.id },
    });

  it("a base coat is never untried, so it is not offered to mark it so", async () => {
    const tried = { inventoryItemId: "1", triedAt: "2026-12-01T00:00:00.000Z", wearCount: 0, isUntried: false };
    const offered = async (item: Polish) => (await open(item)).button("Mark as untried") !== undefined;
    assert.equal(await offered({ ...OWNED[0], ...tried }), true);
    assert.equal(await offered(polish("8", "#FFFFFF", { productCategory: "base_coat", ...tried })), false);
  });

  it("keeps the store link when details are saved: the answer leaves it out", async () => {
    const item = { ...OWNED[0], inventoryItemId: "1", buyUrl: "https://brand.test/p", buyPrice: 12, buyCurrency: "USD" };
    const screen = await open(item, { "PUT /polishes/1": { ...OWNED[0], inventoryItemId: "1", rating: 4 } });
    await screen.press("Edit details");
    await screen.press("4 stars");
    await screen.press("Save");
    assert.match(screen.text(), /Details saved/);
    assert.match(screen.text(), /Buy from Brand/);
  });
});

describe("undoing a mani", () => {
  it("says that the polish still counts as tried, and it can be marked untried", async () => {
    const color = { ...OWNED[0], inventoryItemId: "1", isUntried: true };
    const tried = { ...color, triedAt: "2026-12-27T00:00:00.000Z", wearCount: 0, isUntried: false };
    const stat = { shadeId: "1", wearCount: 1, lastWornAt: "2026-12-27", triedAt: tried.triedAt };
    const screen = await render(inApp(PolishDetailScreen), {
      api: {
        ...BASE,
        "GET /polishes/1": color,
        "GET /manicures": { manicures: [], total: 0 },
        "GET /manicures/5": mani("5", "2026-12-27", "Shade 1"),
        "GET /inventory/1/nail-photo": { photo: null },
        "GET /polishes?category=color": page([]),
        "POST /manicures": { ...mani("5", "2026-12-27", "Shade 1"), wearStats: [stat] },
        "DELETE /manicures/5": { wearStats: [{ ...stat, wearCount: 0, lastWornAt: null }] },
        "PUT /polishes/1": color,
      },
      params: { id: "1" },
    });
    await screen.press("Log today's mani");
    answerWith({ "GET /polishes/1": tried });
    await screen.press("Undo logging today's mani");
    assert.match(screen.text(), /Mani log undone\. This polish still counts as tried\./);
    await screen.press("Mark as untried");
    assert.match(screen.text(), /Marked as untried\./);
    assert.match(screen.text(), /Not worn yet · untried/);
  });
});
