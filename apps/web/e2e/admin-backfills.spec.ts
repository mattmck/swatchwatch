import { expect, test, type Page } from "@playwright/test";

/** One finished dry run of "Same-name duplicate shades", answered here. */
async function openDryRun(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/shades-admin/name-duplicates/backfill", (route) =>
    route.fulfill({
      json: {
        dryRun: true,
        scannedBrands: 14,
        duplicateGroups: 148,
        merged: 3,
        mergedIntoBrandStoreShades: 2,
        inventoryRowsMoved: 0,
        inventoryRowsCombined: 0,
        mergeChainsRepointed: 0,
        listingsMoved: 5,
        evalSamplesMoved: 0,
        merges: [],
        keptShades: [],
        skippedGroups: [],
        nextAfterBrandId: null,
      },
    })
  );
  await page.goto("/admin/?tab=backfills");
  const card = page.getByRole("region", { name: "Same-name duplicate shades" });
  await card.getByRole("button", { name: "Dry run" }).click();
  await expect(card.getByText("Dry run done")).toBeVisible();
  return card;
}

const HINTS: [string, RegExp][] = [
  ["Brands with duplicates: 14", /at least two active shades of the same name/],
  ["Duplicate groups: 148", /two or more shades of one brand/],
  ["Merged: 3", /what Apply would merge/],
  ["Into brand-store shades: 2", /brand store's own shade/],
  ["Inventory rows moved: 0", /did not have that one yet/],
  ["Inventory rows combined: 0", /the user had both shades/],
  ["Earlier merges re-pointed: 0", /merged into a duplicate in the past/],
  ["Listings moved: 5", /Store product listings/],
  ["Eval samples moved: 0", /Bottle photos and color labels/],
];

test.describe("with a mouse", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test("every number of the same-name job explains itself on hover", async ({ page }) => {
    const card = await openDryRun(page);
    for (const [name, hint] of HINTS) {
      await card.getByRole("button", { name, exact: true }).hover();
      await expect(page.getByRole("tooltip")).toHaveText(hint);
    }
  });

  test("the label shows the explanation too, and so does keyboard focus", async ({ page }) => {
    const card = await openDryRun(page);
    const label = await card.getByText("Listings moved", { exact: true }).boundingBox();
    await page.mouse.move(label!.x + 10, label!.y + label!.height / 2);
    await expect(page.getByRole("tooltip")).toHaveText(/Store product listings/);
    // In steps, like a hand: Radix keeps the hint open until a second move outside it.
    await page.mouse.move(0, 0, { steps: 5 });
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await card.getByRole("button", { name: "Download report" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tooltip")).toHaveText(/at least two active shades/);
  });
});

test("on a phone a tap shows the explanation, inside the screen", async ({ page }) => {
  const card = await openDryRun(page);
  await card.getByRole("button", { name: "Duplicate groups: 148" }).tap();
  await expect(page.getByRole("tooltip")).toHaveText(/two or more shades of one brand/);
  const box = await page.locator('[data-slot="tooltip-content"]').boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
});

test.describe("every other job", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test("explains each of its numbers too", async ({ page }) => {
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    // Finished after one batch, whatever the job calls its cursor; a missing counter shows as 0.
    const report = Object.fromEntries(
      ["ImageId", "ExternalProductId", "ShadeId", "InventoryItemId", "CaptureSessionId", "IngestionJobId", "JobId", "BrandId", "CreatedAt"].map(
        (id) => [`nextAfter${id}`, null]
      )
    );
    await page.route(/\/api\/[a-z]+-admin\//, (route) =>
      route.request().method() === "POST" ? route.fulfill({ json: report }) : route.fallback()
    );
    await page.goto("/admin/?tab=backfills");
    const cards = page.getByRole("region").filter({ has: page.getByRole("button", { name: /^(Dry run|Run)$/ }) });
    await expect(cards).toHaveCount(18);

    let numbers = 0;
    for (const card of await cards.all()) {
      const start = card.getByRole("button", { name: /^(Dry run|Run)$/ });
      const asks = (await start.innerText()) === "Run";
      await start.click();
      if (asks) await page.getByRole("dialog").getByRole("button", { name: "Run" }).click();
      await expect(card.getByText(/^(Dry run done|Done)$/)).toBeVisible();
      for (const tile of await card.locator("dl > div").all()) {
        const label = await tile.locator("dt").innerText();
        await tile.getByRole("button", { name: `${label}: 0`, exact: true }).hover();
        await expect(page.getByRole("tooltip")).toHaveText(/\w{3,}.*\.$/);
        numbers += 1;
      }
    }
    expect(numbers).toBe(87);
  });
});

test.describe("approved pairs", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test("a run with approved pairs sends only those, and a typo cannot start one", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/shades-admin/name-duplicates/backfill", (route) => {
      bodies.push(route.request().postDataJSON());
      return route.fulfill({ json: { dryRun: true, merged: 1, unmatchedPairs: [{ shadeIds: [3, 4] }], nextAfterBrandId: null } });
    });
    await page.goto("/admin/?tab=backfills");
    const card = page.getByRole("region", { name: "Same-name duplicate shades" });
    const field = card.getByLabel(/Only these approved pairs/);
    await field.fill("5-");
    await expect(card.getByRole("button", { name: "Dry run" })).toBeDisabled();
    await expect(card.getByRole("button", { name: "Apply" })).toBeDisabled();

    await field.fill("5-8378, 3-4");
    await card.getByRole("button", { name: "Dry run" }).click();
    await expect(card.getByText("3-4: not a duplicate and the shade that stays")).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ dryRun: true, approvedPairs: [[5, 8378], [3, 4]] });

    await card.getByRole("button", { name: "Apply" }).click();
    const question = page.getByRole("dialog");
    await expect(question).toContainText("only these approved pairs, whatever their detected colors: 5-8378, 3-4");
    await expect(question).toContainText("Merged: 1");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toHaveCount(0);
    expect(bodies).toHaveLength(1);
  });
});

test.describe("the downloaded report and Resume", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test("the report holds every shade a job kept apart or skipped (#914)", async ({ page }) => {
    const many = <T,>(item: (id: number) => T) => Array.from({ length: 250 }, (_, index) => item(index + 1));
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/shades-admin/name-duplicates/backfill", (route) =>
      route.fulfill({
        json: {
          keptShades: many((shadeId) => ({ brand: "OPI", key: "k", shadeId, name: "N", targetShadeId: 900, reason: "color_differs" })),
          skippedGroups: many((id) => ({ brand: "OPI", key: "k", shadeIds: [id, 900], reason: "several_brand_store_shades" })),
          nextAfterBrandId: null,
        },
      })
    );
    await page.route("**/api/shades-admin/collection-names/backfill", (route) =>
      route.fulfill({
        json: { skipped: many((shadeId) => ({ shadeId, brand: "OPI", name: "N", reasons: ["title_not_parsed"] })), nextAfterShadeId: null },
      })
    );
    await page.goto("/admin/?tab=backfills");
    for (const [job, lists] of [
      ["Same-name duplicate shades", ["keptShades", "skippedGroups"]],
      ["Retailer shades named after a collection", ["skipped"]],
    ] as const) {
      const card = page.getByRole("region", { name: job });
      await card.getByRole("button", { name: "Dry run" }).click();
      await expect(card.getByText("Dry run done")).toBeVisible();
      const download = page.waitForEvent("download");
      await card.getByRole("button", { name: "Download report" }).click();
      const chunks: Buffer[] = [];
      for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
      const { totals } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      for (const list of lists) expect(totals[list], `${job}: ${list}`).toHaveLength(250);
    }
  });

  test("Resume keeps to the approved pairs after the field is cleared (#913)", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/shades-admin/name-duplicates/backfill", (route) => {
      bodies.push(route.request().postDataJSON());
      return bodies.length === 1
        ? route.fulfill({ status: 502, json: { error: "restarted" } })
        : route.fulfill({ json: { dryRun: false, merged: 1, nextAfterBrandId: null } });
    });
    await page.goto("/admin/?tab=backfills");
    const card = page.getByRole("region", { name: "Same-name duplicate shades" });
    const field = card.getByLabel(/Only these approved pairs/);
    await field.fill("5-8378");
    await card.getByRole("button", { name: "Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply changes" }).click();
    await field.fill("");
    await card.getByRole("button", { name: /Resume/ }).click();
    await expect(card.getByText("Done", { exact: true })).toBeVisible();
    expect(bodies[1]).toEqual(bodies[0]);
    await expect(field).toHaveValue("5-8378");
  });
});

test.describe("the data source field", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  const source = (name: string, displayName: string, kind: string) => ({ name, displayName, kind, brandName: null, connector: "Shopify", fetchable: true, needsStoreOk: true, enabled: true });

  test("suggests stores by name and fills in the source name", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/sources-admin", (route) =>
      route.fulfill({
        json: {
          sources: [
            source("BeyondPolishShopify", "Beyond Polish", "retailer"),
            source("LeMiniMacaronShopify", "Le Mini Macaron", "brand"),
            source("OrlyShopify", "Orly", "brand"),
          ],
        },
      })
    );
    await page.route("**/api/shades-admin/brand-store-rejected/backfill", (route) => {
      bodies.push(route.request().postDataJSON());
      return route.fulfill({ json: { dryRun: true, nextAfterShadeId: null } });
    });
    await page.goto("/admin/?tab=backfills");
    const card = page.getByRole("region", { name: "Products a brand store no longer accepts" });
    const field = card.getByRole("combobox", { name: /Brand store data sources/ });

    await field.click();
    await expect(card.getByRole("option")).toHaveCount(2); // the retailer is left out
    await field.fill("orl");
    await field.press("ArrowDown");
    await field.press("Enter");
    await expect(field).toHaveValue("OrlyShopify, ");
    await expect(card.getByRole("listbox")).toHaveCount(0); // closed, so the buttons are free
    await field.click();
    await card.getByRole("option", { name: /Le Mini Macaron/ }).click();
    await expect(field).toHaveValue("OrlyShopify, LeMiniMacaronShopify, ");

    await card.getByRole("button", { name: "Dry run" }).click();
    await expect(card.getByText("Dry run done")).toBeVisible();
    expect(bodies[0]).toMatchObject({ dryRun: true, sources: ["OrlyShopify", "LeMiniMacaronShopify"] });

    await field.fill("Orly");
    await field.press("Escape");
    await field.blur();
    await expect(card.getByText("Not a source this job can use: Orly")).toBeVisible();
  });
});

test.describe("applying a job", () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test("asks inside the page, so it works where the browser blocks pop-ups", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    // An embedded browser pane answers "no" to window.confirm without showing it.
    await page.addInitScript(() => {
      window.confirm = () => false;
    });
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.route("**/api/barcodes-admin/backfill", (route) => {
      const body = route.request().postDataJSON();
      bodies.push(body);
      return route.fulfill({ json: { dryRun: body.dryRun, scannedProducts: 9, inserted: 4, nextAfterExternalProductId: null } });
    });
    await page.goto("/admin/?tab=backfills");
    const card = page.getByRole("region", { name: "Catalog barcodes" });

    await card.getByRole("button", { name: "Apply changes" }).click();
    await expect(page.getByRole("dialog")).toContainText("do a dry run first");
    await page.keyboard.press("Escape");
    await expect(card.getByRole("button", { name: "Apply changes" })).toBeFocused();
    expect(bodies).toHaveLength(0);

    await card.getByRole("button", { name: "Dry run" }).click();
    await expect(card.getByText("Dry run: these changes were not made.")).toBeVisible();
    await card.getByRole("button", { name: "Apply changes" }).click();
    await expect(page.getByRole("dialog")).toContainText("Barcodes added: 4");
    await page.getByRole("dialog").getByRole("button", { name: "Apply changes" }).click();
    await expect(card.getByText("Applied: these changes were made.")).toBeVisible();
    expect(bodies.map((body) => body.dryRun)).toEqual([true, false]);
  });
});

test("the Apply question leaves out counters a dry run never fills", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/ingestion-admin/stranded-jobs/backfill", (route) =>
    route.fulfill({ json: { dryRun: true, scanned: 3, requeued: 0, failed: 0, byAction: { requeue: 1, fail: 1, none: 1 }, nextAfterJobId: null } })
  );
  await page.goto("/admin/?tab=backfills");
  const card = page.getByRole("region", { name: "Stranded ingestion jobs" });
  await card.getByRole("button", { name: "Dry run" }).click();
  await expect(card.getByText("Dry run done")).toBeVisible();
  await card.getByRole("button", { name: "Apply changes" }).click();
  const question = page.getByRole("dialog");
  await expect(question).toContainText("Older running jobs: 3 · would requeue: 1 · would fail: 1 · left alone: 1");
  await expect(question).not.toContainText(": 0"); // "Marked failed: 0" would read as harmless
});

test("on a phone the open tab is on screen and no card is cut off", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto("/admin/?tab=backfills");
  await expect(page.getByRole("tab", { name: "Backfills" })).toBeInViewport({ ratio: 1 });
  const card = await page.getByRole("region", { name: "Catalog barcodes" }).boundingBox();
  expect(card!.x + card!.width).toBeLessThanOrEqual(375);

  await page.getByLabel("Find a backfill").fill("prices");
  await expect(page.getByRole("region", { name: "Product prices" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Catalog barcodes" })).toBeHidden();
});
