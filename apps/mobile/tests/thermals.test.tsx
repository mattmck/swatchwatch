/** Thermals in two colors (#1070) on the real screens: drawn, named, found by either color, and only with the feature on. */
import { flags, render, settle, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, page, polish } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { THERMAL_WORDS, type Polish } from "swatchwatch-shared";
import SearchScreen from "@/app/(app)/(tabs)/search";
import PolishDetailScreen from "@/app/(app)/polishes/[id]";

afterEach(unmount);

const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
const BOTH = "Dark purple when cold, pale pink when warm";
const thermal = (more: Partial<Polish> = {}) =>
  polish("7", PLUM, { finishes: ["thermal"], swatchImageUrl: "https://pictures.test/7.jpg", extraColors: [{ hex: PINK, role: "warm" }], ...more });
const COLOR = "GET /polishes?category=color";
const halves = () => document.querySelectorAll("[data-testid='other-half']").length;
const off: Api = { "GET /config/flags": flags({ multiColor: false }) };

async function byColor(owned: Polish[], catalog: Polish[], more: Api = {}): Promise<Rendered> {
  const screen = await render(inApp(SearchScreen), {
    api: { ...BASE, [COLOR]: page(catalog), [`${COLOR}&status=owned`]: page(owned), ...more },
    params: { hex: PINK.slice(1) },
  });
  await screen.press("By color");
  await settle(300);
  return screen;
}
const detail = (item: Polish, more: Api = {}) =>
  render(inApp(PolishDetailScreen), {
    api: { ...BASE, [`GET /polishes/${item.id}`]: item, "GET /manicures": { manicures: [], total: 0 }, "GET /inventory/": { photo: null }, [COLOR]: page([]), ...more },
    params: { id: item.id },
  });

describe("search by color", () => {
  it("ranks the collection by either color and says which state matched", async () => {
    const screen = await byColor([polish("8", "#E8A0A0"), thermal()], []);
    const rows = [...document.querySelectorAll<HTMLElement>("[aria-label^='Brand Shade']")].map((row) => row.getAttribute("aria-label"));
    assert.deepEqual(rows, [`Brand Shade 7, ${BOTH}`, "Brand Shade 8"]);
    assert.match(screen.text(), /Matches when warm/);
    assert.equal(halves(), 1, "in place of the picture, which shows one state");
  });

  it("takes the API's word for the catalog", async () => {
    const row = { status: null, quantity: 0 };
    const screen = await byColor([], [thermal({ ...row, colorDistance: 0.01, colorDistanceRole: "warm" })]);
    assert.match(screen.text(), /Matches when warm/);
    await unmount();
    const other = await byColor([], [thermal({ ...row, colorDistance: 0.01, colorDistanceRole: null })]);
    assert.doesNotMatch(other.text(), /Matches when/);
  });
});

describe("the polish screen", () => {
  it("names both colors", async () => {
    const text = (await detail(thermal())).text();
    assert.ok(text.includes(`${THERMAL_WORDS}. ${BOTH}`), text);
    assert.ok(halves() >= 1);
  });

  it("says what a thermal is while its second color is not known", async () => {
    const text = (await detail(thermal({ extraColors: null }))).text();
    assert.ok(text.includes(THERMAL_WORDS));
    assert.doesNotMatch(text, /when cold/);
    assert.equal(halves(), 0);
  });
});

it("with the feature off nothing of it shows", async () => {
  const screen = await byColor([thermal()], [], off);
  assert.doesNotMatch(screen.text(), /Matches when|when warm/);
  assert.equal(halves(), 0);
  await unmount();
  assert.doesNotMatch((await detail(thermal(), off)).text(), /changes color with temperature|when warm/);
  assert.equal(halves(), 0);
});
