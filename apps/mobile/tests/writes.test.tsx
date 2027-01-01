/** The polish screen's own writes (#1043): the bottle count on "Edit details", and taking a polish off the wishlist. */
import { answerQuestions, answerWith, offline, refusal, render, unmount, type Api, type Rendered } from "./render";
import { collectionOf, inApp } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { act } from "react";
import type { Polish } from "swatchwatch-shared";
import { updatePolish } from "@/api/client";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(async () => {
  await unmount();
  mock.restoreAll();
});

const open = collectionOf;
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
  it("150 bottles stay 150 when the rating is changed, and only the rating goes", async () => {
    const { api, now } = open({ quantity: 150, notes: "x".repeat(5000), purchasePrice: 10 });
    const screen = await start(api);
    await screen.press("4 stars");
    await screen.press("Save");
    const [{ expected: _expected, ...sent }] = screen.bodies("PUT /polishes/1");
    assert.deepEqual(sent, { brand: "Brand", name: "Shade 1", rating: 4 });
    assert.deepEqual([now().quantity, now().rating], [150, 4]);
    assert.match(screen.text(), /Details saved\./);
  });

  it("is saved when nobody changed it meanwhile", async () => {
    const { api, now } = open({});
    const screen = await start(api);
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.equal(now().quantity, 3);
    assert.match(screen.text(), /Details saved\./);
  });

  it("nor does a count in Destash: the sheet says how many there are, shows them, and the next Save leaves them", async () => {
    const { api, now, become } = open({ status: "destash", quantity: 2 });
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await screen.press("One more bottle");
    become({ quantity: 5 });
    await screen.press("Save");
    assert.match(screen.text(), /You have 5 bottles in Destash now: it was changed somewhere else, so nothing was saved\. Check the number/);
    assert.doesNotMatch(screen.text(), /is marked for destash now/);
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().status, now().quantity, now().notes], [[undefined], "destash", 5, "two coats"]);
  });

  it("does not replace a count set on another device: the notes stay, and the box shows how many there are", async () => {
    const { api, now, become } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await screen.press("One more bottle");
    become({ quantity: 5 });
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().quantity], [[], 5]);
    assert.match(screen.text(), /You have 5 bottles now: it was changed somewhere else, so nothing was saved\./);
    assert.equal(screen.valueOf("Notes"), "two coats");
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.deepEqual([puts(screen), now().quantity], [[6], 6], "typed over the number there is, it is meant");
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

  it("notes that never got there are kept in the sheet, also when another device rated the polish meanwhile", async () => {
    const { api, now, become } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    answerWith({ "PUT /polishes/1": () => (become({ rating: 4 }), offline()) });
    await screen.press("Save");
    assert.equal(now().notes, undefined);
    assert.doesNotMatch(screen.text(), /Details saved/);
    assert.match(document.querySelector('[data-testid="edit-failure"]')?.textContent ?? "", /Can't reach SwatchWatch/);
    assert.equal(screen.valueOf("Notes"), "two coats");
  });

  it("notes that got there without an answer are saved", async () => {
    const { api, now } = open({});
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    const write = api["PUT /polishes/1"] as (url: URL, body: unknown) => unknown;
    answerWith({ "PUT /polishes/1": (url: URL, body: unknown) => (write(url, body), offline()) });
    await screen.press("Save");
    assert.equal(now().notes, "two coats");
    assert.match(screen.text(), /Details saved\./);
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

describe("a currency in the price on Edit details (#1132)", () => {
  const sent = (screen: Rendered) => {
    const { purchasePrice, purchaseCurrency } = screen.bodies("PUT /polishes/1").at(-1)!;
    return [purchasePrice, purchaseCurrency];
  };

  it("replaces the one the sheet only offered, and says so", async () => {
    const screen = await start(open({}).api);
    await screen.type("Price paid", "€9");
    assert.match(screen.text(), /EUR, from the price you typed\./);
    await screen.press("Save");
    assert.deepEqual(sent(screen), [9, "EUR"]);
  });

  it("shows a currency that is not among the choices", async () => {
    const screen = await start(open({}).api);
    await screen.type("Price paid", "40 ILS");
    assert.ok(screen.button("ILS"));
    await screen.press("Save");
    assert.deepEqual(sent(screen), [40, "ILS"]);
  });

  it("gives the offered one back when the price turns to a $", async () => {
    const screen = await start(open({}).api);
    await screen.type("Price paid", "€9");
    await screen.type("Price paid", "$9");
    assert.doesNotMatch(screen.text(), /from the price you typed/);
    await screen.press("Save");
    assert.deepEqual(sent(screen), [9, "USD"]);
  });

  it("knows after a save that failed whether the currency was tapped", async () => {
    const failing = () => ({ ...open({}).api, "PUT /polishes/1": refusal(500, { error: "Nope" }) });
    // Only offered, or taken from the price: the reopened sheet still follows the price.
    for (const first of ["9", "£9"]) {
      const offered = await start(failing());
      await offered.type("Price paid", first);
      await offered.press("Save");
      await offered.type("Price paid", "€9");
      assert.match(offered.text(), /EUR, from the price you typed\./, first);
      await unmount();
    }
    // Tapped, also when it is the one that was offered: it stays.
    for (const code of ["USD", "GBP"]) {
      const tapped = await start(failing());
      await tapped.press(code);
      await tapped.type("Price paid", "9");
      await tapped.press("Save");
      await tapped.type("Price paid", "€9");
      assert.match(tapped.text(), new RegExp(`The price says EUR, but this stays ${code} unless you change it\\.`));
      await unmount();
    }
  });

  it("leaves one that was saved or tapped, and says so", async () => {
    const NOTE = /The price says EUR, but this stays GBP unless you change it\./;
    const saved = await start(open({ purchasePrice: 5, purchaseCurrency: "GBP" }).api);
    await saved.type("Price paid", "€9");
    assert.match(saved.text(), NOTE);
    await saved.press("Save");
    assert.deepEqual(sent(saved), [9, "GBP"]);
    await unmount();

    const tapped = await start(open({}).api);
    await tapped.press("GBP");
    await tapped.type("Price paid", "€9");
    assert.match(tapped.text(), NOTE);
    await tapped.press("Save");
    assert.deepEqual(sent(tapped), [9, "GBP"]);
  });
});

describe("the status on Edit details", () => {
  const NOTE = /This polish held no bottles\. Starting at 1; change it if you have more\./;

  it("from the archive to the collection: starts at one bottle, says so, and saves what is shown", async () => {
    const { api, now } = open({ status: "archived", quantity: 3 });
    const screen = await start(api);
    assert.equal(screen.button("One more bottle") === undefined, true, "archived holds no bottles");
    await screen.press("Owned");
    assert.match(screen.text(), NOTE);
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity], ["owned", 1]);
    assert.match(screen.text(), /Details saved\. In your collection, 1 bottle\./);
  });

  it("the very count it kept, typed, is saved as typed", async () => {
    const { api, now } = open({ status: "wishlist", quantity: 2 });
    const screen = await start(api);
    await screen.press("Owned");
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity], ["owned", 2]);
    assert.equal(screen.bodies("PUT /polishes/1")[0].quantityTyped, true);
  });

  it("from Destash to the collection keeps its bottles, without the note", async () => {
    const { api, now } = open({ status: "destash", quantity: 3 });
    const screen = await start(api);
    await screen.press("Owned");
    assert.doesNotMatch(screen.text(), NOTE);
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity], ["owned", 3]);
  });

  it("does not offer the wishlist for an owned polish, as its buttons do not", async () => {
    const screen = await start(open({}).api);
    assert.ok(screen.button("Archived"));
    assert.equal(screen.button("Wishlist") === undefined, true);
  });

  it("bought elsewhere while Rebuy was chosen here: it is not moved, now or on the next Save", async () => {
    const { api, now, become } = open({ status: "archived", quantity: 0 });
    const screen = await start(api);
    await screen.press("Wishlist");
    become({ status: "owned", quantity: 2 });
    await screen.press("Save");
    assert.match(screen.text(), /You have 2 bottles now: it was changed somewhere else, so nothing was saved\./);
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity, puts(screen).length], ["owned", 2, 0]);
  });

  it("bought elsewhere while the sheet is open: the draft goes on from that, and a note does not take it back to the wishlist", async () => {
    const { api, now } = open({ status: "wishlist", quantity: 0, rating: 2 });
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    await act(async () => void (await updatePolish("1", { status: "owned", quantity: 2, rating: 5 })));
    assert.ok(screen.button("One more bottle"), "the sheet shows it as owned");
    assert.match(screen.text(), /You have 2 bottles now: it was changed somewhere else/);
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity, now().notes, now().rating], ["owned", 2, "two coats", 5]);
    assert.deepEqual(screen.bodies("PUT /polishes/1").map((body) => [body.status, body.rating]).at(-1), [undefined, undefined]);
  });

  it("changed under every try: the draft is over the polish as it is, not as it was", async () => {
    const { api, now, meanwhile } = open({ quantity: 2 });
    const screen = await start(api);
    await screen.type("Notes", "two coats");
    meanwhile({ quantity: 3 }, { quantity: 4 }, { quantity: 5 });
    await screen.press("Save");
    assert.match(screen.text(), /is being changed somewhere else/);
    await screen.press("Cancel");
    assert.equal(now().quantity, 5);
    assert.match(screen.text(), /5 bottles/);
  });

  it("saved without an answer: the next Save goes on from it", async () => {
    const { api, now } = open({ status: "archived", quantity: 3 });
    const screen = await start(api);
    await screen.press("Owned");
    losesAnswers(api, now);
    await screen.press("Save");
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    answerWith(api);
    await screen.press("One more bottle");
    await screen.press("Save");
    assert.deepEqual([now().status, now().quantity], ["owned", 2]);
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
    assert.match(screen.text(), /In your collection, 1 bottle\./, "says what was saved");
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

describe("a change made elsewhere between the read and the write", () => {
  const show = (server: ReturnType<typeof open>) => render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });

  it("Add to wishlist on a polish bought meanwhile: refused, not sent again, and the page shows what is there", async () => {
    const server = open({ status: null, quantity: 0 });
    const screen = await show(server);
    server.meanwhile({ status: "owned", quantity: 3 });
    await screen.press("Add to wishlist");
    assert.deepEqual([server.now().status, server.now().quantity], ["owned", 3]);
    assert.equal(screen.bodies("PUT /polishes/1").length, 1);
    assert.match(screen.text(), /Shade 1 is already in your collection, so nothing was changed\./);
    assert.match(screen.text(), /3 bottles/);
    assert.ok(screen.button("Destash"));
  });

  it("Destash on a polish whose count was changed meanwhile: done again from the new count, which is kept", async () => {
    const server = open({ quantity: 2 });
    const screen = await show(server);
    server.meanwhile({ quantity: 5 });
    await screen.press("Destash");
    assert.deepEqual([server.now().status, server.now().quantity], ["destash", 5]);
    assert.deepEqual(screen.bodies("PUT /polishes/1").map(({ quantity, expected }) => [quantity, (expected as Polish).quantity]), [[2, 2], [5, 5]]);
  });

  it("a polish that changes under every try: nothing is written, the page says so and shows it as it is", async () => {
    const server = open({ quantity: 2 });
    const screen = await show(server);
    server.meanwhile({ quantity: 3 }, { quantity: 4 }, { quantity: 5 });
    await screen.press("Destash");
    assert.deepEqual([server.now().status, server.now().quantity, screen.bodies("PUT /polishes/1").length], ["owned", 5, 3]);
    assert.match(screen.text(), /Shade 1 is being changed somewhere else, so nothing was changed here\. Try again\./);
    assert.match(screen.text(), /5 bottles/);
  });

  it("the API says that it was changed, and not to what: said as a failure, and not sent again", async () => {
    const server = open({ quantity: 2 });
    const screen = await show({ ...server, api: { ...server.api, "PUT /polishes/1": refusal(409, { error: "This polish was changed somewhere else, so nothing was changed.", code: "polish_changed" }) } });
    await screen.press("Destash");
    assert.equal(screen.bodies("PUT /polishes/1").length, 1);
    assert.match(screen.text(), /This polish was changed somewhere else, so nothing was changed\./);
    assert.match(screen.text(), /2 bottles/);
  });

  it("a count typed on Edit details is not written over one set meanwhile", async () => {
    const server = open({});
    const screen = await start(server.api);
    await screen.press("One more bottle");
    server.meanwhile({ quantity: 5 });
    await screen.press("Save");
    assert.equal(server.now().quantity, 5);
    assert.match(screen.text(), /You have 5 bottles now: it was changed somewhere else, so nothing was saved\./);
  });

  it("notes typed on Edit details are saved all the same, and the count set meanwhile stays", async () => {
    const server = open({});
    const screen = await start(server.api);
    await screen.type("Notes", "two coats");
    server.meanwhile({ quantity: 5 });
    await screen.press("Save");
    assert.deepEqual([server.now().quantity, server.now().notes], [5, "two coats"]);
    assert.match(screen.text(), /Details saved\./);
    assert.match(screen.text(), /5 bottles/);
  });
});

describe("Remove from wishlist", () => {
  const BARE = { status: "wishlist", quantity: 0 } as const;
  const deletes = (screen: Rendered) => screen.bodies("DELETE /polishes/1").map(({ expected: _expected, ...how }) => how);
  async function removal(first: Partial<Polish>, { answers = [false], prepare, ...options }: { answers?: boolean[]; prepare?: (server: ReturnType<typeof open>) => void } & Parameters<typeof open>[1] = {}) {
    const asked = answerQuestions(...answers);
    const server = open({ ...BARE, ...first }, options);
    const screen = await render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });
    prepare?.(server);
    await screen.press("Remove from wishlist");
    return { ...server, screen, asked };
  }

  it("owned, wished for, ♡ off: back in the collection with its bottles, and the page says so", async () => {
    // The app has no button from the collection to the wishlist: that was the web.
    const { now, screen, asked } = await removal({ quantity: 3, notes: "Wedding polish", rating: 5 }, { from: { status: "owned", quantity: 3 } });
    assert.deepEqual([now().status, now().quantity, now().notes, now().rating], ["owned", 3, "Wedding polish", 5]);
    assert.match(screen.text(), /Back in your collection, 3 bottles\. Shade 1 is off your wishlist, with everything on it\./);
    assert.deepEqual([asked, deletes(screen), screen.bodies("PUT /polishes/1")], [[], [{ offWishlist: true }], []]);
    assert.ok(screen.button("Archive (used up)"));
  });

  it("one that was marked for destash goes back there", async () => {
    const { now, screen } = await removal({}, { from: { status: "destash", quantity: 1 } });
    assert.deepEqual([now().status, now().quantity], ["destash", 1]);
    assert.match(screen.text(), /Back in Destash, 1 bottle\./);
  });

  it("archived with no bottles and nothing written on it, wished for on another device: back in the archive", async () => {
    const { now, screen, asked } = await removal({}, { from: { status: "archived", quantity: 0 } });
    assert.equal(now().status, "archived");
    assert.deepEqual(asked, []);
    assert.match(screen.text(), /Back in your archive\. Shade 1 is off your wishlist/);
    assert.ok(screen.button("Own it again"));
  });

  it("a slip on Rebuy is undone", async () => {
    const { api, now } = open({ status: "archived", quantity: 0 });
    const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
    await screen.press("Rebuy (wishlist)");
    assert.equal(now().status, "wishlist");
    await screen.press("Remove from wishlist");
    assert.equal(now().status, "archived");
  });

  it("a bare one goes without a question", async () => {
    const { asked, now, screen } = await removal({});
    assert.deepEqual([asked, now().status], [[], null]);
    assert.match(screen.text(), /Removed from your wishlist\./);
    assert.ok(screen.button("Add to wishlist"));
  });

  it("a kept count or a wear is no proof that it was archived: the API decides", async () => {
    const { asked, now, screen } = await removal({ quantity: 3, wearCount: 2, lastWornAt: "2026-05-01" }, { answers: [true] });
    assert.match(asked[0], /Your mani log keeps the times you wore it\./);
    assert.equal(now().status, null);
    assert.deepEqual(screen.bodies("PUT /polishes/1"), []);
  });

  const DETAILS: [string, Partial<Polish>][] = [
    ["rating for it is", { rating: 5 }],
    ["notes for it are", { notes: "Wedding polish" }],
    ["tags for it are", { tags: ["fave"] }],
    ["size for it is", { size: "15 ml" }],
    ["price for it is", { purchasePrice: 0 }],
    ["purchase date for it is", { purchaseDate: "2026-01-02" }],
    ["tried date for it is", { triedAt: "2026-01-02T00:00:00.000Z" }],
  ];
  for (const [words, detail] of DETAILS) {
    it(`"Your ${words} deleted for good": asked, and "no" deletes nothing`, async () => {
      const { asked, now, screen } = await removal(detail);
      assert.deepEqual(asked, [`Take Brand Shade 1 off your wishlist?\n\nYour ${words} deleted for good.`]);
      assert.equal(now().status, "wishlist");
      assert.deepEqual(deletes(screen), [{ offWishlist: true }]);
      assert.doesNotMatch(screen.text(), /Removed from|Couldn't/);
    });
  }

  it("only a nail photo, which this screen does not show for a wishlist polish: named, and gone after a yes", async () => {
    const { asked, now, screen } = await removal({}, { photo: true, answers: [true] });
    assert.deepEqual(asked, ["Take Brand Shade 1 off your wishlist?\n\nYour nail photo for it is deleted for good."]);
    assert.deepEqual(deletes(screen), [{ offWishlist: true }, { offWishlist: true, confirmed: true }]);
    assert.equal(now().status, null);
  });

  /** Something happens while the first question is open, which gets a yes; the second gets a no. */
  async function whileAsked(server: ReturnType<typeof open>, happens: () => void) {
    const asked: string[] = [];
    answerQuestions(true);
    mock.method(globalThis as unknown as { confirm: (text: string) => boolean }, "confirm", (text: string) => {
      if (asked.push(text) > 1) return false;
      happens();
      return true;
    });
    const screen = await render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });
    await screen.press("Remove from wishlist");
    return { asked, screen };
  }
  const AGAIN = /off your wishlist\?\n\nIt was changed somewhere else just now\. /;

  it("a nail photo replaced while the question was open: asked again, because the yes was about another one", async () => {
    const server = open(BARE, { photo: true });
    const { asked, screen } = await whileAsked(server, server.savePhoto);
    assert.equal(asked.length, 2);
    assert.match(asked[1], AGAIN);
    assert.match(asked[1], /Your nail photo for it is deleted for good\./);
    assert.equal(server.now().status, "wishlist");
    assert.ok(deletes(screen).every((how) => !("confirmed" in how)), "the yes was never sent");
  });

  it("one added while the question was open is named then", async () => {
    const server = open({ ...BARE, notes: "x" });
    const { asked } = await whileAsked(server, server.savePhoto);
    assert.match(asked[1], /Your notes and nail photo for it are deleted for good/);
    assert.equal(server.now().status, "wishlist");
  });

  it("one replaced after the yes, right before the delete: it goes with what was asked about, is refused, and asked again", async () => {
    const server = open(BARE, { photo: true });
    const { asked, screen } = await whileAsked(server, () => server.savePhotoBetween());
    const [first, confirmed, afterwards] = screen.bodies("DELETE /polishes/1");
    assert.equal(confirmed.confirmed, true);
    assert.deepEqual(confirmed.expected, first.expected, "the polish as it was when the question was asked");
    assert.deepEqual([afterwards.confirmed, afterwards.offWishlist], [undefined, true]);
    assert.match(asked[1], AGAIN);
    assert.equal(server.now().status, "wishlist");
  });

  it("the API names no details: asked all the same, for everything", async () => {
    const asked = answerQuestions(false);
    const server = open(BARE);
    const screen = await render(inApp(PolishDetailScreen), {
      api: { ...server.api, "DELETE /polishes/1": refusal(409, { error: "Not removed.", code: "polish_has_details" }) },
      params: { id: "1" },
    });
    await screen.press("Remove from wishlist");
    assert.deepEqual(asked, ["Take Brand Shade 1 off your wishlist?\n\nEverything you wrote on it is deleted for good, and your nail photo of it."]);
  });

  it("a note written on another device since the screen was opened is asked about", async () => {
    const { asked, now } = await removal({}, { prepare: (server) => server.become({ notes: "for Mia" }) });
    assert.match(asked[0], /Your notes for it are deleted for good/);
    assert.equal(now().status, "wishlist");
  });

  it("one written between the read and the delete too", async () => {
    const { asked, now } = await removal({}, { prepare: (server) => server.meanwhile({ notes: "for Mia" }) });
    assert.match(asked[0], /Your notes for it are deleted for good/);
    assert.equal(now().notes, "for Mia");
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
    assert.match(asked[1], /Your rating and notes for it are deleted for good/);
    assert.equal(now().status, "wishlist");
  });

  it("bought while the question was open: it stays, whatever the answer was", async () => {
    const { api, now, become } = open({ ...BARE, notes: "x" });
    answerQuestions(true);
    mock.method(globalThis as unknown as { confirm: (text: string) => boolean }, "confirm", () => (become({ status: "owned", quantity: 1 }), true));
    const screen = await render(inApp(PolishDetailScreen), { api, params: { id: "1" } });
    await screen.press("Remove from wishlist");
    assert.deepEqual([now().status, now().notes], ["owned", "x"]);
    assert.match(screen.text(), /already in your collection, so nothing was changed/);
  });

  describe("the answer is lost", () => {
    it("looked up: says where it went", async () => {
      const { now, screen } = await removal({}, { from: { status: "owned", quantity: 3 }, prepare: (server) => server.fail("lost") });
      assert.equal(now().status, "owned");
      assert.match(screen.text(), /Back in your collection, 3 bottles\./);
      assert.doesNotMatch(screen.text(), /Can't reach/);
    });

    it("it never arrived: says that it failed, and it is still on the wishlist", async () => {
      const { now, screen } = await removal({}, { prepare: (server) => server.fail("offline") });
      assert.equal(now().status, "wishlist");
      assert.match(screen.text(), /Can't reach SwatchWatch/);
      assert.ok(screen.button("Remove from wishlist"));
    });

    it("and it could not be looked up either: the next tap finds it done, not \"changed\" by somebody", async () => {
      const server = open(BARE, { from: { status: "archived", quantity: 0 } });
      const screen = await render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });
      server.fail("lost");
      let reads = 0;
      answerWith({ "GET /polishes/1": () => (++reads === 1 ? server.now() : offline()) });
      await screen.press("Remove from wishlist");
      assert.match(screen.text(), /Can't reach SwatchWatch/);
      answerWith(server.api);
      await screen.press("Remove from wishlist");
      assert.match(screen.text(), /Back in your archive\./);
      assert.doesNotMatch(screen.text(), /nothing was changed/);
      assert.equal(deletes(screen).length, 1);
    });
  });
});

describe("Undo of a status button (#1142)", () => {
  const BIN = { id: "4", name: "Bin 1" };
  const OWN = { quantity: 3, storagePlace: BIN, notes: "Wedding polish", rating: 5 };
  const UNDO = /^Undo: /;
  const place = ({ status, quantity, storagePlace, notes, rating }: Polish) => [status, quantity, storagePlace?.name ?? null, notes, rating];
  async function moved(first: Partial<Polish>, button: string, options: Parameters<typeof open>[1] = {}) {
    const server = open(first, options);
    const screen = await render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });
    const before = server.now();
    await screen.press(button);
    return { ...server, screen, before };
  }
  /** What the Undo sent, without the condition, which is always there. */
  const undoSent = (screen: Rendered) => {
    const last = screen.requests.filter((request) => /^(PUT|DELETE) /.test(request)).at(-1)!;
    const { expected, ...how } = screen.bodies(last).at(-1)!;
    assert.ok(expected, "sent only while the polish is as it was read");
    return `${last.split(" ")[0]} ${JSON.stringify(how)}`;
  };

  /** In the sheet: the screen behind it has a button of the same name. */
  const choose = (status: string) =>
    act(async () => [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((el) => el.textContent === status)!.click());

  for (const { from, button, left, sent, says } of [
    { from: "owned", button: "Destash", left: ["destash", 3, "Bin 1"], sent: 'PUT {"status":"owned","quantity":3}', says: "Back in your collection, 3 bottles." },
    { from: "owned", button: "Archive (used up)", left: ["archived", 3, null], sent: 'PUT {"status":"owned","quantity":3,"undoArchive":true}', says: "Back in your collection, 3 bottles." },
    { from: "destash", button: "Keep (owned)", left: ["owned", 3, "Bin 1"], sent: 'PUT {"status":"destash","quantity":3}', says: "Back in Destash, 3 bottles." },
    { from: "destash", button: "Archive (gone)", left: ["archived", 3, null], sent: 'PUT {"status":"destash","quantity":3,"undoArchive":true}', says: "Back in Destash, 3 bottles." },
    { from: "archived", button: "Own it again", left: ["owned", 1, null], sent: 'PUT {"status":"archived","quantity":3,"undoAdd":true}', says: "Back in your archive." },
    { from: "archived", button: "Rebuy (wishlist)", left: ["wishlist", 3, null], sent: 'DELETE {"offWishlist":true}', says: "Back in your archive." },
    { from: "wishlist", button: "I own it", left: ["owned", 1, null], sent: 'PUT {"status":"wishlist","quantity":3,"undoAdd":true}', says: "Back on your wishlist." },
  ] as const) {
    it(`${from} → ${button}: the status, the bottles and the place are back, and the screen says so`, async () => {
      const holds = from === "owned" || from === "destash";
      const { now, screen, before } = await moved({ ...OWN, status: from, storagePlace: holds ? BIN : null }, button);
      assert.deepEqual(place(now()).slice(0, 3), left);
      await screen.press(UNDO);
      assert.deepEqual(place(now()), place(before));
      assert.equal(undoSent(screen), sent);
      assert.equal(document.querySelector('[data-testid="notice"]')?.textContent, says);
      assert.ok(screen.button(button), "its buttons are back");
      assert.equal(screen.button(UNDO), undefined, "once");
    });
  }

  it("a status chosen on Edit details has the same Undo, which keeps what else was saved (#1152)", async () => {
    for (const { from, choice, left, sent, says } of [
      { from: "owned", choice: "Destash", left: ["destash", 3, "Bin 1"], sent: 'PUT {"status":"owned","quantity":3}', says: /Back in your collection, 3 bottles\./ },
      { from: "owned", choice: "Archived", left: ["archived", 3, null], sent: 'PUT {"status":"owned","quantity":3,"undoArchive":true}', says: /Back in your collection, 3 bottles\./ },
      { from: "destash", choice: "Owned", left: ["owned", 3, "Bin 1"], sent: 'PUT {"status":"destash","quantity":3}', says: /Back in Destash, 3 bottles\./ },
      { from: "wishlist", choice: "Owned", left: ["owned", 1, null], sent: 'PUT {"status":"wishlist","quantity":3,"undoAdd":true}', says: /Back on your wishlist\./ },
      { from: "archived", choice: "Wishlist", left: ["wishlist", 3, null], sent: 'DELETE {"offWishlist":true}', says: /Back in your archive\./ },
    ] as const) {
      const holds = from === "owned" || from === "destash";
      const server = open({ ...OWN, status: from, storagePlace: holds ? BIN : null });
      const screen = await start(server.api);
      const before = server.now();
      await screen.type("Notes", "two coats");
      await choose(choice);
      await screen.press("Save");
      assert.deepEqual(place(server.now()), [...left, "two coats", 5], `${from} → ${choice}`);
      assert.match(screen.text(), /Details saved\. /);
      await screen.press(UNDO);
      assert.deepEqual(place(server.now()), [...place(before).slice(0, 3), "two coats", 5]);
      assert.equal(undoSent(screen), sent);
      assert.match(screen.text(), says);
      assert.equal(screen.button(UNDO) === undefined, true, "once");
      await unmount();
    }
  });

  it("Edit details: refused once the polish was changed, and none for a save that moved nothing (#1152)", async () => {
    const server = open({ ...OWN, status: "owned" });
    const screen = await start(server.api);
    await choose("Destash");
    await screen.press("Save");
    server.become({ notes: "from the web" });
    await screen.press(UNDO);
    assert.match(screen.text(), /was not moved back/);
    assert.deepEqual([server.now().status, server.now().notes], ["destash", "from the web"]);
    await screen.press("Edit details");
    await screen.type("Notes", "two coats");
    await screen.press("Save");
    assert.match(screen.text(), /Details saved\./);
    assert.equal(screen.button(UNDO) === undefined, true);
  });

  it("Remove from wishlist: back on it, whether it went to where it was before or off every list", async () => {
    for (const from of [undefined, { status: "owned", quantity: 3, storagePlace: BIN }] as const) {
      const { now, screen } = await moved({ status: "wishlist", quantity: 0 }, "Remove from wishlist", { from });
      assert.equal(now().status, from ? "owned" : null);
      await screen.press(UNDO);
      assert.deepEqual([now().status, undoSent(screen)], ["wishlist", 'PUT {"status":"wishlist","quantity":0}']);
      assert.match(screen.text(), /Back on your wishlist\./);
      await unmount();
    }
  });

  it("added from the catalog: the Undo takes it off every list, and deletes nothing it was not asked about", async () => {
    for (const button of ["Add to collection", "Add to wishlist"]) {
      const { now, screen } = await moved({ status: null, quantity: 0 }, button);
      await screen.press(UNDO);
      assert.deepEqual([now().status, undoSent(screen)], [null, "DELETE {}"]);
      assert.match(screen.text(), /No longer on your list\./);
      assert.match(screen.text(), /Not in your collection/);
      assert.ok(screen.button(button));
      await unmount();
    }
  });

  it("changed on another device since: nothing is sent, and the screen says so and shows it as it is", async () => {
    const changes = [
      { next: { notes: "from the web" }, says: /Brand Shade 1 was not moved back\. It was changed after you moved it, so Undo left it as it is\./ },
      { next: { quantity: 5 }, says: /was not moved back/ },
      { next: { status: "archived" }, says: /Shade 1 is archived now, so nothing was changed\./ },
      { next: { status: null, quantity: 0 }, says: /Shade 1 isn't in your collection or on your wishlist any more, so nothing was changed\./ },
    ] as const;
    for (const { next, says } of changes) {
      const { now, become, screen } = await moved({ ...OWN, status: "owned" }, "Destash");
      become(next);
      const left = now();
      await screen.press(UNDO);
      assert.match(screen.text(), says);
      assert.equal(now(), left);
      assert.equal(screen.bodies("PUT /polishes/1").length, 1, "only the move itself");
      assert.equal(screen.button(UNDO), undefined);
      await unmount();
    }
  });

  it("changed between the look and the Undo: the API refuses it, and it is not sent again", async () => {
    for (const [first, button] of [[{ ...OWN, status: "owned" }, "Destash"], [{ status: null, quantity: 0 }, "Add to collection"]] as const) {
      const { now, meanwhile, screen } = await moved(first, button);
      const { status } = now();
      meanwhile({ notes: "from the web" });
      await screen.press(UNDO);
      assert.deepEqual([now().status, now().notes], [status, "from the web"]);
      assert.match(screen.text(), /was not moved back/);
      assert.equal(screen.bodies(button === "Destash" ? "PUT /polishes/1" : "DELETE /polishes/1").length, button === "Destash" ? 2 : 1);
      await unmount();
    }
  });

  it("is not offered any more once something else was changed on the screen", async () => {
    const { screen } = await moved({ ...OWN, status: "owned" }, "Destash");
    assert.ok(screen.button(UNDO));
    await act(async () => void (await updatePolish("1", { notes: "two coats" })));
    assert.equal(screen.button(UNDO), undefined);
    await screen.press("Archive (gone)");
    await screen.press("Edit details");
    await screen.press("4 stars");
    await screen.press("Save");
    assert.match(screen.text(), /Details saved\./);
    assert.equal(screen.button(UNDO), undefined);
  });

  it("is not offered after a yes to deleting what was written, nor when nothing was moved here", async () => {
    answerQuestions(true);
    const { now, screen } = await moved({ status: "wishlist", quantity: 0, notes: "for spring" }, "Remove from wishlist");
    assert.equal(now().status, null);
    assert.match(screen.text(), /Removed from your wishlist\./);
    assert.equal(screen.button(UNDO), undefined);
    await unmount();

    const server = open({ status: null, quantity: 0 });
    const late = await render(inApp(PolishDetailScreen), { api: server.api, params: { id: "1" } });
    server.become({ status: "owned", quantity: 2 });
    await late.press("Add to collection");
    assert.match(late.text(), /In your collection, 2 bottles\./);
    assert.equal(late.button(UNDO), undefined, "it was in the collection already");
  });

  it("that never got there says so and can be tried again; one whose answer was lost is looked up", async () => {
    const { now, fail, screen } = await moved({ ...OWN, status: "owned" }, "Archive (used up)");
    fail("offline");
    await screen.press(UNDO);
    assert.match(screen.text(), /Can't reach SwatchWatch/);
    assert.equal(now().status, "archived");
    fail("lost");
    await screen.press(UNDO);
    assert.deepEqual(place(now()), ["owned", 3, "Bin 1", "Wedding polish", 5]);
    assert.match(screen.text(), /Back in your collection, 3 bottles\./);
    assert.doesNotMatch(screen.text(), /Can't reach/);
  });

  it("without an answer, and the look after it failed too: the next tap finds it done, not \"changed\" by somebody", async () => {
    for (const [first, button, back] of [
      [{ ...OWN, status: "owned" }, "Destash", /Back in your collection, 3 bottles\./],
      [{ status: null, quantity: 0 }, "Add to wishlist", /No longer on your list\./],
    ] as const) {
      const { api, now, fail, before, screen } = await moved(first, button);
      let reads = 0;
      fail("lost");
      answerWith({ "GET /polishes/1": () => (++reads === 1 ? now() : offline()) });
      await screen.press(UNDO);
      assert.match(screen.text(), /Can't reach SwatchWatch/);
      answerWith(api);
      const writes = () => screen.requests.filter((request) => /^(PUT|DELETE) /.test(request)).length;
      const sent = writes();
      await screen.press(UNDO);
      assert.equal(writes(), sent, "not sent a second time");
      assert.equal(now().status, before.status);
      assert.match(screen.text(), back);
      assert.doesNotMatch(screen.text(), /was not moved back|nothing was changed/);
      await unmount();
    }
  });
});
