/**
 * Rapid Add's inventory mode (#533): a bin of bottles held up to a simulated camera one after
 * another. What we are sure about is added without a tap, the rest waits for the review pass. The
 * API is mocked in the browser and keeps a collection (`inventory-mode-mock.ts`).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";
import {
  installFakeCamera,
  mockInventoryApi,
  nameOf,
  nudgeBottle,
  showBottle,
  type Bottle,
} from "./inventory-mode-mock";
import { alerts, uploadFrontPhoto } from "./rapid-add-mock-api";

const mode = (page: Page) => page.getByRole("switch", { name: "Inventory mode" });
const shelf = (page: Page) => page.getByRole("region", { name: /This shelf/ });
const onShelf = (page: Page, name: string) => shelf(page).getByRole("listitem").filter({ hasText: name });
const notice = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const reviewButton = (page: Page) => page.getByRole("button", { name: /^Review \d+ waiting$/ }).first();
const card = (page: Page, title: string) => page.getByRole("region", { name: title });
const answer = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).click();

/** The bottles of the long run, with what should become of each. */
const BIN: Bottle[] = [
  { shade: "1" },
  { shade: "2", photos: 2 }, // the front does not say which: the bottom is asked for
  { shade: "3" },
  { shade: "4", lostAnswers: 1 }, // saved, but the answer is lost: the repeat must not add another
  { shade: "5" },
  { shade: "20" }, // 6: owned before the run
  { shade: "6" },
  { shade: "7" },
  { shade: "3" }, // 9: the third bottle again
  { shade: "21" }, // 10: on the wishlist
  { shade: "8" },
  { shade: "22", dupe: true }, // 12: close to one they own
  { pick: ["31", "32", "33"] }, // 13
  { shade: "9" },
  { create: { brand: "Tiny Brand", name: "Night" } }, // 15
  { unknown: true }, // 16
  { shade: "10" },
  { checkFails: "40" }, // 18
  { shade: "41", appears: { status: "archived", quantity: 0 } }, // 19
  { shade: "11" },
];

for (const { name, viewport } of [
  { name: "phone", viewport: { width: 375, height: 667 } },
  { name: "desktop", viewport: { width: 1280, height: 800 } },
]) {
  test.describe(name, () => {
    test.use({ viewport, permissions: ["camera"] });

    test("20 bottles: the sure ones go in by themselves, the rest is answered at the end", async ({ page }, info) => {
      test.setTimeout(240_000);
      await installFakeCamera(page);
      const api = await mockInventoryApi(page, {
        bottles: BIN,
        rows: { 20: { status: "owned", quantity: 1 }, 21: { status: "wishlist", quantity: 0 } },
      });
      await page.goto("/rapid-add/");
      await expect(mode(page)).not.toBeChecked();
      await mode(page).click();
      await expect(mode(page)).toBeChecked();
      await expect(page.getByLabel("Live camera preview")).toBeVisible();

      const hold = async (n: number, says: string | RegExp) => {
        await showBottle(page, n);
        await expect(notice(page, says).first(), `bottle ${n}`).toBeVisible();
      };
      await hold(1, `Added E2E ${nameOf("1")}`);
      expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 1 });
      // Undo on the line that says it was added.
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await expect(notice(page, `Took back E2E ${nameOf("1")}`)).toBeVisible();
      expect(api.inventory.has("1")).toBe(false);

      await showBottle(page, 2);
      await expect(page.getByText("Now the bottom")).toBeVisible();
      await hold(102, `Added E2E ${nameOf("2")}`);
      await hold(3, `Added E2E ${nameOf("3")}`);
      await hold(4, `Added E2E ${nameOf("4")}`);
      await hold(5, `Added E2E ${nameOf("5")}`);
      await hold(6, /Shade 20 waits for you: already in your collection/);
      await page.screenshot({ path: info.outputPath("held.png") });
      await hold(7, `Added E2E ${nameOf("6")}`);
      await page.screenshot({ path: info.outputPath("added.png") });
      if (name === "phone") {
        await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeInViewport({ ratio: 1 });
        await expect(reviewButton(page)).toBeInViewport({ ratio: 1 });
      }
      await hold(8, `Added E2E ${nameOf("7")}`);
      await hold(9, /Shade 3 waits for you: already in your collection/);
      await hold(10, /Shade 21 waits for you: on your wishlist/);
      await hold(11, `Added E2E ${nameOf("8")}`);
      await hold(12, /Shade 22 waits for you: close to one you own/);

      // The tab is closed and opened again half way through the bin.
      await page.reload();
      await expect(mode(page)).toBeChecked();
      await expect(page.getByRole("button", { name: "Review 4 waiting" }).first()).toBeVisible();
      await expect(page.getByText("7 added", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Live camera preview")).toBeVisible();

      await hold(13, /Read name waits for you: could be a few shades/);
      await hold(14, `Added E2E ${nameOf("9")}`);
      await hold(15, /Tiny Brand Night waits for you: not in the catalog/);
      await hold(16, /Smudged waits for you: we couldn't tell what it is/);
      await hold(17, `Added E2E ${nameOf("10")}`);
      await hold(18, /waits for you: looking it up didn't go through/);
      await hold(19, /Shade 41 waits for you: you had this one before/);
      await hold(20, `Added E2E ${nameOf("11")}`);

      // One scan per bottle and no photo too many, no card, and every add by the scan's own route.
      expect(api.count("POST", /\/frame$/)).toBe(21);
      expect(api.count("PUT", /^\/polishes\//)).toBe(0);
      const owned = () =>
        [...api.inventory]
          .filter(([, row]) => row.status === "owned")
          .map(([id, row]) => `${id}x${row.quantity}`)
          .sort();
      expect(owned()).toEqual(["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "20"].map((id) => `${id}x1`).sort());

      // Undo from the shelf is as exact.
      await onShelf(page, nameOf("5")).getByRole("button", { name: /^Undo/ }).click();
      await expect(onShelf(page, nameOf("5")).getByText("Taken back")).toBeVisible();
      expect(api.inventory.has("5")).toBe(false);

      await page.getByRole("button", { name: "Review 9 waiting" }).first().click();
      const ownedCard = card(page, "Already in your collection");
      await expect(ownedCard).toBeFocused();
      await expect(ownedCard.getByText("Bottle 1 of 9")).toBeVisible();
      await expect(ownedCard.getByText("You have 1 bottle. Bought another?")).toBeVisible();
      await page.screenshot({ path: info.outputPath("review.png") });
      await answer(page, "No, same bottle");
      await expect(page.getByText("Bottle 2 of 9")).toBeVisible();
      await answer(page, "Yes, add another bottle");
      await expect(page.getByText("Bottle 3 of 9")).toBeVisible();

      // Closed in the middle: the two answers are kept, and the other seven still wait.
      await page.reload();
      await page.getByRole("button", { name: "Review 7 waiting" }).first().click();
      await expect(card(page, "On your wishlist")).toBeVisible();
      await answer(page, "Yes, I bought it");
      await expect(card(page, "New to you, but close").getByText(/A close dupe of your OPI Cajun Shrimp/)).toBeVisible();
      await answer(page, "Don't add");

      await page.getByRole("list", { name: "Possible shades" }).getByRole("button", { name: nameOf("32") }).click();
      await expect(card(page, "You don't own this yet").getByText(`E2E — ${nameOf("32")}`)).toBeVisible();
      await answer(page, "Add it");

      const create = card(page, "Not in the catalog yet");
      await expect(create.getByLabel("Shade name")).toHaveValue("Night");
      await create.getByRole("button", { name: "Add to collection", exact: true }).click();

      await expect(card(page, "We couldn't tell what this is").getByText("Read off the bottle: Smudged")).toBeVisible();
      await answer(page, "Skip for now");
      await answer(page, "Look it up again");
      await expect(card(page, "You don't own this yet").getByText(`E2E — ${nameOf("40")}`)).toBeVisible();
      await answer(page, "Add it");
      await expect(card(page, "You had this one before")).toBeVisible();
      await answer(page, "Yes, add it");

      const summary = card(page, "That's this run");
      await expect(summary).toBeFocused();
      await expect(
        summary.getByText("9 added, 1 already owned, 6 added by hand, 1 not added, 2 taken back, 1 skipped"),
      ).toBeVisible();
      await page.screenshot({ path: info.outputPath("summary.png") });
      // The bottles added by themselves can still be taken back.
      await summary.getByRole("button", { name: `Undo: E2E — ${nameOf("2")}` }).click();
      await expect(summary.getByText(/^8 added, .*3 taken back/)).toBeVisible();

      expect(owned()).toEqual(
        ["3x2", ...["4", "6", "7", "8", "9", "10", "11", "20", "21", "32", "40", "41", "500"].map((id) => `${id}x1`)].sort(),
      );
      await answer(page, "Done");
      await expect(page.getByText("0 added", { exact: true })).toBeVisible();
      await expect(alerts(page)).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("at phone width", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("the hour's photo limit stops the run, keeps everything and says when to go on", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { shade: "2" }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(notice(page, `Added E2E ${nameOf("1")}`)).toBeVisible();

    api.cap.left = 0;
    api.cap.retryAfterSeconds = 4;
    await uploadFrontPhoto(page);
    await expect(alerts(page)).toHaveText(
      /That's all the photos for this hour\. Everything scanned so far is saved\. You can carry on at about \d+:\d\d/,
    );
    await expect(page.getByRole("button", { name: "Upload photo" })).toBeDisabled();
    await expect(onShelf(page, nameOf("1"))).toBeVisible();
    expect(api.count("POST", /\/frame$/)).toBe(2);

    // The photo that was refused is kept, and goes first.
    await expect(alerts(page)).toContainText("You can take photos again.");
    api.cap.left = Infinity;
    await answer(page, "Carry on");
    await expect(notice(page, `Added E2E ${nameOf("2")}`)).toBeVisible();
    expect(api.scans).toHaveLength(2);
  });

  test("switched off after the wait is over, the photo that was refused goes by itself", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    api.cap.left = 0;
    api.cap.retryAfterSeconds = 3;
    await uploadFrontPhoto(page);
    await expect(alerts(page)).toContainText("You can take photos again.");
    // In the run it waits for a tap, however long.
    await page.waitForTimeout(1_000);
    expect(api.count("POST", /\/frame$/)).toBe(1);
    api.cap.left = Infinity;
    await mode(page).click();
    await expect.poll(() => api.count("POST", /\/frame$/)).toBe(2);
    await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
    expect(api.count("POST", /auto-add$/)).toBe(0);
  });

  test("an add that does not get through waits, and is counted once when it had", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1", lostAnswers: 2 }, { shade: "2", lostAnswers: 2 }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(notice(page, /Shade 1 waits for you: adding it didn't go through/)).toBeVisible();
    await uploadFrontPhoto(page);
    await expect(notice(page, /Shade 2 waits for you: adding it didn't go through/)).toBeVisible();
    // Both did get there. "Add it" keeps one bottle, "Don't add" takes it out again.
    await reviewButton(page).click();
    await answer(page, "Add it");
    await expect(page.getByText("Bottle 2 of 2")).toBeVisible();
    await answer(page, "Don't add");
    await expect(card(page, "That's this run")).toBeVisible();
    expect([...api.inventory]).toEqual([["1", { status: "owned", quantity: 1 }]]);
  });

  test("an extra bottle whose answer was lost is counted once, also after a reload", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }], rows: { 1: { status: "owned", quantity: 1 } } });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await reviewButton(page).click();
    api.losing.saves = 1;
    await answer(page, "Yes, add another bottle");
    await expect(alerts(page)).toContainText("no connection");
    await page.reload();
    await reviewButton(page).click();
    await answer(page, "Yes, add another bottle");
    await expect(card(page, "That's this run")).toBeVisible();
    expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 2 });
  });

  test("an add that never got there asks again, and a polish added some other way stays", async ({ page }) => {
    const api = await mockInventoryApi(page, {
      bottles: [
        { shade: "1", neverArrives: 2 },
        { shade: "2", neverArrives: 2 },
        { shade: "3", neverArrives: 2 },
      ],
    });
    await page.goto("/rapid-add/");
    await mode(page).click();
    for (const shade of ["1", "2", "3"]) {
      await uploadFrontPhoto(page);
      await expect(notice(page, new RegExp(`Shade ${shade} waits for you: adding it didn't go through`))).toBeVisible();
    }
    // Two of them were added from the catalog meanwhile.
    api.write("2", { status: "owned", quantity: 1 });
    api.write("3", { status: "owned", quantity: 1 });
    await reviewButton(page).click();
    await answer(page, "Add it");
    await expect(page.getByText("Bottle 2 of 3")).toBeVisible();
    // Not this scan's work, so it is a question about a second bottle.
    await answer(page, "Add it");
    await expect(card(page, "Already in your collection").getByText(nameOf("2"))).toBeVisible();
    await answer(page, "No, same bottle");
    await answer(page, "Don't add");
    const summary = card(page, "That's this run");
    await expect(summary.getByText("1 added, 1 already owned, 1 not added")).toBeVisible();
    await expect(summary.getByRole("button", { name: /^Undo/ })).toHaveCount(1);
    expect([...api.inventory.keys()].sort()).toEqual(["1", "2", "3"]);
  });

  test("another answer after a save that got lost puts the polish back as it was", async ({ page }) => {
    const api = await mockInventoryApi(page, {
      bottles: [{ pick: ["31", "32"] }, { shade: "1" }],
      rows: { 1: { status: "owned", quantity: 3 }, 31: { status: "owned", quantity: 3 } },
    });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(notice(page, /could be a few shades/)).toBeVisible();
    await uploadFrontPhoto(page);
    await expect(notice(page, /already in your collection/)).toBeVisible();

    await reviewButton(page).click();
    await page.getByRole("button", { name: nameOf("31") }).click();
    api.losing.saves = 1;
    await answer(page, "Yes, add another bottle");
    await expect(alerts(page)).toContainText("no connection");
    expect(api.inventory.get("31")?.quantity).toBe(4);
    // It was the other shade: that one gets one bottle, and the first its three back.
    await answer(page, "Back to the list");
    await page.getByRole("button", { name: nameOf("32") }).click();
    expect(api.inventory.get("31")?.quantity).toBe(3);
    await answer(page, "Add it");
    await expect(page.getByText("Bottle 2 of 2")).toBeVisible();
    expect(api.inventory.get("32")).toEqual({ status: "owned", quantity: 1 });

    api.losing.saves = 1;
    await answer(page, "Yes, add another bottle");
    await expect(alerts(page)).toContainText("no connection");
    await answer(page, "No, same bottle");
    await expect(card(page, "That's this run")).toBeVisible();
    expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 3 });
  });

  test("Don't add leaves a polish the user has changed since, and says so", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1", dupe: true }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await reviewButton(page).click();
    api.losing.saves = 1;
    await answer(page, "Add it");
    await expect(alerts(page)).toContainText("no connection");
    // Rated in another tab, say.
    api.write("1", { status: "owned", quantity: 1 });
    await answer(page, "Don't add");
    await expect(alerts(page)).toContainText("the polish has changed since, so it stays as it is");
    await expect(card(page, "This bottle is dealt with already")).toBeVisible();
    expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 1 });
    await answer(page, "Next");
    await expect(page.getByText("0 added, 1 added by hand")).toBeVisible();
  });

  test("an Undo takes one of two bottles, and leaves a changed polish", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { shade: "2" }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(notice(page, `Added E2E ${nameOf("1")}`)).toBeVisible();
    await onShelf(page, nameOf("1")).getByRole("button", { name: /^I bought another/ }).click();
    await expect(onShelf(page, nameOf("1")).getByText("Bottle added · 2")).toBeVisible();
    await onShelf(page, nameOf("1")).getByRole("button", { name: /^Undo/ }).click();
    await expect(notice(page, `Took back one E2E ${nameOf("1")}. You still have 1.`)).toBeVisible();
    expect(api.inventory.get("1")?.quantity).toBe(1);

    await uploadFrontPhoto(page);
    await expect(notice(page, `Added E2E ${nameOf("2")}`)).toBeVisible();
    api.write("2", { status: "owned", quantity: 1 });
    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await expect(notice(page, `You've changed E2E ${nameOf("2")} since, so it stays in your collection.`)).toBeVisible();
    expect(api.inventory.get("2")?.quantity).toBe(1);
  });

  test("a barcode product without a shade is saved by its scan, once", async ({ page }) => {
    const api = await mockInventoryApi(page, {
      bottles: [{ sku: "Gift Set A", conflict: true }, { sku: "Gift Set A" }],
    });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(notice(page, /Gift Set A waits for you: needs a tap to add/)).toBeVisible();
    expect(api.count("POST", /auto-add$/)).toBe(0);
    await reviewButton(page).click();
    // A wishlist entry needs a shade.
    await expect(page.getByRole("button", { name: "Wishlist" })).toHaveCount(0);
    await answer(page, "Add it");
    await answer(page, "Keep scanning");
    expect(api.inventory.get("sku")?.quantity).toBe(1);

    await uploadFrontPhoto(page);
    await expect(notice(page, /Gift Set A waits for you: already in your collection/)).toBeVisible();
    await reviewButton(page).click();
    await answer(page, "Yes, add another bottle");
    await expect(page.getByText("0 added, 2 added by hand")).toBeVisible();
    expect(api.inventory.get("sku")?.quantity).toBe(2);
  });

  test("a brand that disagrees holds a match, and is said before a new shade is made", async ({ page }) => {
    const api = await mockInventoryApi(page, {
      bottles: [
        { shade: "1", conflict: true },
        { create: { brand: "Typed Brand", name: "Night" }, conflict: true },
        { pick: ["31"], conflict: true },
      ],
    });
    await page.goto("/rapid-add/");
    await mode(page).click();
    for (const says of [/not the brand you typed/, /not in the catalog/, /could be a few shades/]) {
      await uploadFrontPhoto(page);
      await expect(notice(page, says)).toBeVisible();
    }
    expect(api.count("POST", /auto-add$/)).toBe(0);
    await reviewButton(page).click();
    await answer(page, "Don't add");
    const create = card(page, "Not in the catalog yet");
    await expect(create.getByText("You said Typed Brand, but this bottle reads Read Brand.")).toBeVisible();
    await create.getByRole("button", { name: "Switch to Read Brand" }).click();
    await create.getByRole("button", { name: "Add to collection", exact: true }).click();
    await expect(card(page, "Which one is it?").getByText("You typed Typed Brand, but this bottle reads Read Brand.")).toBeVisible();
    await answer(page, "None of these");
    await expect(create.getByRole("button", { name: "Switch to Read Brand" })).toBeVisible();
    expect(api.sent.find((call) => call.method === "POST" && call.path === "/polishes")?.body?.brand).toBe("Read Brand");
  });

  test("Clear takes what it says, and is not there when there is nothing to take", async ({ page }) => {
    await mockInventoryApi(page, { bottles: [{ shade: "1" }, { unknown: true }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    await expect(onShelf(page, nameOf("1"))).toBeVisible();
    await expect(page.getByRole("button", { name: /^Clear/ })).toHaveCount(0);
    await page.getByRole("button", { name: "End run" }).click();
    await answer(page, "Done");
    await uploadFrontPhoto(page);
    await expect(notice(page, /we couldn't tell what it is/)).toBeVisible();
    await answer(page, "Clear finished");
    await expect(onShelf(page, nameOf("1"))).toHaveCount(0);
    await expect(shelf(page).getByText("Waiting for you", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Clear/ })).toHaveCount(0);
  });

  test("the same words twice are announced twice, and the focus never gets lost", async ({ page }) => {
    await mockInventoryApi(page, { bottles: [{ unknown: true }, { unknown: true }, { shade: "1" }, { shade: "2" }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await uploadFrontPhoto(page);
    const line = notice(page, /we couldn't tell what it is/).locator("span").first();
    await line.evaluate((element) => element.setAttribute("data-old", ""));
    await uploadFrontPhoto(page);
    await expect(page.getByRole("button", { name: "Review 2 waiting" }).first()).toBeVisible();
    await expect(page.locator("[data-old]")).toHaveCount(0);
    await expect(line).toBeVisible();

    await uploadFrontPhoto(page);
    await page.getByRole("button", { name: "Undo", exact: true }).first().press("Enter");
    await expect(reviewButton(page)).toBeFocused();
    await uploadFrontPhoto(page);
    await onShelf(page, nameOf("2")).getByRole("button", { name: /^Undo/ }).press("Enter");
    await expect(onShelf(page, nameOf("2")).getByRole("button", { name: /^Add/ })).toBeFocused();

    await reviewButton(page).press("Enter");
    await page.getByRole("button", { name: "Back to scanning" }).press("Enter");
    await expect(reviewButton(page)).toBeFocused();
    await reviewButton(page).press("Enter");
    await answer(page, "Skip for now");
    await answer(page, "Skip for now");
    await page.getByRole("button", { name: "Done" }).press("Enter");
    await expect(mode(page)).toBeFocused();
  });

  test("two open tabs keep each other's waiting bottles", async ({ page, context }) => {
    await mockInventoryApi(page, { bottles: [{ unknown: true }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    const other = await context.newPage();
    await mockInventoryApi(other, { bottles: [{ shade: "1" }], rows: { 1: { status: "owned", quantity: 1 } } });
    await other.goto("/rapid-add/");
    await expect(mode(other)).toBeChecked();
    await uploadFrontPhoto(page);
    await expect(page.getByRole("button", { name: "Review 1 waiting" }).first()).toBeVisible();
    await expect(other.getByRole("button", { name: "Review 1 waiting" }).first()).toBeVisible();
    await uploadFrontPhoto(other);
    await expect(page.getByRole("button", { name: "Review 2 waiting" }).first()).toBeVisible();
  });

  test("the review works by keyboard alone", async ({ page }) => {
    const api = await mockInventoryApi(page, {
      bottles: [{ shade: "1" }, { pick: ["31", "32"] }],
      rows: { 1: { status: "wishlist", quantity: 0 } },
    });
    await page.goto("/rapid-add/");
    await mode(page).focus();
    await page.keyboard.press("Space");
    await expect(mode(page)).toBeChecked();
    // It moves above the camera, and takes the focus along.
    await expect(mode(page)).toBeFocused();
    await uploadFrontPhoto(page);
    await expect(notice(page, /on your wishlist/)).toBeVisible();
    await uploadFrontPhoto(page);
    await expect(notice(page, /could be a few shades/)).toBeVisible();

    await reviewButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(card(page, "On your wishlist")).toBeFocused();
    const press = async (label: string | RegExp) => {
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press("Tab");
        const focused = page.locator(":focus");
        if (await focused.filter({ hasText: label }).count()) return page.keyboard.press("Enter");
      }
      throw new Error(`${label} was not reached with Tab`);
    };
    await press("Yes, I bought it");
    await expect(card(page, "Which one is it?")).toBeFocused();
    await press(nameOf("32"));
    await expect(card(page, "You don't own this yet")).toBeFocused();
    await press("Add it");
    await expect(card(page, "That's this run")).toBeFocused();
    expect([...api.inventory.keys()].sort()).toEqual(["1", "32"]);
  });

  test("with the mode off nothing changes: a match asks, and a list that was passed on is not kept", async ({ page }) => {
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { pick: ["31", "32"] }] });
    await page.goto("/rapid-add/");
    await expect(mode(page)).not.toBeChecked();
    // The switch leaves the shutter where it was, above it, and stays there when it is on (#1039).
    const upload = page.getByRole("button", { name: "Upload photo" });
    const isBelow = async () => (await mode(page).boundingBox())!.y > (await upload.boundingBox())!.y;
    expect(await isBelow()).toBe(true);
    await mode(page).click();
    await expect(page.getByText("0 added")).toBeVisible();
    expect(await isBelow()).toBe(true);
    await mode(page).click();
    await expect(mode(page)).not.toBeChecked();
    await uploadFrontPhoto(page);
    await expect(card(page, "You don't own this yet")).toBeVisible();
    await answer(page, "Scan next");
    await uploadFrontPhoto(page);
    await expect(card(page, "Which one is it?")).toBeVisible();
    await answer(page, "Scan next");
    await expect(shelf(page).getByRole("listitem").filter({ hasText: /Shade 3/ })).toHaveCount(0);
    expect(api.count("POST", /auto-add$/)).toBe(0);
    expect(api.inventory.size).toBe(0);
  });

  test("with the feature off there is no switch, and what already waits can still be answered", async ({ page }) => {
    await mockInventoryApi(page, { bottles: [{ shade: "9" }], feature: false });
    await page.addInitScript(() => {
      if (localStorage.getItem("swatchwatch.rapid-add.shelf:1")) return;
      const entry = { captureId: "c1", run: "r1", firstScannedAt: 1, lastScannedAt: 1, scanCount: 1 };
      const waiting = {
        ...entry,
        key: "capture:c1",
        verdict: "wishlist",
        shadeId: "21",
        display: "E2E — Shade 21",
        hold: { reason: "wishlist", state: "waiting" },
      };
      localStorage.setItem("swatchwatch.rapid-add.shelf:1", JSON.stringify({ savedAt: Date.now(), entries: [waiting] }));
      // The mode was on when the feature was taken away.
      localStorage.setItem("swatchwatch.rapid-add.inventory-mode:1", JSON.stringify({ on: true, run: "r1", aloud: false }));
    });
    await page.goto("/rapid-add/");
    await expect(reviewButton(page)).toBeVisible();
    await expect(mode(page)).toHaveCount(0);
    await uploadFrontPhoto(page);
    await expect(card(page, "You don't own this yet")).toBeVisible();
    await answer(page, "Scan next");
    await reviewButton(page).click();
    await answer(page, "Yes, I bought it");
    await expect(card(page, "That's this run")).toBeVisible();
  });
});

for (const viewport of [
  { width: 375, height: 667 },
  { width: 667, height: 375 },
  { width: 1280, height: 800 },
]) {
  test(`a toast and what the last bottle came to do not cover each other, ${viewport.width} x ${viewport.height}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }] });
    // A toast from another page: logging a mani, with an Undo of its own.
    const json = (body: unknown) => ({ headers: { "Access-Control-Allow-Origin": "*" }, json: body });
    await page.route("**/api/config/flags", (route) =>
      route.fulfill(
        json({
          flags: { bottleCapture: true, shareableWishlist: false, shareableLooks: false },
          features: { ...allUserFeatures(false), maniLog: true, inventoryMode: true },
        }),
      ),
    );
    const polish = { id: "8", shadeId: "8", brand: "OPI", name: "Big Apple Red", vendorHex: "#C4113C", finishes: ["creme"] };
    const owned = { ...polish, productCategory: "color", status: "owned", quantity: 1, createdAt: "2026-12-01T00:00:00Z" };
    await page.route("**/api/polishes?*", (route) =>
      route.fulfill(json({ polishes: [owned], total: 1, page: 1, pageSize: 25 })),
    );
    await page.route(/\/api\/manicures(\?.*)?$/, (route) =>
      route.request().method() === "POST"
        ? route.fulfill(json({ id: "1", wornOn: "2026-12-27", polishes: [], wearStats: [] }))
        : route.fallback(),
    );
    await page.goto("/polishes/?status=owned");
    await page.evaluate(() =>
      localStorage.setItem("swatchwatch.rapid-add.inventory-mode:1", JSON.stringify({ on: true, run: "r1", aloud: false })),
    );
    await page.getByRole("button", { name: /^Log today's mani/ }).first().click();
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    // Held open, as by a finger on it.
    await page.locator("[data-sonner-toaster]").dispatchEvent("mouseover");
    await page
      .locator('nav[aria-label="Main"]')
      .getByRole("link", { name: "Rapid Add", exact: true })
      .filter({ visible: true })
      .click();
    await uploadFrontPhoto(page);
    const line = notice(page, `Added E2E ${nameOf("1")}`).first();
    await expect(line).toBeVisible();
    await expect(toast).toBeVisible();

    const onTop = (element: Locator) =>
      element.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
    const undo = page.getByRole("button", { name: "Undo", exact: true }).and(page.locator("main button")).first();
    // Where the run has scrolled to, and with the page at its top again.
    for (const at of ["run", "top"]) {
      if (at === "top") await page.evaluate(() => window.scrollTo(0, 0));
      // A run sits with the camera's card at the top of the screen.
      else await page.getByText("1 added", { exact: true }).evaluate((node) => window.scrollBy(0, node.getBoundingClientRect().top - 30));
      await expect(async () => {
        const [a, b, c] = [await toast.boundingBox(), await line.boundingBox(), await undo.boundingBox()];
        for (const box of [b, c]) {
          const apart = a!.y >= box!.y + box!.height || a!.y + a!.height <= box!.y || a!.x >= box!.x + box!.width;
          expect(apart, `${at}: ${JSON.stringify([a, box])}`).toBe(true);
        }
        expect(a!.y + a!.height, `${at}: the toast is on screen`).toBeLessThanOrEqual(viewport.height);
      }).toPass({ timeout: 5_000 });
      expect(await onTop(toast.getByRole("button", { name: "Undo" }))).toBe(true);
      await page.screenshot({ path: info.outputPath(`${at}.png`) });
    }
    await undo.scrollIntoViewIfNeeded();
    expect(await onTop(undo)).toBe(true);
    await undo.click();
    await expect.poll(() => api.inventory.size).toBe(0);
  });
}

test.describe("the bottle still in the hand", () => {
  test.use({ viewport: { width: 375, height: 667 }, permissions: ["camera"] });

  test("is not scanned again after it was added, nor after Undo; and what was undone is asked about", async ({ page }) => {
    test.setTimeout(150_000);
    await installFakeCamera(page);
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { shade: "1" }, { shade: "2", photos: 2 }, { shade: "3" }] });
    await page.goto("/rapid-add/");
    await mode(page).click();
    await expect(page.getByLabel("Live camera preview")).toBeVisible();
    await showBottle(page, 1);
    await expect(notice(page, `Added E2E ${nameOf("1")}`)).toBeVisible();
    const stays = async (scans: number) => {
      for (let i = 0; i < 2; i += 1) {
        await nudgeBottle(page);
        await page.waitForTimeout(2_500);
      }
      expect(api.scans).toHaveLength(scans);
    };
    await stays(1);
    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await expect(notice(page, "Took back")).toBeVisible();
    await stays(1);
    expect(api.inventory.size).toBe(0);

    // Put down and held up again, it is read as the same wrong thing: that is not added a second time.
    await showBottle(page, 1);
    await expect(notice(page, /Shade 1 waits for you: you took this one back/)).toBeVisible();
    expect(api.inventory.size).toBe(0);

    // Two sides: turning the bottle back to its front is no new bottle either.
    await showBottle(page, 5);
    await expect(page.getByText("Now the bottom")).toBeVisible();
    await showBottle(page, 105);
    await expect(notice(page, `Added E2E ${nameOf("2")}`)).toBeVisible();
    await stays(3);
    // The next one goes in by itself.
    await showBottle(page, 9);
    await expect(notice(page, `Added E2E ${nameOf("3")}`)).toBeVisible();
    expect(api.count("POST", /\/frame$/)).toBe(5);
  });
});

test.describe("barcode", () => {
  test.use({ permissions: ["camera"] });

  test("a barcode held up to the camera adds its bottle once, while it stays in view", async ({ page }) => {
    // The camera shows the same barcode all the time (playwright.config.ts).
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }] });
    await page.addInitScript(() => {
      localStorage.setItem("swatchwatch.rapid-add.inventory-mode:1", JSON.stringify({ on: true, run: "r1", aloud: false }));
    });
    await page.goto("/rapid-add/");
    await expect(notice(page, `Added E2E ${nameOf("1")}`)).toBeVisible();
    await page.waitForTimeout(6_000);
    expect(api.count("POST", /\/check$/)).toBe(1);
    expect(api.inventory.get("1")).toEqual({ status: "owned", quantity: 1 });
  });
});
