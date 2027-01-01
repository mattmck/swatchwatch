/** Looks against the web's (#1043): the look a mani keeps, the main button, worn facts, names. */
import { answerWith, behindAnotherScreen, clipboard, flags, kept, later, offline, refusal, render, route, settle, signOut, type Api, type Rendered } from "./render";
import { BASE, inApp, mani, OWNED, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { Polish, SavedLook, SavedLookStep } from "swatchwatch-shared";
import LooksRoute from "@/app/(app)/looks";
import ManisRoute from "@/app/(app)/(tabs)/manis";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";
import { deleteManicure } from "@/api/client";

// Looks deals from a random seed: always the same ones here.
beforeEach(() => void mock.method(Math, "random", () => 0));
// Not only the screen: waiting names are kept outside it for as long as somebody is signed in.
afterEach(async () => {
  await signOut();
  mock.restoreAll();
});

const step = (shadeId: string, role: SavedLookStep["role"] = "base", label = "Base"): SavedLookStep =>
  ({ role, label, hex: "#C0392B", source: "owned", shadeId, brand: "Brand", name: `Shade ${shadeId}` });
const saved = (steps: SavedLookStep[], extra: Partial<SavedLook> = {}): SavedLook => ({
  id: `french-modern:${steps.map((s) => s.shadeId ?? "-").join(",")}`,
  templateId: "french-modern",
  name: "French Modern",
  savedAt: "2026-12-01T00:00:00.000Z",
  vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: false },
  steps,
  ...extra,
});
const LOOK = saved([step("1"), step("2", "accent", "Tip")]);
const logged = { ...mani("5", "2026-12-20", "Shade 1"), wearStats: [] };
const api: Api = { ...BASE, "GET /looks": { looks: [LOOK] }, "GET /polishes?": page([]), "GET /polishes?status=owned": page(OWNED), "POST /manicures": logged };
const openSaved = async (more: Api = {}, kept?: Record<string, unknown>): Promise<Rendered> => {
  const screen = await render(inApp(LooksRoute), { api: { ...api, ...more }, saved: kept });
  await screen.press(/^Saved, /);
  return screen;
};

const offers = (screen: Rendered, name: string | RegExp) => screen.button(name) !== undefined;
/** What the first look card says. */
const card = () => document.querySelector('[data-testid="look-card"]')?.textContent ?? "";
/** The brand button of a card is its first one after the ones above it. */
const mainButton = () => {
  const buttons = [...document.querySelectorAll<HTMLElement>('[data-testid="look-card"] [role=button], [data-testid="look-card"] button')].map((b) => b.textContent ?? "");
  const last = buttons.findIndex((text) => text === "Delete" || text === "Save" || text === "Saved ✓");
  return buttons[last - 1] ?? "";
};

describe("a mani keeps its look", () => {
  it("a saved look sends its key and the name it has", async () => {
    const screen = await openSaved({ "GET /looks": { looks: [{ ...LOOK, name: "Office Friday" }] } });
    await screen.press(/^Wear this/);
    assert.match(screen.text(), /Look: Office Friday/);
    await screen.press("Log mani");
    assert.deepEqual(screen.bodies("POST /manicures").map((body) => body.look), [{ key: LOOK.id, name: "Office Friday" }]);
  });

  it("a fresh look sends the key it would be saved under, made of the polishes in it", async () => {
    const screen = await render(inApp(LooksRoute), { api });
    await screen.press(/^Wear this/);
    await screen.press("Log mani");
    const [body] = screen.bodies("POST /manicures") as [{ look: { key: string; name: string }; polishes: { shadeId: string }[] }];
    const inLook = body.look.key.split(":")[1].split(",");
    assert.ok(body.polishes.every((polish) => inLook.includes(polish.shadeId)));
    assert.match(screen.text(), new RegExp(body.look.name));
  });

  it("without any of the look's polishes it is not that look: the line goes, and nothing is sent", async () => {
    const screen = await openSaved({ "GET /polishes?status=owned&search=": page([OWNED[4]]), "GET /polishes?search=": page([OWNED[4]]) });
    await screen.press(/^Wear this/);
    await screen.press("Remove Shade 1");
    assert.match(screen.text(), /Look: French Modern/, "one of them is still in it");
    await screen.press("Remove Shade 2");
    assert.doesNotMatch(screen.text(), /Look: French Modern/);
    await screen.type("Search your polishes to add", "shade 5");
    await settle(350);
    await screen.press("Add Brand Shade 5");
    assert.doesNotMatch(screen.text(), /Look: French Modern/);
    await screen.press("Log mani");
    const [body] = screen.bodies("POST /manicures");
    assert.equal("look" in body, false);
  });

  it("a retry after a lost answer sends the look again, and an edit of the mani it found does not", async () => {
    const screen = await openSaved({ "POST /manicures": offline, "PATCH /manicures/5": logged });
    await screen.press(/^Wear this/);
    await screen.press("Log mani");
    answerWith({ "POST /manicures": { ...logged, alreadyLogged: true } });
    await screen.type("Notes", "with a matte top coat");
    await screen.press("Log mani");
    assert.deepEqual(screen.bodies("POST /manicures").map((body) => body.look), [1, 2].map(() => ({ key: LOOK.id, name: "French Modern" })));
    const [edit] = screen.bodies("PATCH /manicures/5");
    assert.equal("look" in edit, false, "an edit has no look in it");
  });

  it("the log names the look, and says nothing for a mani without one", async () => {
    const manicures = [{ ...mani("1", "2026-10-02", "Red"), look: { key: LOOK.id, name: "Office Friday" } }, mani("2", "2026-10-01", "Blue")];
    const screen = await render(inApp(ManisRoute), { api: { ...BASE, "GET /manicures": { manicures, total: 2 } } });
    assert.equal(screen.text().match(/Look: /g)?.length, 1);
    assert.match(screen.text(), /Look: Office Friday/);
  });
});

describe("the main button is what is possible now", () => {
  const topper = step("90", "topper", "Topper");
  const tip = step("77", "accent", "Tip");
  const cases: [string, SavedLook, { main: RegExp; line: RegExp | null; wear: boolean }][] = [
    ["every polish owned", LOOK, { main: /^Wear this$/, line: null, wear: true }],
    ["only a topper missing", saved([step("1"), step("2", "accent", "Tip"), topper]), { main: /^Wear this$/, line: /You own every color\. Only the topper is missing\./, wear: true }],
    ["a color missing", saved([step("1"), tip]), { main: /^What to add \(1\)$/, line: /You own 1 of 2\. Still to add: tip\./, wear: true }],
    ["the base missing", saved([step("77"), step("2", "accent", "Tip")]), { main: /^What to add \(1\)$/, line: /You own 1 of 2\. Still to add: base\./, wear: false }],
    ["nothing owned", saved([step("77"), step("78", "accent", "Tip")]), { main: /^What to add \(2\)$/, line: /You'd need every polish for this one\./, wear: false }],
  ];
  for (const [what, look, { main, line, wear }] of cases) {
    it(`a saved look, ${what}`, async () => {
      const screen = await openSaved({ "GET /looks": { looks: [look] } });
      assert.match(mainButton(), main);
      if (line) assert.match(card(), line);
      else assert.doesNotMatch(card(), /missing|Still to add|You'd need/);
      assert.equal(offers(screen, /^Wear this/), wear);
    });
  }

  it("the list of a saved look asks for the polishes it needs, and says when that fails", async () => {
    const missing = polish("77", "#FFFFFF", { status: null, name: "Alpine Snow", buyUrl: "https://brand.test/77", buyPrice: 12, buyCurrency: "USD" });
    const screen = await openSaved({ "GET /looks": { looks: [saved([step("1"), tip])] }, "GET /polishes/77": offline, "GET /polishes/77/dupes": { dupeCount: 0, dupes: [] } });
    await screen.press(/^What to add \(1\)/);
    assert.match(screen.text(), /Couldn't check what you still need for this look\./);
    assert.doesNotMatch(screen.text(), /You own everything/);
    answerWith({ "GET /polishes/77": missing, "PUT /polishes/77": { ...missing, status: "wishlist" } });
    await screen.press("Retry");
    assert.match(screen.text(), /Alpine Snow/);
    assert.match(screen.text(), /Subtotal \(brand list prices\): \$12\.00/);
    await screen.press("Add Alpine Snow to wishlist");
    assert.deepEqual(screen.bodies("PUT /polishes/77"), [{ status: "wishlist", expected: { status: null } }]);
    assert.match(screen.text(), /Alpine Snow is on your wishlist\./);
  });

  it("before the collection is known a saved look claims nothing", async () => {
    const screen = await openSaved({ "GET /polishes?status=owned": offline });
    assert.match(screen.text(), /What you need for these looks can't be said until then\./);
    assert.equal(offers(screen, /^Wear this/), false);
    answerWith({ "GET /polishes?status=owned": page(OWNED) });
    await screen.press("Retry");
    assert.ok(offers(screen, /^Wear this/));
  });

  it("a fresh look turns from What to add to Wear this when the last color is added", async () => {
    const colors: string[] = [];
    // A catalog polish of just the color asked for.
    const catalog = (url: URL) => {
      const hex = url.searchParams.get("nearHex")!.split(",")[0];
      if (!colors.includes(hex)) colors.push(hex);
      return page([polish(String(50 + colors.indexOf(hex)), `#${hex}`, { status: null, quantity: 0 })]);
    };
    const screen = await render(inApp(LooksRoute), {
      api: {
        ...api,
        "GET /polishes?": catalog,
        "GET /polishes?status=owned": page([polish("1", "#1D3B90")]),
        "GET /polishes/": (url: URL) => (url.pathname.endsWith("/dupes") ? { dupeCount: 0, dupes: [] } : polish(url.pathname.split("/").at(-1)!, "#1D3B90", { status: null, quantity: 0 })),
        "PUT /polishes/": (url: URL) => polish(url.pathname.split("/").at(-1)!, "#1D3B90"),
      },
    });
    assert.match(mainButton(), /^What to add/);
    for (let left = 4; left > 0 && !/^Wear this/.test(mainButton()); left -= 1) {
      const add = [...document.querySelectorAll('[data-testid="look-card"]')][0].querySelector<HTMLElement>('[aria-label$="to your collection"]');
      await screen.press(add?.getAttribute("aria-label") ?? "nothing to add");
    }
    assert.match(mainButton(), /^Wear this$/);
  });

  it("without a mani log nothing offers to wear; a complete look shows how to do it", async () => {
    const screen = await render(inApp(LooksRoute), { api: { ...api, "GET /config/flags": flags({ maniLog: false }) } });
    assert.equal(offers(screen, /^Wear this/), false);
    assert.ok(offers(screen, /^What to add/) || offers(screen, /^How to do it/));
  });

  it("a step that nothing else owned fits says so instead of offering no Swap in silence", async () => {
    await render(inApp(LooksRoute), { api: { ...api, "GET /polishes?status=owned": page([polish("1", "#1D3B90")]) } });
    assert.match(card(), /Nothing else you own fits here/);
  });
});

describe("a saved look says when it was worn", () => {
  const facts: [number, RegExp][] = [
    [1, /Worn once, on Dec 24, 2026/],
    [2, /Worn twice, last on Dec 24, 2026/],
    [5, /Worn 5 times, last on Dec 24, 2026/],
  ];
  const worn = (count: number) => ({ "GET /looks": { looks: [{ ...LOOK, worn: { count, lastOn: "2026-12-24" } }] } });
  for (const [count, line] of facts) {
    it(`${count}`, async () => {
      await openSaved(worn(count));
      assert.match(card(), line);
      assert.match(card(), /Work · Soft · Saved /);
    });
  }

  it("nothing for one that was not, and nothing while the mani log is off", async () => {
    await openSaved();
    assert.doesNotMatch(card(), /Worn/);
    await openSaved({ ...worn(2), "GET /config/flags": flags({ maniLog: false }) });
    assert.doesNotMatch(card(), /Worn/);
  });

  it("follows a mani logged from it, and one deleted on another screen", async () => {
    const screen = await openSaved();
    await screen.press(/^Wear this/);
    answerWith(worn(1));
    await screen.press("Log mani");
    assert.match(card(), /Worn once, on Dec 24, 2026/);
    answerWith({ "GET /looks": { looks: [LOOK] }, "DELETE /manicures/5": { wearStats: [] } });
    await behindAnotherScreen(() => deleteManicure("5"));
    assert.doesNotMatch(card(), /Worn/);
  });
});

describe("renaming a saved look", () => {
  /** An account that keeps the name it is sent. */
  function account(name = "French Modern") {
    let look: SavedLook = { ...LOOK, name };
    return {
      now: () => look.name,
      api: {
        "GET /looks": () => ({ looks: [look] }),
        "PATCH /looks": (_url: URL, body: unknown) => (look = { ...look, name: (body as { name: string }).name }),
      } satisfies Api,
    };
  }
  const rename = async (screen: Rendered, from: string, to: string) => {
    await screen.press(`Rename ${from}`);
    await screen.type(`Name for ${from}`, to);
    await screen.press("Save name");
  };

  it("sends the name, tidied, with the look's key, and shows it", async () => {
    const { api: looks } = account();
    const screen = await openSaved(looks);
    await rename(screen, "French Modern", "  Office   Friday ");
    assert.deepEqual(screen.bodies("PATCH /looks"), [{ id: LOOK.id, name: "Office Friday" }]);
    assert.match(card(), /Office Friday/);
    assert.match(card(), /French Modern · Work · Soft/, "its own title is still said");
    assert.match(screen.text(), /Now called Office Friday\./);
    assert.equal(document.querySelector("input"), null);
  });

  it("takes 60 characters; empty is the look's own title again; the same name sends nothing", async () => {
    const { api: looks, now } = account("Office Friday");
    const screen = await openSaved(looks);
    await screen.press("Rename Office Friday");
    assert.equal(document.querySelector("input")?.getAttribute("maxlength"), "60");
    await screen.press("Save name");
    assert.equal(screen.bodies("PATCH /looks").length, 0);
    await rename(screen, "Office Friday", " ");
    assert.equal(now(), "French Modern");
  });

  it("one the account did not take is kept, said on the card, and sent again", async () => {
    const { api: looks, now } = account();
    const screen = await openSaved({ ...looks, "PATCH /looks": offline });
    await rename(screen, "French Modern", "Office Friday");
    assert.match(card(), /Office Friday/);
    assert.match(card(), /New name not in your account yet/);
    assert.ok((await kept()).some((key) => key.endsWith(":look-names")));
    await screen.press("Try again to save the name Office Friday");
    assert.match(card(), /New name not in your account yet/, "still no connection");
    answerWith(looks);
    await screen.press("Try again to save the name Office Friday");
    assert.equal(now(), "Office Friday");
    assert.doesNotMatch(card(), /not in your account/);
  });

  it("one kept from last time is sent when the looks are opened, once", async () => {
    const { api: looks, now } = account();
    const screen = await render(inApp(LooksRoute), { api: { ...api, ...looks }, saved: { "look-names": { [LOOK.id]: "Office Friday", "gone:1": "Old" } } });
    assert.equal(now(), "Office Friday");
    await screen.press(/^Saved, /);
    assert.match(card(), /Office Friday/);
    assert.deepEqual(screen.bodies("PATCH /looks"), [{ id: LOOK.id, name: "Office Friday" }], "not for a look the account no longer has");
  });

  it("one that is refused leaves the name it had, with what was typed still there", async () => {
    const screen = await openSaved({ "PATCH /looks": refusal(404, { error: "Look not found" }) });
    await rename(screen, "French Modern", "Office Friday");
    assert.match(screen.text(), /The look wasn't renamed\. Look not found/);
    assert.equal(screen.valueOf("Name for French Modern"), "Office Friday");
    await screen.press("Cancel renaming");
    assert.match(card(), /^French Modern/);
  });

  it("nothing is sent once somebody signed out, and the name is gone from the device", async () => {
    const slow = later({ ...LOOK, name: "First" });
    const screen = await openSaved({ "PATCH /looks": slow.answer });
    await rename(screen, "French Modern", "First");
    await signOut();
    await slow.arrive();
    assert.deepEqual(await kept(), []);
    const { api: looks, now } = account();
    const next = await openSaved(looks);
    assert.equal(next.bodies("PATCH /looks").length, 0);
    assert.equal(now(), "French Modern");
  });

  it("a name still waiting for its turn when the user signs out is never sent", async () => {
    const slow = later({ ...LOOK, name: "First" });
    const second = saved([step("3")], { name: "Other", templateId: "classic-red", id: "classic-red:3" });
    const screen = await openSaved({ "GET /looks": { looks: [LOOK, second] }, "PATCH /looks": slow.answer });
    await rename(screen, "French Modern", "First");
    await rename(screen, "Other", "Second");
    assert.equal(screen.bodies("PATCH /looks").length, 1, "one at a time");
    await signOut();
    await slow.arrive();
    assert.equal(screen.bodies("PATCH /looks").length, 1);
  });

  it("what is shared never has the name: neither the copied text nor what is saved", async () => {
    let sent: SavedLook | null = null;
    // The account has this look under the user's own name, which saving it again keeps.
    const screen = await render(inApp(LooksRoute), { api: { ...api, "POST /looks": (_url: URL, body: unknown) => ((sent = body as SavedLook), { ...sent, name: "For Sam's wedding", savedAt: "2026-12-27T00:00:00.000Z" }) } });
    await screen.press("Save");
    await screen.press("Copy look");
    assert.ok(clipboard[0].startsWith(`${sent!.name} — `));
    assert.doesNotMatch(clipboard[0], /wedding/);
    assert.notEqual(sent!.name, "For Sam's wedding");
    await screen.press(/^Saved, /);
    assert.match(card(), /For Sam's wedding/, "the owner sees it");
  });
});

describe("a look's own name, later", () => {
  const FRIDAY = { ...LOOK, name: "Office Friday" };
  const rename = async (screen: Rendered) => {
    await screen.press("Rename French Modern");
    await screen.type("Name for French Modern", "Office Friday");
    await screen.press("Save name");
  };

  it("is not in the list that is copied to be sent", async () => {
    const mine = saved([step("1"), step("77", "accent", "Tip")], { name: "For Sam's wedding" });
    const screen = await openSaved({ "GET /looks": { looks: [mine] }, "GET /polishes/77": polish("77", "#FFFFFF", { status: null }) });
    await screen.press(/^What to add/);
    await screen.press("Copy list");
    assert.match(clipboard[0], /^Shopping list for French Modern\n/);
    assert.doesNotMatch(clipboard[0], /wedding/);
  });

  it("waits longer than a saved copy lives: a year later it is still sent", async () => {
    const screen = await render(inApp(LooksRoute), {
      api: { ...api, "PATCH /looks": FRIDAY },
      saved: { "look-names": { [LOOK.id]: "Office Friday" } },
      savedAt: Date.now() - 365 * 24 * 60 * 60 * 1000,
    });
    assert.deepEqual(screen.bodies("PATCH /looks"), [{ id: LOOK.id, name: "Office Friday" }]);
  });

  it("a waiting one that the account then refuses is not dropped without a word (#1127)", async () => {
    await openSaved({ "PATCH /looks": refusal(400, { error: "That name is too long" }) }, { "look-names": { [LOOK.id]: "Office Friday" } });
    assert.match(card(), /French Modern/);
    assert.match(card(), /The new name “Office Friday” wasn't saved\. That name is too long/);
    assert.doesNotMatch(card(), /not in your account/);
  });

  it("answered after the screen was left and opened again, it is on the new screen", async () => {
    const slow = later(FRIDAY);
    await rename(await openSaved({ "PATCH /looks": slow.answer }));
    // Left, and opened again: the account's list still has the old name.
    const again = await openSaved({ "PATCH /looks": offline });
    assert.match(card(), /Office Friday/, "while it is on its way");
    await slow.arrive();
    assert.match(card(), /Office Friday/, "and once it is taken");
    assert.doesNotMatch(card(), /not in your account/);
    assert.equal(again.bodies("PATCH /looks").length, 0, "it was not sent twice");
  });
});

describe("Looks with this polish", () => {
  /** A clear red: French Modern and the other soft everyday looks would not choose it by themselves. */
  const red = polish("3", "#C0392B");
  const inEveryLook = () => [...document.querySelectorAll('[data-testid="look-card"]')].map((c) => (c.textContent ?? "").includes("Shade 3"));
  const openWith = (id: string, more: Api = {}) => render(inApp(LooksRoute), { api: { ...api, ...more }, params: { with: id } });

  it("the polish screen leads there, only for a polish that can be in a look, and only while Looks is on", async () => {
    const at = (item: Polish, features = {}) =>
      render(inApp(PolishDetailScreen), {
        api: { ...BASE, "GET /config/flags": flags(features), [`GET /polishes/${item.id}`]: item, "GET /manicures": { manicures: [], total: 0 }, "GET /polishes?category=color": page([]) },
        params: { id: item.id },
      });
    const screen = await at(red);
    await screen.press("Looks with this polish");
    assert.deepEqual(route.visited, [{ pathname: "/looks", params: { with: "3" } }]);
    assert.equal(offers(await at(red, { looks: false }), "Looks with this polish"), false);
    assert.equal(offers(await at(polish("3", "#FFFFFF", { productCategory: "base_coat" })), "Looks with this polish"), false);
  });

  it("puts an owned polish in every look, also once catalog shades arrive, and any polish is one tap away", async () => {
    const screen = await openWith("3");
    assert.match(screen.text(), /Looks with Shade 3 by Brand\./);
    assert.ok(inEveryLook().length > 0 && inEveryLook().every(Boolean));
    await screen.press("Shuffle");
    assert.ok(inEveryLook().length > 0 && inEveryLook().every(Boolean));
    await screen.press("Show looks with any polish");
    assert.doesNotMatch(screen.text(), /Looks with Shade 3/);
    assert.equal(inEveryLook().length, 3);
  });

  it("asks for one the user does not own, and waits for it instead of showing other looks", async () => {
    const slow = later(polish("88", "#C0392B", { status: null, quantity: 0, name: "Shade 3 from the shop" }));
    const screen = await openWith("88", { "GET /polishes/88": slow.answer });
    assert.equal(inEveryLook().length, 0);
    assert.match(screen.text(), /Mixing your looks/);
    assert.doesNotMatch(screen.text(), /No looks yet/);
    await slow.arrive();
    assert.ok(inEveryLook().length > 0 && inEveryLook().every(Boolean));
    await screen.press("Owned only");
    assert.match(screen.text(), /You don't own Shade 3 from the shop by Brand, and Owned only is on\./);
  });

  it("says when the polish could not be loaded, with Retry, and when there is none", async () => {
    const screen = await openWith("88", { "GET /polishes/88": offline });
    assert.match(screen.text(), /Couldn't load the polish these looks are for\./);
    answerWith({ "GET /polishes/88": refusal(404, { error: "Polish not found" }) });
    await screen.press("Retry");
    assert.match(screen.text(), /That polish isn't here any more, so these are looks with any polish\./);
    assert.equal(inEveryLook().length, 3);
  });

  it("an address that is no polish is ignored", async () => {
    const screen = await openWith("abc");
    assert.equal(inEveryLook().length, 3);
    assert.equal(screen.requests.some((r) => r.includes("abc")), false);
  });
});
