import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applicationOrder,
  finishNotes,
  formatShoppingSubtotals,
  lookMainAction,
  lookReadiness,
  lookShareText,
  shoppingItemsForLook,
  shoppingListText,
  shoppingSubtotals,
} from "./detail";
import { DEFAULT_VIBE, LOOK_TEMPLATES } from "./recommend";
import { HOLIDAY_TREND_SETS } from "./trends/holidays";
import { trendLookTemplates } from "./trends/templates";
import type { Look, LookStep } from "./recommend";
import type { Polish } from "../types/polish";

function polish(id: string, name: string, extra: Partial<Polish> = {}): Polish {
  return { id, shadeId: id, brand: "Brand", name, vendorHex: "#E8D5C4", finishes: ["creme"], status: "owned", ...extra } as Polish;
}

function step(role: LookStep["role"], label: string, p: Polish | null, source: LookStep["source"], hex = "#E8D5C4"): LookStep {
  return { role, label, targetHex: hex, hex, polish: p, source, distance: p ? 0.02 : null, alternatives: [] };
}

function look(steps: LookStep[]): Look {
  const ownedSteps = steps.filter((s) => s.source === "owned").length;
  return {
    templateId: "office-neutral",
    name: "Office Neutral",
    description: "",
    difficulty: "easy",
    minutes: 15,
    steps,
    ownedSteps,
    missingSteps: steps.length - ownedSteps,
  };
}

const owned = polish("1", "Ballet Slippers", { brand: "Essie" });
const catalog = polish("2", "Willa", { brand: "Zoya", status: undefined, buyUrl: "https://zoya.example/willa" });
const mixed = look([
  step("base", "Base", owned, "owned"),
  step("accent", "Accent nail", catalog, "catalog", "#A8846A"),
  step("topper", "Topper", null, "template", "#E6E6FA"),
]);

describe("shoppingItemsForLook", () => {
  it("lists only steps you don't own, with wishlistability and a safe buy link", () => {
    const items = shoppingItemsForLook(mixed);
    assert.deepEqual(items.map((i) => i.role), ["accent", "topper"]);
    assert.equal(items[0].shadeId, "2");
    assert.equal(items[0].buyUrl, "https://zoya.example/willa");
    assert.equal(items[0].canWishlist, true);
    assert.equal(items[1].canWishlist, false);
    assert.equal(items[1].buyUrl, null);
  });

  it("drops an unsafe buy link", () => {
    const bad = look([step("base", "Base", { ...catalog, buyUrl: "javascript:alert(1)" } as Polish, "catalog")]);
    assert.equal(shoppingItemsForLook(bad)[0].buyUrl, null);
  });

  it("is empty for a fully owned look", () => {
    assert.deepEqual(shoppingItemsForLook(look([step("base", "Base", owned, "owned")])), []);
  });
});

describe("lookReadiness", () => {
  const of = (...sources: [string, LookStep["source"]][]) =>
    lookReadiness(look(sources.map(([label, source]) => step(label === "Base" ? "base" : label === "Topper" ? "topper" : "accent", label, null, source))));

  it("is ready to wear with every color, also without the topper", () => {
    assert.deepEqual(of(["Base", "owned"], ["Tip", "owned"]), { wear: "ready", missing: null });
    assert.deepEqual(of(["Base", "owned"], ["Tip", "owned"], ["Topper", "catalog"]), {
      wear: "ready",
      missing: "You own every color. Only the topper is missing.",
    });
  });

  it("is a start with the base, and says what is still to add", () => {
    assert.deepEqual(of(["Base", "owned"], ["Tip", "catalog"], ["Accent nail", "template"], ["Topper", "owned"]), {
      wear: "partly",
      missing: "You own 2 of 4. Still to add: tip and accent nail.",
    });
  });

  it("is nothing to wear with only a topper or an accent (New Year's Eve: French tips in the second audit)", () => {
    assert.deepEqual(of(["Base", "template"], ["Tip", "template"], ["Accent nail", "template"], ["Topper", "owned"]), {
      wear: "no",
      missing: "You own 1 of 4. Still to add: base, tip and accent nail.",
    });
    assert.equal(of(["Base", "catalog"], ["Tip", "owned"]).wear, "no");
    assert.deepEqual(of(["Base", "catalog"], ["Tip", "catalog"]), { wear: "no", missing: "You'd need every polish for this one." });
  });
});

describe("shoppingListText", () => {
  it("is a plain, copyable list with brand, name and link, and a color hint for template steps", () => {
    const text = shoppingListText(mixed);
    assert.match(text, /^Shopping list for Office Neutral/);
    assert.match(text, /Accent nail: Willa — Zoya \(https:\/\/zoya\.example\/willa\)/);
    assert.match(text, /Topper: any pale purple topper/);
    assert.ok(!text.includes("Ballet Slippers"), "owned steps are not on the list");
  });
});

describe("shopping list prices", () => {
  const priced = (id: string, extra: Partial<Polish>) =>
    polish(id, `Shade ${id}`, { status: undefined, buyUrl: `https://brand.example/${id}`, ...extra });
  const pricedLook = look([
    step("base", "Base", priced("10", { buyPrice: 14, buyCurrency: "USD", buyPriceSeenAt: "2026-10-21T00:00:00.000Z" }), "catalog"),
    step("accent", "Accent nail", priced("11", { buyPrice: 9.5, buyCurrency: "USD" }), "catalog"),
    step("topper", "Topper", priced("12", { buyPrice: 12, buyCurrency: "EUR" }), "catalog"),
    step("accent", "Tip", priced("13", {}), "catalog"),
    step("topper", "Glitter", null, "template"),
  ]);

  it("carries each item's price only with a safe buy link", () => {
    const items = shoppingItemsForLook(pricedLook);
    assert.deepEqual(items[0].price, { amount: 14, currency: "USD" });
    assert.equal(items[0].priceSeenAt, "2026-10-21T00:00:00.000Z");
    assert.equal(items[3].price, null);
    const unsafe = look([step("base", "Base", priced("14", { buyUrl: "javascript:alert(1)", buyPrice: 5, buyCurrency: "USD" }), "catalog")]);
    assert.equal(shoppingItemsForLook(unsafe)[0].price, null);
  });

  it("subtotals per currency and never sums across currencies", () => {
    const { subtotals, unpricedCount } = shoppingSubtotals(shoppingItemsForLook(pricedLook));
    assert.deepEqual(subtotals, [
      { currency: "USD", total: 23.5, count: 2 },
      { currency: "EUR", total: 12, count: 1 },
    ]);
    assert.equal(unpricedCount, 2);
    const text = formatShoppingSubtotals(subtotals);
    assert.ok(text?.includes("23.50") && text.includes("12.00"), text ?? "");
    assert.equal(formatShoppingSubtotals([]), null);
  });

  it("puts prices and the subtotal in the copyable text", () => {
    const text = shoppingListText(pricedLook);
    assert.match(text, /Base: Shade 10 — Brand, \S*14\.00\S* \(https:\/\/brand\.example\/10\)/);
    assert.match(text, /Tip: Shade 13 — Brand \(https:\/\/brand\.example\/13\)/);
    assert.match(text, /Subtotal \(brand list prices\): \S*23\.50\S* · \S*12\.00\S*$/);
  });
});

describe("lookShareText without a link", () => {
  it("ends with the last step when no url is given", () => {
    const lines = lookShareText(mixed, DEFAULT_VIBE).split("\n");
    assert.equal(lines.at(-1), "Topper: any pale purple topper — to add");
  });
});

describe("lookShareText", () => {
  it("summarizes the look and ends with the link, marking what is owned", () => {
    const url = "https://app.example/polishes/looks/?occasion=work&seed=3";
    const text = lookShareText(mixed, { ...DEFAULT_VIBE, occasion: "work", mood: "bold" }, url);
    const lines = text.split("\n");
    assert.equal(lines[0], "Office Neutral — Work · Bold");
    assert.ok(lines.includes("Base: Ballet Slippers (Essie)"));
    assert.ok(lines.includes("Accent nail: Willa (Zoya) — to add"));
    assert.ok(lines.includes("Topper: any pale purple topper — to add"));
    assert.equal(lines.at(-1), url);
  });
});

describe("applicationOrder", () => {
  it("runs base coat, base color, accent, topper, top coat in order", () => {
    const steps = applicationOrder(mixed);
    assert.deepEqual(steps.map((s) => s.kind), ["base-coat", "base", "accent", "topper", "top-coat"]);
    assert.match(steps[1].text, /Ballet Slippers/);
    assert.match(steps[3].text, /any pale purple topper/);
  });

  /** The color steps of a look with these labels, as `title: text`; each polish is named after its step. */
  const orderOf = (...labels: string[]) => {
    const steps = labels.map((label, i) => {
      const role = i === 0 ? "base" : label === "Topper" ? "topper" : "accent";
      return step(role, label, polish(String(30 + i), `My ${label}`), "owned");
    });
    return applicationOrder(look(steps)).slice(1, -1).map((s) => `${s.title}: ${s.text}`);
  };
  const BASE_BUT_RING = "Base: Two thin coats of My Base — Brand on every nail but the ring fingers; let each dry before the next.";
  const RING = "Accent nail: Two thin coats of My Accent nail — Brand on the ring finger of each hand.";

  it("french: tips over the dry base, and not on the accent nail", () => {
    assert.deepEqual(orderOf("Base", "Tip", "Accent nail"), [
      BASE_BUT_RING,
      RING,
      "Tip: Once the base is fully dry, paint My Tip — Brand across the tips of the nails in the base color. A guide sticker or a small brush keeps the edge even.",
    ]);
    assert.match(orderOf("Base", "Tip")[0], /on every nail; let/);
    assert.match(orderOf("Base", "Tip")[1], /across the tips of every nail\./);
  });

  it("gradient: the two colors are sponged into each other", () => {
    assert.deepEqual(orderOf("Base", "Gradient", "Accent nail"), [
      BASE_BUT_RING,
      RING,
      "Gradient: Once the base is fully dry, paint a stripe of the base color and a stripe of My Gradient — Brand side by side on a makeup sponge, and dab it on the nails in the base color until the two blend. Two or three light layers.",
    ]);
    const galaxy = orderOf("Base", "Fade", "Nebula", "Topper");
    assert.match(galaxy[1], /^Fade: .*makeup sponge, and dab it on every nail until/);
    assert.match(galaxy[2], /^Nebula: With a clean bit of the sponge, dab a little My Nebula/);
    assert.match(galaxy[3], /^Topper: /);
  });

  it("mixed nails: each color has nails of its own", () => {
    assert.deepEqual(orderOf("Base", "Accent nail", "Second accent"), [
      "Base: Two thin coats of My Base — Brand on every nail but the ring and middle fingers; let each dry before the next.",
      RING,
      "Second accent: Two thin coats of My Second accent — Brand on the middle finger of each hand.",
    ]);
  });

  it("accent nail and topper: the topper goes on last, over everything", () => {
    assert.deepEqual(orderOf("Base", "Accent nail", "Topper"), [
      BASE_BUT_RING,
      RING,
      "Topper: Once every color is dry, dab one thin layer of My Topper — Brand over all the nails, or only where you want it to show.",
    ]);
  });

  it("has a place for every step of every look", () => {
    for (const { id, steps } of [...LOOK_TEMPLATES, ...HOLIDAY_TREND_SETS.flatMap(trendLookTemplates)]) {
      const order = applicationOrder({ steps: steps.map((s) => ({ ...s, targetHex: s.hex, polish: null })) });
      assert.equal(order.length, steps.length + 2, id);
      for (const { text } of order) assert.doesNotMatch(text, /nail or tip|undefined/, id);
    }
  });

  it("uses a matte top coat when any polish is matte, and a glossy one otherwise", () => {
    const matteLook = look([step("base", "Base", polish("3", "Velvet", { finishes: ["matte"] }), "owned")]);
    assert.match(applicationOrder(matteLook).at(-1)!.text, /matte/i);
    assert.match(applicationOrder(mixed).at(-1)!.text, /gloss/i);
  });
});

it("lookMainAction: wear what is there, else what to add, else how to do it", () => {
  assert.equal(lookMainAction({ wear: "ready", toAdd: 1, canWear: true }), "wear", "only the topper is missing");
  assert.equal(lookMainAction({ wear: "ready", toAdd: 0, canWear: false }), "details", "the mani log is off");
  assert.equal(lookMainAction({ wear: "ready", toAdd: 1, canWear: false }), "shop");
  for (const wear of ["partly", "no"] as const) assert.equal(lookMainAction({ wear, toAdd: 2, canWear: true }), "shop");
});

describe("finishNotes", () => {
  it("adds one note per distinct finish present, none for plain cremes", () => {
    const l = look([
      step("base", "Base", polish("4", "Holo", { finishes: ["holographic"] }), "owned"),
      step("accent", "Accent", polish("5", "Holo2", { finishes: ["holographic"] }), "owned"),
      step("topper", "Topper", polish("6", "Flakes", { finishes: ["flake"] }), "owned"),
      step("accent", "Plain", polish("7", "Creme", { finishes: ["creme"] }), "owned"),
    ]);
    const notes = finishNotes(l);
    assert.deepEqual(notes.map((n) => n.finish), ["holographic", "flake"]);
    assert.ok(notes.every((n) => n.note.length > 10));
    const odd = look([step("base", "Base", polish("8", "Odd", { finishes: ["constructor", "__proto__"] }), "owned")]);
    assert.deepEqual(finishNotes(odd), []);
  });
});
