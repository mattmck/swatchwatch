import { expect, test, type Page, type Route } from "@playwright/test";
import { allUserFeatures, colorDistance } from "swatchwatch-shared";

/** Color Search at phone width: a pink and a green, so the ranking shows which color the list follows. */
const shade = (id: number, name: string, vendorHex: string, status: string | null) => ({
  id: String(id),
  shadeId: String(id),
  brand: "OPI",
  name,
  color: name,
  vendorHex,
  finishes: ["creme"],
  productCategory: "color",
  status,
  quantity: status ? 1 : null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});
const PINK = shade(1, "Hot Pink", "#C42060", null);
const GREEN = shade(2, "Deep Green", "#18C280", "owned");

type Shade = Omit<ReturnType<typeof shade>, "vendorHex"> & { vendorHex?: string; nameHex?: string };
const serverError = (route: Route) => route.fulfill({ status: 500, json: { error: "Internal server error" } });

/** The API over a small catalog, as it ranks: pages by the nearest of the colors, and one nearest per color. */
async function mockCatalog(page: Page, catalog: Shade[]) {
  const asked: string[] = [];
  const hexes = (value: string) => value.split(",").map((hex) => `#${hex}`);
  await page.route("**/api/polishes?*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    const query = url.searchParams;
    const targets = hexes(query.get("nearHex") ?? "");
    const pageSize = Number(query.get("pageSize") ?? 50);
    const rows = catalog
      .filter((p) => !query.has("status") || query.get("status") === p.status)
      .filter((p) => !query.has("brand") || query.get("brand") === p.brand);
    if (query.has("nearHex")) {
      const near = (p: Shade) => Math.min(...targets.map((hex) => colorDistance(hex, p.vendorHex!)));
      rows.sort((a, b) => near(a) - near(b));
    }
    return route.fulfill({ json: { polishes: rows.slice(0, pageSize), total: rows.length, page: 1, pageSize } });
  });
  await page.route("**/api/catalog/nearest-colors?*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    const brand = url.searchParams.get("brand");
    const colors = hexes(url.searchParams.get("hex")!).map((hex) => {
      const [nearest] = catalog
        .filter((p) => p.status !== "owned" && p.vendorHex && (!brand || brand === p.brand))
        .map((p) => ({ shadeId: p.id, brand: p.brand, name: p.name, hex: p.vendorHex!, distance: colorDistance(hex, p.vendorHex!) }))
        .sort((a, b) => a.distance - b.distance);
      return { hex, nearest: nearest ?? null };
    });
    return route.fulfill({ json: { colors } });
  });
  return asked;
}

async function mockShades(page: Page) {
  await page.route("**/api/catalog/nearest-colors?*", (route) =>
    route.fulfill({
      json: {
        colors: new URL(route.request().url()).searchParams.get("hex")!.split(",").map((hex) => ({ hex: `#${hex}`, nearest: null })),
      },
    })
  );
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const polishes = query.has("nearHex") ? [PINK, GREEN] : [GREEN];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
}

const names = (page: Page) => page.getByRole("main").getByRole("link").filter({ hasText: "OPI" });

test("a picked color lists its closest polishes, near the wheel and not under a harmony", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/?color=c2185b");
  await expect(page.getByText("Closest polishes", { exact: true })).toBeVisible();
  await expect(names(page).first()).toContainText("Hot Pink");
  // Both are far apart in color; only a harmony ranking would call the green a match.
  await expect(names(page).nth(1)).not.toContainText(/9\d%/);
  await expect(page.getByRole("button", { name: "Expand harmonies panel" })).toBeVisible();
});

test("a recommended palette is used from the keyboard, and the closest list is one tap back", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/?color=c2185b");
  await page.getByRole("button", { name: "Expand harmonies panel" }).click();
  const palette = page.getByRole("button", { name: /^Complementary Have/ });
  await palette.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Polishes for this harmony", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to the closest polishes" }).click();
  await expect(page.getByText("Closest polishes", { exact: true })).toBeVisible();
});

test("a color can be picked without the wheel", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/");
  await page.getByLabel("Color", { exact: true }).fill("#c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await expect(page).toHaveURL(/color=/);
});

test("the Wishlist filter asks for the wishlist nearest the color (#926)", async ({ page }) => {
  const WISHED = shade(3, "Wished Teal", "#108080", "wishlist");
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    // Far from the picked pink, so it is not among the nearest catalog shades.
    const polishes = query.get("status") === "wishlist" ? [WISHED] : query.has("nearHex") ? [PINK] : [GREEN];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Wishlist" }).click();
  await expect(names(page)).toHaveCount(1);
  await expect(names(page)).toContainText("Wished Teal");
});

test("a color guessed from the name is not one the user has (#929)", async ({ page }) => {
  await mockShades(page);
  const guess = { ...shade(4, "Mirage", "", "owned"), vendorHex: undefined, nameHex: "#C2185B" };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [guess], total: 1, page: 1, pageSize: 120 } }));
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Estimated color");
  await page.getByRole("button", { name: "Expand harmonies panel" }).click();
  await expect(page.getByRole("button", { name: /^Complementary Have 0%/ })).toBeVisible();
});

test("a tone is ranked over the whole catalog, not over the rows of another tone", async ({ page }) => {
  const COOL = shade(5, "Cool Berry", "#7A2CC0", null);
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const polishes = query.get("tone") === "cool" ? [COOL] : query.has("nearHex") ? [shade(6, "Warm Red", "#C41E1E", null)] : [];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
  await page.goto("/polishes/search/?color=c41e1e");
  await expect(names(page).first()).toContainText("Warm Red");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "Undertone" }).click();
  await page.getByRole("option", { name: "Cool" }).click();
  await expect(names(page)).toHaveCount(1);
  await expect(names(page)).toContainText("Cool Berry");
});

test("picking a color shows a result at once, before the collection is in, and leads to the list", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) =>
    // The collection never answers.
    new URL(route.request().url()).searchParams.has("nearHex")
      ? route.fulfill({ json: { polishes: [PINK, GREEN], total: 2, page: 1, pageSize: 120 } })
      : undefined
  );
  await page.goto("/polishes/search/");
  await page.getByLabel("Color", { exact: true }).fill("#c2185b");
  const closest = page.getByRole("button", { name: /^Closest: Hot Pink/ });
  await expect(closest).toBeInViewport({ ratio: 1 });
  await closest.click();
  await expect(names(page).first()).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "My Collection" }).click();
  await expect(page.getByText("Loading your collection…")).toBeVisible();
  await expect(page.getByText("Nothing fits these filters.")).toHaveCount(0);
});

test("someone looking for a name is sent to the search box", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/");
  await page.getByRole("link", { name: "search by name" }).click();
  await expect(page.getByRole("textbox", { name: "Search polishes" })).toBeFocused();
});

test("an old Add does not reset the bottles of a polish added in another tab (#1016)", async ({ page }) => {
  await mockShades(page);
  const writes: string[] = [];
  await page.route(/\/api\/polishes\/1(\/dupes)?$/, (route) => {
    const request = route.request();
    if (request.url().endsWith("/dupes")) {
      return route.fulfill({ json: { target: {}, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } });
    }
    if (request.method() !== "GET") writes.push(request.method());
    return route.fulfill({ json: { ...PINK, status: "owned", quantity: 3 } });
  });
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await page.getByRole("button", { name: "Add to collection: OPI Hot Pink" }).click();
  await expect(page.getByText("OPI Hot Pink is already in your collection")).toBeVisible();
  await expect(names(page).first()).toContainText("Owned");
  await expect(page.getByRole("main").getByText("3 bottles")).toBeVisible();
  expect(writes).toEqual([]);
});

test("two quick taps on + are two bottles, and + waits while one is saved (#1016)", async ({ page }) => {
  await mockShades(page);
  let row = { ...GREEN };
  let hold: Promise<void> | null = null;
  await page.route(/\/api\/polishes\/2$/, async (route) => {
    if (route.request().method() === "PUT") {
      await hold;
      row = { ...row, ...route.request().postDataJSON() };
    }
    return route.fulfill({ json: row });
  });
  await page.goto("/polishes/search/?color=18c280");
  // Named as in the list of My Collection (#1152).
  const plus = page.getByRole("button", { name: "Increase quantity of OPI Deep Green" });
  await expect(page.getByRole("button", { name: /^(Decrease quantity|Remove last bottle) of OPI Deep Green/ })).toBeVisible();
  // Both before the page can draw again.
  await plus.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole("main").getByText("3 bottles")).toBeVisible();
  await expect.poll(() => row.quantity).toBe(3);

  let save = () => {};
  hold = new Promise((resolve) => (save = resolve));
  await expect(plus).toBeEnabled();
  await plus.click();
  await expect(plus).toBeDisabled();
  save();
  await expect.poll(() => row.quantity).toBe(4);
  await expect(plus).toBeEnabled();
});

test("a wishlist choice is confirmed only once it is saved (#1016)", async ({ page }) => {
  await mockShades(page);
  const dupe = {
    shadeId: "2", brand: "OPI", name: "Deep Green", finishes: ["creme"], displayHex: "#C42060", displayHexSource: "vendor",
    distance: 0.01, colorGrade: "high", grade: "high", finishCompatibility: "same",
  };
  await page.route(/\/api\/polishes\/1(\/dupes)?$/, (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/dupes")
        ? { target: { displayHex: "#C42060", finishes: [] }, dupes: [dupe], dupeCount: 1, highCount: 1, candidateCount: 1 }
        : { ...PINK, status: "owned", quantity: 1 },
    })
  );
  await page.goto("/polishes/search/?color=c2185b");
  await page.getByRole("button", { name: "Add to collection: OPI Hot Pink" }).click();
  await page.getByTestId("add-guard-dialog").getByRole("button", { name: /wishlist/i }).click();
  await expect(page.getByText("OPI Hot Pink is already in your collection")).toBeVisible();
  await expect(page.getByText("Added to your wishlist")).toHaveCount(0);
});

test("Add, the last bottle and the wishlist instead say where the polish went, each with its Undo (#1142)", async ({ page }) => {
  await mockShades(page);
  let row: Record<string, unknown> = { ...PINK };
  let dupes: unknown[] = [];
  const sent: string[] = [];
  await page.route(/\/api\/polishes\/1(\/dupes)?$/, (route) => {
    const request = route.request();
    if (request.url().endsWith("/dupes")) {
      return route.fulfill({ json: { target: { displayHex: "#C42060", finishes: [] }, dupes, dupeCount: dupes.length, highCount: dupes.length, candidateCount: 1 } });
    }
    if (request.method() === "PUT") {
      const { expected: _expected, ...patch } = request.postDataJSON();
      sent.push(JSON.stringify(patch));
      row = { ...row, ...patch };
    }
    if (request.method() === "DELETE") {
      sent.push("DELETE");
      row = { ...row, status: null, quantity: 0 };
    }
    return route.fulfill({ json: row });
  });
  await page.goto("/polishes/search/?color=c2185b");
  const add = page.getByRole("button", { name: "Add to collection: OPI Hot Pink" });
  const undo = page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" });
  await add.click();
  await expect(page.getByText("Added to your collection")).toBeVisible();
  await page.getByRole("button", { name: "Remove last bottle of OPI Hot Pink (moves to Archived)" }).click();
  await expect(page.locator("[data-sonner-toast]").getByRole("button", { name: "Gave away" })).toBeVisible();
  // The Undo of the add would be refused by now.
  await expect(page.getByText("Added to your collection")).toHaveCount(0);
  await undo.click();
  await expect(page.getByText("OPI Hot Pink is back in your collection")).toBeVisible();

  row = { ...PINK };
  dupes = [
    {
      shadeId: "2", brand: "OPI", name: "Deep Green", finishes: ["creme"], displayHex: "#C42060", displayHexSource: "vendor",
      distance: 0.01, colorGrade: "high", grade: "high", finishCompatibility: "same",
    },
  ];
  sent.length = 0;
  await page.reload();
  await add.click();
  await page.getByTestId("add-guard-dialog").getByRole("button", { name: /wishlist/i }).click();
  await expect(page.getByText("Added to your wishlist")).toBeVisible();
  await undo.click();
  await expect(page.getByText("No longer on your list")).toBeVisible();
  await expect(add).toBeEnabled();
  expect(sent).toEqual([JSON.stringify({ status: "wishlist" }), "DELETE"]);
});

test("owned polishes still loading are not called missing", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) =>
    new URL(route.request().url()).searchParams.has("nearHex")
      ? route.fulfill({ json: { polishes: [PINK], total: 1, page: 1, pageSize: 120 } })
      : undefined
  );
  await page.goto("/polishes/search/?color=c2185b&avail=owned");
  await expect(page.getByText("Loading your collection…")).toBeVisible();
  await expect(page.getByText("Nothing fits these filters.")).toHaveCount(0);
});

const VIOLET = shade(400, "Orion's Belt", "#5B3FD8", null);
/** 300 reds around #C4113C: more than any page holds, as in the real catalog. */
const REDS = Array.from({ length: 300 }, (_, i) =>
  shade(100 + i, `Red ${i}`, `#C4${(0x11 + (i % 20)).toString(16)}${(0x3c + Math.floor(i / 20)).toString(16)}`.toUpperCase(), null)
).map((red, i) => ({ ...red, id: `r${i}`, shadeId: `r${i}` }));

for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
  test.describe(`at ${viewport.width} px`, () => {
    test.use({ viewport });

    test("a palette color the catalog has is one to buy, however many polishes the others have (#1040)", async ({ page }) => {
      await mockCatalog(page, [...REDS, VIOLET]);
      await page.goto("/polishes/search/?color=C4113C&harmony=tetradic");
      // The audit's example: Orion's Belt is 0.035 from #6A4AD6, well inside the limit of 0.075.
      await expect(page.getByRole("button", { name: /^blue \(#6A4AD6\): Buy, for example Orion's Belt by OPI/ })).toBeVisible();
      // The olive has nothing near it: that is said, with how near is near and what comes closest.
      await expect(page.getByRole("button", { name: /#7A6E00\): No match, nothing is 85% or better\. Closest: Red \d+ by OPI, \d+%$/ })).toBeVisible();
    });

    test("palettes built from my polishes list the nearest polishes of the catalog (#1028)", async ({ page }) => {
      const mine = shade(1, "My Silver", "#C0C0C0", "owned");
      const same = shade(2, "Avalanche", "#C0C0C0", null);
      // Near the harmony's own colors, which is what the page used to ask for.
      const decoys = Array.from({ length: 300 }, (_, i) => ({ ...shade(500 + i, `Teal ${i}`, "#1BC5C9", null) }));
      const asked = await mockCatalog(page, [mine, same, ...decoys]);
      await page.goto("/polishes/search/?color=E3B23C&harmony=complementary&set=collection");
      await expect(names(page).first()).toContainText("My Silver");
      await expect(names(page).nth(1)).toContainText("Avalanche");
      expect(asked.filter((query) => query.includes("nearHex"))).toEqual([expect.stringContaining("nearHex=E3B23C%2CC0C0C0")]);
    });

    test("a color with nothing near it lists the closest polishes and says how far they are", async ({ page }) => {
      await mockCatalog(page, REDS);
      await page.goto("/polishes/search/?color=18C280");
      await expect(page.getByText(/^Nothing here is an 85% match or better for this light green\. Closest: Red \d+ by OPI, \d+%\.$/)).toBeVisible();
      await expect(names(page).first()).toContainText(/Red \d+/);
    });

    test("a failed load says so, keeps the color and the filters, and can be tried again (#1040)", async ({ page }) => {
      await page.route("**/api/polishes?*", serverError);
      await page.route("**/api/catalog/nearest-colors?*", serverError);
      await page.goto("/polishes/search/?color=C4113C&harmony=tetradic&brand=OPI");
      const main = page.getByRole("main");
      const list = main.getByRole("alert").filter({ hasText: "The polishes for this color didn’t load. Something went wrong on our side." });
      await expect(list).toBeVisible();
      await expect(main.getByText(/Your collection didn’t load, so we can’t say which colors you have/)).toBeVisible();
      await expect(main.getByText("Couldn’t check", { exact: true })).toBeVisible();
      await expect(main.getByText("Nothing fits these filters.")).toHaveCount(0);
      await expect(main.getByRole("button", { name: /No match/ })).toHaveCount(0);
      await expect(page.getByText("Internal server error")).toHaveCount(0);

      await mockCatalog(page, [...REDS, VIOLET]);
      await list.getByRole("button", { name: "Try again" }).click();
      await expect(names(page).first()).toContainText(/Red \d+/);
      await main.getByRole("alert").getByRole("button", { name: "Try again" }).click();
      await expect(main.getByRole("button", { name: /#6A4AD6\): Buy/ })).toBeVisible();
      await expect(main.getByRole("alert")).toHaveCount(0);
      await expect(page).toHaveURL(/color=C4113C.*brand=OPI/);
    });

    test("offline is called offline, and a slow answer is waited for", async ({ page, context }) => {
      const asked = await mockCatalog(page, [...REDS, VIOLET]);
      await page.goto("/polishes/search/?color=C4113C");
      await expect(names(page).first()).toContainText(/Red \d+/);
      await page.route("**/api/polishes?*", (route) => route.abort());
      await context.setOffline(true);
      await page.getByLabel("Color", { exact: true }).fill("#5b3fd8");
      const alert = page.getByRole("main").getByRole("alert");
      await expect(alert).toContainText("You're offline.");
      await expect(names(page)).toHaveCount(0);

      await context.setOffline(false);
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.unroute("**/api/polishes?*");
      await mockCatalog(page, [...REDS, VIOLET]);
      await page.route("**/api/polishes?*", async (route) => {
        await held;
        await route.fallback();
      });
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(alert.getByRole("button")).toHaveText("Trying…");
      answer();
      await expect(names(page).first()).toContainText("Orion's Belt");
      expect(new Set(asked).size).toBe(asked.length);
    });
  });
}

test("a slow answer for an earlier color does not take away a failure and its Try again (#1040)", async ({ page }) => {
  await mockCatalog(page, [...REDS, VIOLET]);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let late = 0;
  // Everything about the red waits; everything about the violet after it fails at once, once.
  for (const [url, isRed] of [
    ["**/api/polishes?*nearHex=*", /nearHex=C4113C/],
    ["**/api/catalog/nearest-colors?*", /hex=C4113C/],
  ] as const) {
    let failed = false;
    await page.route(url, async (route) => {
      if (isRed.test(route.request().url())) {
        await held;
        await route.fallback().catch(() => {});
        late++;
        return;
      }
      if (failed) return route.fallback();
      failed = true;
      return serverError(route);
    });
  }
  await page.goto("/polishes/search/?color=C4113C&harmony=complementary");
  const main = page.getByRole("main");
  await expect(main.getByText("Looking for the closest polishes…")).toBeVisible();
  await page.getByLabel("Color", { exact: true }).fill("#5b3fd8");
  const list = main.getByRole("alert").filter({ hasText: "The polishes for this color didn’t load." });
  const palettes = main.getByRole("alert").filter({ hasText: "We couldn’t check which colors you can buy." });
  await expect(list).toBeVisible();
  await expect(palettes).toBeVisible();

  answer();
  await expect.poll(() => late).toBe(2);
  // Time for a late answer to be drawn, if it were.
  await page.waitForTimeout(500);
  await expect(list).toBeVisible();
  await expect(palettes).toBeVisible();
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(names(page).first()).toContainText("Orion's Belt");
  await palettes.getByRole("button", { name: "Try again" }).click();
  await expect(main.getByRole("button", { name: /#5B3FD8\): Buy, for example Orion's Belt/ })).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(0);
});

test("with the panel folded, a harmony the catalog's colors did not load for says so over the list (#1040)", async ({ page }) => {
  const asked = await mockCatalog(page, [...REDS, VIOLET]);
  let fail = true;
  await page.route("**/api/catalog/nearest-colors?*", (route) => (fail ? serverError(route) : route.fallback()));
  await page.goto("/polishes/search/?color=C4113C&harmony=complementary&set=all");
  await page.getByRole("button", { name: "Collapse harmonies panel" }).click();
  const main = page.getByRole("main");
  const notice = main.getByRole("alert").filter({ hasText: "The catalog’s nearest colors didn’t load, so this list goes by the harmony’s own colors." });
  await expect(notice).toBeVisible();
  await expect(names(page).first()).toContainText(/Red \d+/);
  fail = false;
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(main.getByRole("alert")).toHaveCount(0);
  // The list is now ranked by the catalog's own color, not by the plain harmony color.
  await expect.poll(() => new URLSearchParams(asked.filter((query) => query.includes("nearHex")).at(-1)).get("nearHex")).toBe("C4113C,5B3FD8");
});

test("a collection that did not load is announced once, and its notice stays with the focus while it is tried again (#1040)", async ({ page }) => {
  await mockCatalog(page, [...REDS, GREEN]);
  let answer = () => {};
  let held: Promise<void> | null = null;
  let fail = true;
  await page.route("**/api/polishes?status=owned*", async (route) => {
    await held;
    return fail ? serverError(route) : route.fallback();
  });
  await page.goto("/polishes/search/?color=C4113C&harmony=complementary&scope=collection&wheel=snap&set=collection");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Try again" })).toHaveCount(3);
  await expect(main.getByRole("alert")).toHaveCount(1);
  await expect(main.getByRole("alert")).toContainText("Your collection didn’t load.");

  held = new Promise((resolve) => (answer = resolve));
  const retry = main.getByRole("alert").getByRole("button");
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(retry).toHaveText("Trying…");
  await expect(retry).toBeFocused();
  answer();
  await expect(retry).toHaveText("Try again");
  await expect(retry).toBeFocused();

  fail = false;
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveCount(1);
  await expect(main.getByRole("alert")).toHaveCount(0);
  // Not lost to the top of the page: on the card the button was in.
  await expect(page.locator("[data-slot=card]:focus")).toContainText("Polishes for this harmony");
});

test("a collection that did not load is announced without a picked color too (#1040)", async ({ page }) => {
  await mockCatalog(page, REDS);
  await page.route("**/api/polishes?status=owned*", serverError);
  await page.goto("/polishes/search/?scope=collection&harmony=triadic");
  const main = page.getByRole("main");
  await expect(main.getByText(/^Tap a color on the wheel/)).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(1);
  await expect(main.getByRole("alert")).toContainText("Your collection didn’t load");
});

test("an old failure is not shown while its color is being asked for again (#1040)", async ({ page }) => {
  await mockCatalog(page, [...REDS, VIOLET]);
  let first = true;
  // The red fails once; after that nothing answers, neither the violet nor the red.
  await page.route("**/api/polishes?*nearHex=*", (route) => {
    if (!first) return;
    first = false;
    return serverError(route);
  });
  await page.goto("/polishes/search/?color=C4113C");
  const main = page.getByRole("main");
  await expect(main.getByRole("alert")).toContainText("The polishes for this color didn’t load.");
  await page.getByLabel("Color", { exact: true }).fill("#5b3fd8");
  await expect(main.getByText("Looking for the closest polishes…")).toBeVisible();
  const again = page.waitForRequest(/nearHex=C4113C/);
  await page.getByLabel("Color", { exact: true }).fill("#c4113c");
  await again;
  await expect(main.getByText("Looking for the closest polishes…")).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(0);
});

test("how far the closest polish is goes into a live region that was there before it (#1040)", async ({ page }) => {
  await mockCatalog(page, REDS);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/polishes?*nearHex=*", async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto("/polishes/search/?color=18C280");
  await expect(page.getByRole("main").getByText("Looking for the closest polishes…")).toBeVisible();
  const region = await page.locator("main [data-slot=card-content] > p[aria-live=polite]").elementHandle();
  expect(await region!.textContent()).toBe("");
  answer();
  await expect.poll(() => region!.textContent()).toContain("Nothing here is an 85% match or better");
  expect(await region!.evaluate((element) => element.isConnected)).toBe(true);
});

for (const width of [375, 1280]) {
  test(`Back brings the picked color back after Color Search was opened afresh at ${width} px (#1040)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await mockCatalog(page, [...REDS, VIOLET]);
    // With every feature on, the phone's bar holds Color Search under More.
    await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
    await page.goto("/polishes/search/");
    await page.getByLabel("Color", { exact: true }).fill("#c4113c");
    await expect(page).toHaveURL(/\?color=C4113C$/);
    if (width < 768) await page.getByRole("button", { name: /^More/ }).click();
    await page.getByRole("link", { name: "Color Search", exact: true }).click();
    await expect(page).toHaveURL(/\/polishes\/search\/$/);
    await expect(page.getByLabel("Color", { exact: true })).toHaveValue("#ffffff");
    await page.goBack();
    await expect(page.getByLabel("Color", { exact: true })).toHaveValue("#c4113c");
    await expect(names(page).first()).toContainText(/Red \d+/);
    // Longer than the page waits before it writes its state to the address.
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/\?color=C4113C$/);
  });
}

test("nothing is asked for twice, and a folded palette asks for nothing", async ({ page }) => {
  const asked = await mockCatalog(page, [...REDS, VIOLET, GREEN]);
  await page.goto("/polishes/search/?color=C4113C");
  await expect(names(page).first()).toContainText(/Red \d+/);
  expect(asked.some((query) => query.includes("?hex="))).toBe(false);
  await page.getByRole("button", { name: "Expand harmonies panel" }).click();
  await expect(page.getByRole("button", { name: /#6A4AD6\): Buy/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Tetradic", exact: true }).click();
  // The collection, the closest list, the palettes' colors (once for all of them), the harmony's list.
  await expect.poll(() => asked.length).toBe(4);
  // Owned polishes are all here: ranked without a request.
  await page.getByRole("button", { name: "My Collection" }).click();
  await expect(names(page)).toHaveCount(1);
  await expect(names(page)).toContainText("Deep Green");
  await page.getByRole("button", { name: "All", exact: true }).last().click();
  await expect(names(page).first()).toContainText(/Red \d+/);
  expect(asked.filter((query, i) => asked.indexOf(query) !== i)).toEqual([]);
  expect(asked).toHaveLength(4);
});

for (const width of [320, 375, 667, 768]) {
  test(`controls are 44 px and apart from each other at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await mockCatalog(page, [GREEN, ...REDS]);
    await page.goto("/polishes/search/?color=18C280&harmony=tetradic&focus=18C280,C4113C,1E3A8A,FFD700,2F4F4F,6A0DAD,FF7F50,9FD3C7");
    await expect(names(page).first()).toContainText("Deep Green");
    const problems = await page.getByRole("main").evaluate((main) => {
      const boxes = [...main.querySelectorAll<HTMLElement>("button, input[type=range]")]
        .filter((el) => el.offsetParent)
        .map((el) => ({ el, name: el.getAttribute("aria-label") ?? el.textContent ?? "", box: el.getBoundingClientRect() }));
      const found: string[] = [];
      for (const { name, box } of boxes) {
        if (box.width < 43.5 || box.height < 43.5) found.push(`${name}: ${box.width} x ${box.height}`);
      }
      for (const a of boxes) for (const b of boxes) {
        if (a === b || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (x > 1 && y > 1) found.push(`${a.name} over ${b.name}: ${x} x ${y}`);
      }
      if (document.documentElement.scrollWidth > innerWidth) found.push("the page scrolls sideways");
      return found;
    });
    expect(problems).toEqual([]);
  });
}

for (const width of [375, 1280]) {
  test(`a shop's list or a finish is not shown as a collection at ${width} px (#1132)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const from = (id: number, name: string, collection: string) => ({ ...shade(id, name, "#C42060", null), collection });
    await mockCatalog(page, [from(1, "One", "all-products"), from(2, "Two", "chrome"), from(3, "Three", "danse-macabre")]);
    await page.goto("/polishes/search/?color=c2185b");
    await expect(names(page).filter({ hasText: "Three" }).first()).toContainText("OPI · danse-macabre");
    await expect(names(page).filter({ hasText: "One" }).first()).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/all-products|· chrome/i);
  });
}
