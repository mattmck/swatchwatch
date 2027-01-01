/** Adding a polish by hand and from a scan (#1043): what is said is what the API answered. */
import { answerQuestions, answerWith, flags, offline, refusal, render, route, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import type { Polish, PolishCreateRequest } from "swatchwatch-shared";
import RapidAddScreen from "@/app/(app)/(tabs)/add";
import NewPolishRoute from "@/app/(app)/polishes/new";

afterEach(async () => {
  await unmount();
  mock.restoreAll();
});

const TEDDY = { brand: "Mooncat", name: "Teddy Girl" };

/**
 * The API's rule for an add by name (`docs/agents/inventory-and-wear.md`). `fail`: "lost" is saved and
 * nobody hears of it; "offline" never arrives. `listDown`: the owned list cannot be read.
 */
function server(held: Partial<Polish> | null = null) {
  let row: Polish | null = held && polish("40", "#D4A0A0", { ...TEDDY, ...held });
  const fail: ("lost" | "offline" | "refused")[] = [];
  /** `heldAs`: what the API says the add would take, when a test knows better than the names do. */
  const state: { listDown: boolean; heldAs?: "none" | "this" } = { listDown: false };
  const create = (_url: URL, sent: unknown) => {
    const how = fail.shift();
    if (how === "offline") offline();
    if (how === "refused") return refusal(400, { error: "notes are too long" })();
    const body = sent as PolishCreateRequest;
    const bottles = body.addBottle ? 1 : (body.quantity ?? 1);
    const before = row;
    const again = before?.status === "owned";
    const adds = again && body.status === "owned" && !body.retry;
    row = again
      ? { ...before, quantity: adds ? before.quantity! + bottles : before.quantity }
      : { ...(before ?? polish("41", body.vendorHex ?? "#D4A0A0", { brand: body.brand, name: body.name, ownSubmitted: true })), status: body.status, quantity: body.status === "owned" ? bottles : 0 };
    if (how === "lost") offline();
    return { ...row, saved: { as: before ? "catalog" : "private", alreadyHeld: before !== null, ...(adds ? { anotherBottle: true } : {}), ...(before?.status && before.status !== row!.status ? { movedFrom: before.status } : {}) } };
  };
  const api: Api = {
    ...BASE,
    "GET /reference/finishes": { finishTypes: [] },
    "GET /polishes?status=owned": () => (state.listDown ? offline() : page(row?.status === "owned" ? [row] : [])),
    "GET /polishes-held": (url: URL) => {
      if (state.listDown) offline();
      const named = url.searchParams.get("brand")?.toLowerCase() === row?.brand.toLowerCase() && url.searchParams.get("name")?.toLowerCase() === row?.name.toLowerCase();
      return { polish: state.heldAs === "this" || (named && state.heldAs !== "none") ? row : null };
    },
    "POST /polishes": create,
  };
  return { api, fail, state, now: () => row };
}

const fill = async (screen: Rendered, { brand, name } = TEDDY) => {
  await screen.type("Brand", brand);
  await screen.type("Shade name", name);
};
const open = async (api: Api) => {
  const screen = await render(inApp(NewPolishRoute), { api });
  await fill(screen);
  return screen;
};
const posts = (screen: Rendered) => screen.bodies("POST /polishes");

describe("adding by hand", () => {
  it("a new polish: says that it is the user's own, and leads to it, to another one, or back", async () => {
    const { api } = server();
    const screen = await open(api);
    await screen.press("Add to collection");
    assert.match(screen.text(), /Saved as your own polish/);
    assert.match(screen.text(), /Mooncat Teddy Girl is in your collection\./);
    assert.doesNotMatch(screen.text(), /now have/);
    await screen.press("View polish");
    assert.deepEqual(route.visited, [{ pathname: "/polishes/[id]", params: { id: "41" } }]);
    await screen.press("Add another polish");
    assert.equal(screen.valueOf("Brand"), "");
  });

  it("one that is owned: another bottle is offered, and said only once it was added", async () => {
    const asked = answerQuestions(true);
    const { api, now } = server({ quantity: 3 });
    const screen = await open(api);
    await screen.press("Add to collection");
    assert.match(asked[0], /Mooncat Teddy Girl is already in your collection\. .*\n\nAdd another bottle\?/);
    assert.equal(now()?.quantity, 4);
    assert.match(screen.text(), /Another bottle added/);
    assert.match(screen.text(), /You now have 4 bottles\. What you had written on it was kept\./);
  });

  it("owned under the brand's other name: the API knows, and another bottle is offered (#1127)", async () => {
    const asked = answerQuestions(false);
    const { api, state } = server({ quantity: 1 });
    state.heldAs = "this";
    const screen = await render(inApp(NewPolishRoute), { api });
    await fill(screen, { ...TEDDY, brand: "Mooncat Lacquer" });
    await screen.press("Add to collection");
    assert.match(asked[0], /Mooncat Teddy Girl is already in your collection/);
  });

  it("the same name that the add would not take (another finish, two of them): no bottle is offered (#1127)", async () => {
    const asked = answerQuestions(false);
    const { api, state } = server({ quantity: 1 });
    state.heldAs = "none";
    const screen = await open(api);
    await screen.press("Add to collection");
    assert.deepEqual(asked, []);
    assert.equal(posts(screen).length, 1);
  });

  it("one that is owned: its own screen instead, or nothing", async () => {
    const asked = answerQuestions(false, true, false);
    const { api, now } = server({ quantity: 3 });
    const screen = await open(api);
    await screen.press("Add to collection");
    assert.match(asked[1], /Open it\?/);
    assert.deepEqual(route.visited, [{ pathname: "/polishes/[id]", params: { id: "40" } }]);
    await screen.press("Add to collection");
    assert.deepEqual([posts(screen).length, now()?.quantity], [0, 3]);
  });

  it("owned, but the list could not be read: the bottle the API added is said", async () => {
    const { api, state } = server({ quantity: 1 });
    state.listDown = true;
    const screen = await open(api);
    await screen.press("Add to collection");
    assert.match(screen.text(), /You now have 2 bottles/);
  });

  it("owned and added to the wishlist, with the list unread: says that it was not moved", async () => {
    const { api, state, now } = server({ quantity: 2 });
    state.listDown = true;
    const screen = await open(api);
    await screen.press("Wishlist");
    await screen.press("Add to wishlist");
    assert.equal(now()?.status, "owned");
    assert.match(screen.text(), /Already in your collection/);
    assert.match(screen.text(), /stays in your collection with 2 bottles: it was not moved to your wishlist, and no bottle was added\./);
  });

  it("owned and meant for the wishlist: no bottle is offered", async () => {
    const asked = answerQuestions(false);
    const { api } = server({ quantity: 2 });
    const screen = await open(api);
    await screen.press("Wishlist");
    await screen.press("Add to wishlist");
    assert.equal(asked.length, 1);
    assert.match(asked[0], /Open it to move it to another list\./);
  });

  for (const [from, title] of [["wishlist", "wishlist"], ["archived", "archive"], ["destash", "destash list"]] as const) {
    it(`from the ${title} to the collection: says from where it was moved, and its bottle is not "another"`, async () => {
      const { api } = server({ status: from, quantity: 0 });
      const screen = await open(api);
      await screen.press("Add to collection");
      assert.match(screen.text(), new RegExp(`Moved from your ${title}`));
      assert.match(screen.text(), /Mooncat Teddy Girl is in your collection\. You have 1 bottle of it\./);
      assert.doesNotMatch(screen.text(), /nother bottle|Nothing was added|one of your lists/);
    });
  }

  it("from the archive to the wishlist: moved, and no bottles are claimed", async () => {
    const { api } = server({ status: "archived", quantity: 2 });
    const screen = await open(api);
    await screen.press("Wishlist");
    await screen.press("Add to wishlist");
    assert.match(screen.text(), /Moved from your archive/);
    assert.match(screen.text(), /Mooncat Teddy Girl is on your wishlist\./);
    assert.doesNotMatch(screen.text(), /You have/);
  });

  it("on the wishlist already: not moved, nothing added twice", async () => {
    const { api } = server({ status: "wishlist", quantity: 0 });
    const screen = await open(api);
    await screen.press("Wishlist");
    await screen.press("Add to wishlist");
    assert.match(screen.text(), /You had this polish already/);
    assert.doesNotMatch(screen.text(), /Moved/);
  });

  describe("again, after an answer that was lost", () => {
    it("is one bottle, also when the owned list cannot be read", async () => {
      const { api, fail, state, now } = server();
      state.listDown = true;
      fail.push("lost");
      const screen = await open(api);
      await screen.press("Add to collection");
      assert.match(screen.text(), /Can't reach SwatchWatch.*It may be saved already\. If you try again, it won't be added twice\./);
      await screen.press("Add to collection");
      assert.deepEqual(posts(screen).map((body) => body.retry), [undefined, true]);
      assert.equal(now()?.quantity, 1);
      assert.match(screen.text(), /is in your collection with 1 bottle\. An earlier try may have saved it, so this one added nothing twice\./);
      assert.doesNotMatch(screen.text(), /now have|Another bottle/);
    });

    it("does not ask about the polish the first try saved", async () => {
      const asked = answerQuestions(false);
      const { api, fail } = server();
      fail.push("lost");
      const screen = await open(api);
      await screen.press("Add to collection");
      await screen.press("Add to collection");
      assert.deepEqual(asked, []);
      assert.match(screen.text(), /is in your collection with 1 bottle/);
    });

    it("one that never arrived is saved by the second try", async () => {
      const { api, fail, now } = server();
      fail.push("offline");
      const screen = await open(api);
      await screen.press("Add to collection");
      await screen.press("Add to collection");
      assert.equal(now()?.quantity, 1);
      assert.match(screen.text(), /Saved as your own polish/);
    });

    it("another name is another polish, and the first name stays a repeat", async () => {
      const { api, fail } = server();
      fail.push("offline", "offline");
      const screen = await open(api);
      await screen.press("Add to collection");
      await screen.type("Shade name", "Lullaby");
      await screen.press("Add to collection");
      await screen.type("Shade name", "teddy  girl");
      await screen.press("Add to collection");
      assert.deepEqual(posts(screen).map((body) => body.retry), [undefined, undefined, true]);
    });

    it("a refusal is no lost answer", async () => {
      const { api, fail } = server();
      fail.push("refused");
      const screen = await open(api);
      await screen.press("Add to collection");
      assert.match(screen.text(), /notes are too long/);
      assert.doesNotMatch(screen.text(), /may be saved/);
      await screen.press("Add to collection");
      assert.deepEqual(posts(screen).map((body) => body.retry), [undefined, undefined]);
    });
  });
});

describe("a scan finished by hand, tried again under a corrected name", () => {
  const CAPTURE = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
  const typo = polish("41", "#D4A0A0", { brand: "Mooncat", name: "Tedy Girl", ownSubmitted: true });
  async function correct(second: unknown) {
    const screen = await render(inApp(NewPolishRoute), {
      api: { ...BASE, "GET /reference/finishes": { finishTypes: [] }, "GET /polishes?status=owned": page([]), "POST /polishes": offline },
      params: { capture: CAPTURE, brand: "Mooncat", name: "Tedy Girl" },
    });
    await screen.press("Add to collection");
    await screen.type("Shade name", "Teddy Girl");
    answerWith({ "POST /polishes": second });
    await screen.press("Add to collection");
    assert.deepEqual(posts(screen).map((body) => [body.name, body.retry]), [["Tedy Girl", undefined], ["Teddy Girl", undefined]]);
    return screen;
  }

  it("the first try was saved: says under which name, and that the new one was not", async () => {
    const screen = await correct({ ...typo, saved: { as: "private", alreadyHeld: true } });
    assert.match(screen.text(), /Saved earlier/);
    assert.match(screen.text(), /this scan is saved as Mooncat Tedy Girl\. What you changed since was not saved\. Open the polish to edit it\./);
    assert.doesNotMatch(screen.text(), /Added to your collection|one of your lists/);
  });

  it("the first try never arrived: the corrected polish is saved like any other", async () => {
    const wished = await correct({ ...typo, name: "Teddy Girl", ownSubmitted: false, saved: { as: "catalog", alreadyHeld: true, movedFrom: "wishlist" } });
    assert.match(wished.text(), /Moved from your wishlist/);
    const fresh = await correct({ ...typo, name: "Teddy Girl", saved: { as: "private", alreadyHeld: false } });
    assert.match(fresh.text(), /Saved as your own polish/);
  });
});

describe("the create card of a scan, for a bottle the catalog has by that name", () => {
  const suggestedShade = { brandName: TEDDY.brand, brandSource: "typed", shadeName: TEDDY.name, hex: null, finish: null, gtin: null };
  async function card(api: Api) {
    const screen = await render(inApp(RapidAddScreen), {
      api: {
        ...api,
        "GET /config/flags": { ...flags(), flags: { bottleCapture: true } },
        "POST /capture/start": { captureId: "cap-1", status: "processing" },
        "POST /capture/cap-1/check": { captureId: "cap-1", status: "processing", outcome: "unmatched", confidence: 0, match: null, candidates: [], suggestedShade },
      },
    });
    await screen.press("Know the name? Add hints");
    await screen.type("Shade hint", TEDDY.name);
    await screen.press("Check my collection");
    assert.match(screen.text(), /Add it as new/);
    return screen;
  }

  it("owned: another bottle, and how many there are now", async () => {
    const { api } = server({ quantity: 3 });
    const screen = await card(api);
    await screen.press("Add to collection");
    assert.match(screen.text(), /Another bottle added/);
    assert.match(screen.text(), /You now have 4 bottles\./);
  });

  it("owned, and ♡ tapped: it stays, and that is said", async () => {
    const { api, now } = server({ quantity: 3 });
    const screen = await card(api);
    await screen.press("Wishlist");
    assert.deepEqual([now()?.status, now()?.quantity], ["owned", 3]);
    assert.match(screen.text(), /You have 3 bottles\. Nothing was added, and it was not moved to your wishlist\./);
    assert.doesNotMatch(screen.text(), /Added to your/);
  });

  it("on the wishlist: says that it was moved from there", async () => {
    const { api } = server({ status: "wishlist", quantity: 0 });
    const screen = await card(api);
    await screen.press("Add to collection");
    assert.match(screen.text(), /Moved from your wishlist/);
    assert.doesNotMatch(screen.text(), /Added to your collection/);
  });

  describe("tried again under a corrected name, after an answer that was lost", () => {
    const first = polish("41", "#D4A0A0", { ...TEDDY, ownSubmitted: true });
    async function correct(second: unknown, button = "Add to collection") {
      const screen = await card({ ...server().api, "POST /polishes": offline });
      await screen.press("Add to collection");
      assert.match(screen.text(), /It may be saved already\. If you try again, it won't be added twice\./);
      await screen.type("Shade name", "Teddy Bear");
      answerWith({ "POST /polishes": second });
      await screen.press(button);
      assert.deepEqual(posts(screen).map((body) => body.name), ["Teddy Girl", "Teddy Bear"]);
      return screen;
    }

    for (const button of ["Add to collection", "Wishlist"]) {
      it(`${button}: the first try was saved, so it says under which name and that the new one was not`, async () => {
        const screen = await correct({ ...first, saved: { as: "private", alreadyHeld: true } }, button);
        assert.match(screen.text(), /Saved earlier/);
        assert.match(screen.text(), /this scan is saved as Mooncat Teddy Girl\. What you changed since was not saved\. Open the polish to edit it\./);
        assert.doesNotMatch(screen.text(), /Added to your|Nothing was added/);
        await screen.press("View polish");
        assert.deepEqual(route.visited, [{ pathname: "/polishes/[id]", params: { id: "41" } }]);
      });
    }

    it("the first try never arrived: the corrected polish was added", async () => {
      const screen = await correct({ ...first, name: "Teddy Bear", saved: { as: "private", alreadyHeld: false } });
      assert.match(screen.text(), /Added to your collection/);
      assert.doesNotMatch(screen.text(), /Saved earlier/);
    });

    it("the correction was lost too: still said, when it is sent again", async () => {
      const screen = await card({ ...server().api, "POST /polishes": offline });
      await screen.press("Add to collection");
      await screen.type("Shade name", "Teddy Bear");
      await screen.press("Add to collection");
      answerWith({ "POST /polishes": { ...first, saved: { as: "private", alreadyHeld: true } } });
      await screen.press("Add to collection");
      assert.match(screen.text(), /this scan is saved as Mooncat Teddy Girl\./);
    });

    it("the same name again is no correction", async () => {
      const screen = await card({ ...server().api, "POST /polishes": offline });
      await screen.press("Add to collection");
      answerWith({ "POST /polishes": { ...first, name: "Teddy Girl!", saved: { as: "catalog", alreadyHeld: true } } });
      await screen.press("Add to collection");
      assert.match(screen.text(), /Added to your collection/);
      assert.doesNotMatch(screen.text(), /Saved earlier/);
    });

    it("the next scan knows nothing of it", async () => {
      const screen = await card({ ...server().api, "POST /polishes": offline });
      await screen.press("Add to collection");
      await screen.press("Scan next");
      await screen.type("Shade hint", "Lullaby");
      answerWith({ "POST /polishes": { ...first, saved: { as: "catalog", alreadyHeld: true, movedFrom: "wishlist" } } });
      await screen.press("Check my collection");
      await screen.type("Shade name", "Lullaby");
      await screen.press("Add to collection");
      assert.doesNotMatch(screen.text(), /Saved earlier/);
    });
  });

  it("new: its first bottle is not \"another\"", async () => {
    const { api } = server();
    const screen = await card(api);
    await screen.press("Add to collection");
    assert.match(screen.text(), /Added to your collection/);
    assert.doesNotMatch(screen.text(), /You (now )?have/);
  });
});
