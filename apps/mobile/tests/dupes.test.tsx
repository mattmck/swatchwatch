/** What stops an add (#1041, #1051): only a close dupe. A similar color is said, never asked about. */
import { answerQuestions, render, settle, unmount, type Api } from "./render";
import { BASE, collectionOf, inApp, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import type { PolishCreateRequest } from "swatchwatch-shared";
import RapidAddScreen from "@/app/(app)/(tabs)/add";
import SearchScreen from "@/app/(app)/(tabs)/search";
import NewPolishRoute from "@/app/(app)/polishes/new";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(async () => {
  await unmount();
  mock.restoreAll();
});

const dupe = (id: string, grade: "high" | "medium") => ({ shadeId: id, brand: "Essie", name: `Red ${id}`, displayHex: "#C0392B", grade, finishCompatibility: "same", distance: 0.01 });
const SIMILAR = { dupeCount: 3, highCount: 0, dupes: ["1", "2", "3"].map((id) => dupe(id, "medium")) };
const BOTH = { dupeCount: 3, highCount: 1, dupes: [dupe("1", "high"), dupe("2", "medium"), dupe("3", "medium")] };

/** Polish 50, on no list, and what the user owns that is like it. */
const like = (dupes: unknown) => {
  const server = collectionOf({ status: null, quantity: 0 }, { id: "50" });
  return { ...server, api: { ...server.api, "GET /polishes/50/dupes": dupes } as Api };
};

describe("Add in a list", () => {
  async function add(dupes: unknown, ...answers: boolean[]) {
    const asked = answerQuestions(...answers);
    const { api, now } = like(dupes);
    const screen = await render(inApp(SearchScreen), { api: { ...api, "GET /polishes?search=shade": () => page([now()]) } });
    await screen.type("Search the catalog", "shade");
    await settle(400);
    await screen.press("Add Shade 50 to collection");
    return { asked, now };
  }

  it("goes through without a question when only similar colors are owned", async () => {
    const { asked, now } = await add(SIMILAR, false);
    assert.deepEqual([asked, now().status], [[], "owned"]);
  });

  it("asks about a close dupe, names that one only, and \"no\" adds nothing", async () => {
    const { asked, now } = await add(BOTH, false);
    assert.match(asked[0], /^You own a close dupe:\n• Essie — Red 1\n\nAdd anyway\?$/);
    assert.equal(now().status, null);
  });
});

describe("a polish's own page", () => {
  const open = (dupes: unknown) => render(inApp(PolishDetailScreen), { api: like(dupes).api, params: { id: "50" } });

  it("similar colors are called similar", async () => {
    const text = (await open(SIMILAR)).text();
    assert.match(text, /Similar to 3 you own/);
    assert.match(text, /Essie — Red 1Similar/);
    assert.doesNotMatch(text, /dupe|Near-identical/i);
  });

  it("a close dupe beside similar ones: each by its own name", async () => {
    const text = (await open(BOTH)).text();
    assert.match(text, /You own 1 close dupe and 2 similar colors/);
    assert.match(text, /Red 1Close dupe.*Red 2Similar.*Red 3Similar/);
  });
});

describe("Rapid Add", () => {
  const candidate = { entityType: "shade", entityId: "50", shadeId: "50", display: "Brand — Shade 50", confidence: 0.95, hex: "#C0392B", ownership: { relationship: "notOwned" } };
  async function scan(dupes: unknown) {
    const screen = await render(inApp(RapidAddScreen), {
      api: {
        ...like(dupes).api,
        "POST /capture/start": { captureId: "cap-1", status: "processing" },
        "POST /capture/cap-1/check": { captureId: "cap-1", status: "processing", outcome: "matched", confidence: 0.95, match: candidate, candidates: [candidate] },
      },
    });
    await screen.press("Know the name? Add hints");
    await screen.type("Shade hint", "shade 50");
    await screen.press("Check my collection");
    return screen;
  }

  it("similar colors: the ordinary card, which says so", async () => {
    const screen = await scan(SIMILAR);
    assert.match(screen.text(), /You don't own this yet/);
    assert.match(screen.text(), /Similar to 3 you own\./);
    assert.ok(screen.button("Add to collection"));
    assert.doesNotMatch(screen.text(), /Near-dupe|but close/);
  });

  it("a close dupe: the card that says so", async () => {
    const screen = await scan(BOTH);
    assert.match(screen.text(), /You own 1 close dupe and 2 similar colors/);
    assert.ok(screen.button("Add anyway"));
  });
});

describe("the add form", () => {
  async function save(owned: ReturnType<typeof polish>, answer = false) {
    const asked = answerQuestions(answer);
    const screen = await render(inApp(NewPolishRoute), {
      api: {
        ...BASE,
        "GET /reference/finishes": { finishTypes: [] },
        "GET /polishes?status=owned": page([owned]),
        "POST /polishes": (_url: URL, sent: unknown) => {
          const { brand, name, status, quantity, vendorHex } = sent as PolishCreateRequest;
          return { ...polish("41", vendorHex!, { brand, name, status, quantity, ownSubmitted: true }), saved: { as: "private", alreadyHeld: false } };
        },
      },
    });
    await screen.type("Brand", "Mooncat");
    await screen.type("Shade name", "Teddy Girl");
    await screen.press("Creme");
    await screen.type("Color hex", "#C0392B");
    await screen.press("Add to collection");
    return { screen, asked };
  }

  it("one color in another finish: saved without a question, and said with the result", async () => {
    const { screen, asked } = await save(polish("1", "#C0392B", { finishes: ["glitter"] }));
    assert.deepEqual(asked, []);
    assert.match(screen.text(), /Saved as your own polish/);
    assert.match(screen.text(), /Similar to 1 you own\./);
  });

  it("a repeat that got the first try's polish: nothing is said about the color typed since, which was not saved", async () => {
    const saved = { ...polish("41", "#1F4E9C", { brand: "Mooncat", name: "Teddy Girl", ownSubmitted: true }), saved: { as: "private", alreadyHeld: true } };
    const screen = await render(inApp(NewPolishRoute), {
      api: { ...BASE, "GET /reference/finishes": { finishTypes: [] }, "GET /polishes?status=owned": page([polish("1", "#C0392B", { finishes: ["glitter"] })]), "POST /polishes": saved },
    });
    await screen.type("Brand", "Mooncat");
    await screen.type("Shade name", "Teddy Girl");
    await screen.press("Creme");
    await screen.type("Color hex", "#C0392B");
    await screen.press("Add to collection");
    assert.deepEqual(screen.bodies("POST /polishes").length, 1);
    assert.doesNotMatch(screen.text(), /Similar to/);
  });

  it("the same color and finish: asked", async () => {
    const { screen, asked } = await save(polish("1", "#C0392B"));
    assert.match(asked[0], /You own a close dupe/);
    assert.deepEqual(screen.bodies("POST /polishes"), []);
  });
});
