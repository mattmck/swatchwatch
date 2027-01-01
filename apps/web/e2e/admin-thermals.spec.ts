import { expect, test, type Page } from "@playwright/test";
import type { HexLabel, HexLabelQueueItem, HexLabelRequest, ShadeExtraColor, ThermalLabelItem } from "swatchwatch-shared";

/**
 * Hex Labeling → Thermals (#1070) over a small fake of the label routes. The routes themselves are tested
 * on a live host in packages/functions/tests/multi-color.e2e.test.cjs.
 */
const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
/** The polish cold on the left half and warm on the right one. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${PLUM}"/><rect x="200" width="200" height="400" fill="${PINK}"/></svg>`;

interface Shade {
  id: string;
  name: string;
  owners: number;
  pictures: number;
  marked: boolean;
  label: HexLabel | null;
  shown: { hex: string; extra: ShadeExtraColor } | null;
  nearlySame?: boolean;
}

async function openThermals(page: Page, shades: Shade[]) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const before: Partial<Shade>[] = [];
  const extraOf = (hex: string, role: "cold" | "warm"): ShadeExtraColor => ({ hex, role, setAt: "2026-12-28T10:00:00Z", checkedAt: null, checkedBy: null });
  const byId = (id: string) => shades.find((shade) => shade.id === id)!;
  const stateOf = (shade: Shade) => (shade.nearlySame ? "todo" : shade.shown ? "labeled" : shade.marked || shade.pictures === 0 ? "no-picture" : "todo");
  const listItem = (shade: Shade): ThermalLabelItem => ({
    shadeId: shade.id, brand: "Mooncat", name: shade.name, displayHex: shade.shown?.hex ?? "#50244C", extraColor: shade.shown?.extra ?? null,
    owners: shade.owners, imageCount: shade.pictures, imageUrl: shade.pictures ? "http://pictures.test/1.svg" : null, markedNoPicture: shade.marked, nearlySame: shade.nearlySame ?? false,
  });
  const queueItem = (shade: Shade): HexLabelQueueItem => ({
    shadeId: shade.id, brand: "Mooncat", name: shade.name, finishes: ["thermal"], finishesSource: "rule", productCategory: "color",
    productCategorySource: "rule", vendorHex: shade.shown?.hex ?? null, detectedHex: "#50244C", nameHex: null, hexAgreement: null,
    detectedHexConfidence: null, detectedHexMethod: null, flagged: false, vendorText: null, label: shade.label,
    images: Array.from({ length: shade.pictures }, (_, i) => ({ imageId: String(i + 1), url: `http://pictures.test/${i + 1}.svg`, swatchType: null, sourceUrl: null, isPrimary: i === 0 })),
    vendorHexSource: shade.shown ? "manual_label" : null, promotedLabelId: null, vendorHexPrevious: null, extraColor: shade.shown?.extra ?? null,
  });

  await page.route("http://pictures.test/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE, headers: { "Access-Control-Allow-Origin": "*" } })
  );
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/hex-labels-admin/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/hex-labels-admin/, "");
    const method = request.method();
    if (method !== "GET") calls.push({ method, path, body: request.postDataJSON() });
    if (path === "/queue") {
      return route.fulfill({ json: { items: [], nextCursor: null, total: 0, labeled: 0, pageSize: 20, disagreementThreshold: 0.1 } });
    }
    if (path === "/thermals") {
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      const count = (state: string) => shades.filter((shade) => stateOf(shade) === state).length;
      return route.fulfill({
        json: {
          items: shades.filter((shade) => stateOf(shade) === url.searchParams.get("state") && `mooncat ${shade.name}`.toLowerCase().includes(search)).map(listItem),
          counts: { todo: count("todo"), noPicture: count("no-picture"), labeled: count("labeled"), checked: shades.filter((shade) => shade.shown?.extra.checkedAt).length },
        },
      });
    }
    const [, , id, action, step] = path.split("/");
    const shade = byId(id);
    if (action === "two-colors") {
      // As the server: each change keeps what it replaced, and Undo gives exactly that back.
      if (step === "undo") {
        Object.assign(shade, before[Number((request.postDataJSON() as { undoId: string }).undoId) - 1]);
        return route.fulfill({ json: { shadeId: id, extraColor: shade.shown?.extra ?? null, undoId: null } });
      }
      before.push({ label: shade.label, shown: shade.shown, nearlySame: shade.nearlySame });
      const undoId = String(before.length);
      if (method === "DELETE") {
        shade.shown = null;
        shade.label = shade.label && { ...shade.label, extraColor: null };
        return route.fulfill({ json: { shadeId: id, extraColor: null, undoId } });
      }
      const body = request.postDataJSON() as HexLabelRequest;
      shade.nearlySame = false;
      shade.label = {
        trainingSampleId: `9${shade.id}`, shadeId: shade.id, hex: body.hex ?? null, unreliable: false, imageId: body.imageId ?? null, note: null,
        method: body.method ?? null, samplePoint: body.samplePoint ?? null, labeledByUserId: null, labeledAt: "2026-12-28T10:00:00Z",
        extraColor: { imageId: null, method: null, samplePoint: null, ...body.extraColor! },
      };
      shade.shown = { hex: body.hex!, extra: extraOf(body.extraColor!.hex, body.extraColor!.role) };
      return route.fulfill({ json: { shadeId: id, extraColor: shade.shown.extra, undoId } });
    }
    if (action === "no-picture") {
      shade.marked = method === "POST";
    } else if (action === "checked") {
      shade.shown!.extra = { ...shade.shown!.extra, checkedAt: "2026-12-28T11:00:00Z", checkedBy: "matt@example.test" };
      return route.fulfill({ json: { shadeId: id, extraColor: shade.shown!.extra } });
    }
    return route.fulfill({ json: queueItem(shade) });
  });
  await page.goto("/admin/?tab=hex-labeling");
  await page.getByRole("button", { name: "Thermals, two colors" }).click();
  return calls;
}

const shade = (id: string, name: string, more: Partial<Shade> = {}): Shade => ({
  id, name, owners: 0, pictures: 1, marked: false, label: null, shown: null, ...more,
});
const labeled = (id: string, name: string): Shade => {
  const point = (x: number) => ({ x, y: 0.5, size: 25, imageWidth: 400, imageHeight: 400 });
  return shade(id, name, {
    label: {
      trainingSampleId: `9${id}`, shadeId: id, hex: PLUM, unreliable: false, imageId: "1", note: null, method: "canvas", samplePoint: point(0.25),
      extraColor: { hex: PINK, role: "warm", imageId: "1", method: "canvas", samplePoint: point(0.75) }, labeledByUserId: null, labeledAt: "2026-12-28T10:00:00Z",
    },
    shown: { hex: PLUM, extra: { hex: PINK, role: "warm", setAt: "2026-12-28T10:00:00Z", checkedAt: null, checkedBy: null } },
  });
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function tapPicture(page: Page, x: number) {
  const canvas = page.getByTestId("hex-label-canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width * x, y: box.height / 2 } });
}

for (const [device, viewport] of [["375 px", { width: 375, height: 812 }], ["desktop", { width: 1280, height: 900 }]] as const) {
  test.describe(device, () => {
    test.use({ viewport, isMobile: device === "375 px", hasTouch: device === "375 px" });

    test("both colors are picked on the picture, shown as users see them, saved, and undone at once", async ({ page }) => {
      const calls = await openThermals(page, [shade("1", "Broken Promises", { owners: 2, pictures: 2 }), shade("2", "Never Found It", { pictures: 0 })]);
      await expect(page.getByRole("button", { name: "To label (1)" })).toBeVisible();
      await expect(page.getByRole("button", { name: "No picture (1)" })).toBeVisible();
      await expect(page.getByText("Owned by 2")).toBeVisible();
      await page.getByRole("button", { name: "Label Mooncat Broken Promises" }).click();

      await expect(page.getByRole("button", { name: "Save both colors" })).toBeDisabled();
      await tapPicture(page, 0.25);
      await expect(page.getByRole("status").filter({ hasText: "Now pick the warm color." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Pick warm" })).toHaveAttribute("aria-pressed", "true");
      await tapPicture(page, 0.75);
      const colors = page.getByRole("complementary", { name: "The two colors" });
      await expect(colors.getByText("Dark purple when cold, pale pink when warm")).toBeVisible();
      await expect(colors.getByTestId("as-users-see-it")).toBeVisible();
      await expect(page.getByTestId("color-pin")).toHaveCount(2);
      expect(await fits(page)).toBe(true);
      const save = page.getByRole("button", { name: "Save both colors" });
      if (device === "375 px") expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await save.click();

      await expect(page.getByText("Mooncat Broken Promises: both colors saved")).toBeVisible();
      await expect(page.getByRole("button", { name: "Labeled (1)" })).toBeVisible();
      const request = calls[0].body as HexLabelRequest;
      expect([request.hex, request.imageId, request.extraColor?.hex, request.extraColor?.role]).toEqual([PLUM, "1", PINK, "warm"]);
      expect(request.extraColor?.samplePoint?.x).toBeCloseTo(0.75, 1);
      expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual(["PUT /shades/1/two-colors"]);

      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByRole("button", { name: "To label (1)" })).toBeVisible();
      expect(calls.slice(1).map(({ method, path }) => `${method} ${path}`)).toEqual(["POST /shades/1/two-colors/undo"]);
      expect(calls[1].body).toEqual({ undoId: "1" });
    });

    test("two in a row: what the first save says never lies on the second one's controls, and can still be undone (#1152)", async ({ page }, info) => {
      const shades = [shade("1", "Broken Promises", { pictures: 1 }), shade("2", "Never Found It"), shade("3", "Third Time")];
      const calls = await openThermals(page, shades);
      const label = async (name: string) => {
        await page.getByRole("button", { name: `Label Mooncat ${name}` }).click();
        await page.getByRole("textbox", { name: "Cold color as a hex code" }).fill(PLUM);
        await page.getByRole("textbox", { name: "Warm color as a hex code" }).fill(PINK);
      };
      const save = page.getByRole("button", { name: "Save both colors" });
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await label("Broken Promises");
      await save.click();
      const said = page.getByRole("status").filter({ hasText: "Mooncat Broken Promises: both colors saved" });
      await expect(said).toBeInViewport();
      await expect(undo).toBeInViewport();
      await page.screenshot({ path: info.outputPath("saved-list.png") });

      await page.getByRole("button", { name: "Label Mooncat Never Found It" }).click();
      // Opened at its top, with the line above it.
      await expect(page.getByRole("button", { name: "Pick cold" })).toBeInViewport();
      await expect(undo).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath("next-editor.png") });
      await page.getByRole("textbox", { name: "Cold color as a hex code" }).fill(PLUM);
      await page.getByRole("textbox", { name: "Warm color as a hex code" }).fill(PINK);
      for (const name of ["Save both colors", "Cancel", "No picture shows both colors", "Swap cold and warm"]) {
        // At once: a message that has to go first would hold it.
        await page.getByRole("button", { name }).click({ trial: true, timeout: 2_000 });
      }
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("next-save.png") });
      expect(await fits(page)).toBe(true);
      await save.click({ timeout: 2_000 });
      await expect(page.getByRole("status").filter({ hasText: "Mooncat Never Found It: both colors saved" })).toBeVisible();
      await expect(said).toHaveCount(0);

      // The Undo is for the last one, also with the next editor open, which stays as it is.
      await label("Third Time");
      await undo.click();
      await expect(page.getByRole("status").filter({ hasText: "Mooncat Never Found It: undone" })).toBeVisible();
      await expect(undo).toHaveCount(0);
      expect(calls.at(-1)).toMatchObject({ path: "/shades/2/two-colors/undo", body: { undoId: "2" } });
      await expect(page.getByRole("textbox", { name: "Cold color as a hex code" })).toHaveValue(PLUM);
      await save.click({ timeout: 2_000 });
      await expect(page.getByRole("button", { name: "Labeled (2)" })).toBeVisible();
    });

    test("a label can be found, swapped and removed, each with one Undo", async ({ page }) => {
      const shades = [labeled("1", "Broken Promises"), labeled("2", "Never Found It")];
      const calls = await openThermals(page, shades);
      await page.getByRole("button", { name: "Labeled (2)" }).click();
      await expect(page.getByText("Dark purple when cold, pale pink when warm")).toHaveCount(2);
      await page.getByRole("searchbox", { name: "Search by brand or name" }).fill("never");
      await expect(page.getByRole("listitem").filter({ hasText: "Broken Promises" })).toHaveCount(0);

      await page.getByRole("button", { name: "Change Mooncat Never Found It" }).click();
      await expect(page.getByRole("button", { name: "Pick cold" })).toBeInViewport();
      await expect(page.getByLabel("Area to average")).toHaveValue("25");
      await expect(page.getByTestId("color-pin")).toHaveCount(2);
      await page.getByRole("button", { name: "Swap cold and warm" }).click();
      await expect(page.getByText("Dark purple when warm, pale pink when cold")).toBeVisible();
      await page.getByRole("button", { name: "Save both colors" }).click();
      await expect(page.getByText("Mooncat Never Found It: both colors saved")).toBeVisible();
      await expect(page.getByText("Dark purple when warm, pale pink when cold")).toBeVisible();
      expect([shades[1].shown?.hex, shades[1].shown?.extra.role]).toEqual([PLUM, "cold"]);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByText("Dark purple when cold, pale pink when warm")).toBeVisible();

      await page.getByRole("button", { name: "Remove the second color of Mooncat Never Found It" }).click();
      await expect(page.getByRole("button", { name: "Labeled (1)" })).toBeVisible();
      expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/shades/2/two-colors" });
      await page.getByRole("button", { name: "Undo" }).first().click();
      await expect(page.getByRole("button", { name: "Labeled (2)" })).toBeVisible();
      expect(shades[1].shown?.extra).toMatchObject({ hex: PINK, role: "warm" });
      expect(await fits(page)).toBe(true);
    });

    test("labels are checked one after another: looks right, or fix", async ({ page }) => {
      const calls = await openThermals(page, [labeled("1", "Broken Promises"), labeled("2", "Never Found It")]);
      await page.getByRole("button", { name: "Labeled (2)" }).click();
      await page.getByRole("button", { name: "Check 2 one by one" }).click();
      const review = page.getByTestId("thermal-review");
      await expect(review.getByRole("heading", { name: "Broken Promises" })).toBeVisible();
      await expect(review.getByTestId("color-pin")).toHaveCount(2);
      await expect(review.getByText("Dark purple when cold, pale pink when warm")).toBeVisible();
      expect(await fits(page)).toBe(true);
      await review.getByRole("button", { name: "Looks right" }).click();
      await expect(review.getByRole("heading", { name: "Never Found It" })).toBeVisible();
      expect(calls.at(-1)).toEqual({ method: "POST", path: "/shades/1/checked", body: { displayHex: PLUM, extraHex: PINK, role: "warm" } });

      await review.getByRole("button", { name: "Fix" }).click();
      await review.getByRole("button", { name: "Swap cold and warm" }).click();
      await review.getByRole("button", { name: "Save both colors" }).click();
      // The corrected pair is shown again, to be called right.
      await expect(review.getByText("Dark purple when warm, pale pink when cold")).toBeVisible();
      await review.getByRole("button", { name: "Looks right" }).click();
      await expect(page.getByText("2 of 2 called right just now.")).toBeVisible();
      await page.getByRole("button", { name: "Back to the list" }).click();
      await expect(page.getByText(/checked .* by matt@example.test/)).toHaveCount(2);
      await expect(page.getByRole("button", { name: /one by one/ })).toHaveCount(0);
    });
  });
}

test("a thermal without a picture of both states leaves the list, and can be put back", async ({ page }) => {
  await openThermals(page, [shade("1", "Broken Promises"), shade("2", "Never Found It", { pictures: 0 })]);
  await page.getByRole("button", { name: "Label Mooncat Broken Promises" }).click();
  await page.getByRole("button", { name: "No picture shows both colors" }).click();
  await expect(page.getByText("No thermal with a picture is waiting for its second color.")).toBeVisible();
  await page.getByRole("button", { name: "No picture (2)" }).click();
  await expect(page.getByText("no pictures")).toBeVisible();
  await page.getByRole("button", { name: "Put Mooncat Broken Promises back in the list" }).click();
  await expect(page.getByRole("button", { name: "To label (1)" })).toBeVisible();
});

test("two colors that are almost the same are not saved", async ({ page }) => {
  await openThermals(page, [shade("1", "Broken Promises")]);
  await page.getByRole("button", { name: "Label Mooncat Broken Promises" }).click();
  await page.getByRole("textbox", { name: "Cold color as a hex code" }).fill(PLUM);
  await page.getByRole("textbox", { name: "Warm color as a hex code" }).fill("#4E224A");
  await expect(page.getByText(/The two colors are almost the same/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save both colors" })).toBeDisabled();
});

test("a thermal without a picture is labeled from the bottle, by its codes", async ({ page }) => {
  const calls = await openThermals(page, [shade("1", "Broken Promises", { pictures: 0 })]);
  await page.getByRole("button", { name: "No picture (1)" }).click();
  await page.getByRole("button", { name: "Label Mooncat Broken Promises" }).click();
  await expect(page.getByText(/^Type the code of the cold color/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Pick from the screen" })).toBeVisible();
  await expect(page.getByLabel("Area to average")).toBeHidden();
  await expect(page.getByRole("button", { name: "No picture shows both colors" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Cold color as a hex code" }).fill(PLUM);
  await page.getByRole("textbox", { name: "Warm color as a hex code" }).fill(PINK);
  await page.getByRole("button", { name: "Save both colors" }).click();
  await expect(page.getByRole("button", { name: "Labeled (1)" })).toBeVisible();
  const request = calls[0].body as HexLabelRequest;
  expect([request.imageId, request.samplePoint, request.extraColor?.imageId, request.extraColor?.samplePoint]).toEqual([null, null, null, null]);
  // Checked like any other: there is no point to show, and the page says so.
  await page.getByRole("button", { name: "Labeled (1)" }).click();
  await page.getByRole("button", { name: "Check 1 one by one" }).click();
  await expect(page.getByText(/no point on a picture/)).toBeVisible();
  await page.getByRole("button", { name: "Looks right" }).click();
  await expect(page.getByText("1 of 1 called right just now.")).toBeVisible();
});

test("two colors that became nearly the same are to label again, and say why", async ({ page }) => {
  await openThermals(page, [{ ...labeled("1", "Broken Promises"), nearlySame: true }]);
  const row = page.getByRole("listitem").filter({ hasText: "Broken Promises" });
  await expect(row).toContainText("Its two colors are now nearly the same");
  await expect(row.getByRole("button", { name: "Label Mooncat Broken Promises" })).toBeVisible();
});
