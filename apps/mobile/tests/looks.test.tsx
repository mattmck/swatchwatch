/** Looks: what a mani keeps of the look it was logged from (#1043). */
import { answerWith, offline, render, settle, unmount, type Api, type Rendered } from "./render";
import { BASE, inApp, mani, OWNED, page } from "./fixtures";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { SavedLook, SavedLookStep } from "swatchwatch-shared";
import LooksRoute from "@/app/(app)/looks";
import ManisRoute from "@/app/(app)/(tabs)/manis";

// Looks deals from a random seed: always the same ones here.
beforeEach(() => void mock.method(Math, "random", () => 0));
afterEach(async () => {
  await unmount();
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
const openSaved = async (more: Api = {}): Promise<Rendered> => {
  const screen = await render(inApp(LooksRoute), { api: { ...api, ...more } });
  await screen.press(/^Saved, /);
  return screen;
};

describe("a mani keeps its look", () => {
  it("a saved look sends its key and the name it has", async () => {
    const screen = await openSaved({ "GET /looks": { looks: [{ ...LOOK, name: "Office Friday" }] } });
    await screen.press("Wear this");
    assert.match(screen.text(), /Look: Office Friday/);
    await screen.press("Log mani");
    assert.deepEqual(screen.bodies("POST /manicures").map((body) => body.look), [{ key: LOOK.id, name: "Office Friday" }]);
  });

  it("a fresh look sends the key it would be saved under, made of the polishes in it", async () => {
    const screen = await render(inApp(LooksRoute), { api });
    await screen.press("Wear this");
    await screen.press("Log mani");
    const [body] = screen.bodies("POST /manicures") as [{ look: { key: string; name: string }; polishes: { shadeId: string }[] }];
    const inLook = body.look.key.split(":")[1].split(",");
    assert.ok(body.polishes.every((polish) => inLook.includes(polish.shadeId)));
    assert.match(screen.text(), new RegExp(body.look.name));
  });

  it("without any of the look's polishes it is not that look: the line goes, and nothing is sent", async () => {
    const screen = await openSaved({ "GET /polishes?status=owned&search=": page([OWNED[4]]), "GET /polishes?search=": page([OWNED[4]]) });
    await screen.press("Wear this");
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
    await screen.press("Wear this");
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
