import { expect, test, type Page, type Route } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/**
 * The public share pages (`/w`, `/l`) as a stranger sees them, and the owner's controls, at phone width
 * and on a desktop. The API is answered here, so the server's two share flags do not matter.
 */
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";
const NEXT_TOKEN = TOKEN.replace("A", "B");
const LOOK_KEY = "berry-gradient:1,3,10";
const DATE = "2026-12-01T00:00:00.000Z";

const wish = (n: number) => ({ brand: "OPI", name: `Wish ${n}`, finishes: ["creme"], hex: n === 2 ? null : "#F7D6E0", imageUrl: null });
const WISHLIST = { displayName: "Sam", items: [wish(1), wish(2)], totalCount: 2 };
const LOOK = {
  displayName: "Sam",
  templateId: "berry-gradient",
  vibe: { occasion: "date", mood: "bold", finish: null },
  steps: [
    { role: "base", brand: "Essie", name: "Berry Nights", finishes: ["creme"], hex: "#8B1E3F", imageUrl: null },
    { role: "accent", brand: null, name: null, finishes: [], hex: "#F7D6E0", imageUrl: null },
  ],
};

type Answer = { status?: number; json?: unknown } | "abort";
const PAGES = {
  wishlist: { url: `/w/?token=${TOKEN}`, api: "**/api/shared-wishlist", ready: WISHLIST, title: "Sam's wishlist" },
  look: { url: `/l/?token=${TOKEN}`, api: "**/api/shared-look", ready: LOOK, title: "Berry Gradient" },
} as const;

const fulfill = (route: Route, answer: Answer) =>
  answer === "abort" ? route.abort() : route.fulfill({ status: answer.status ?? 200, json: answer.json ?? { error: "x" } });

const main = (page: Page) => page.getByRole("main");

/** Links, buttons and inputs smaller than 44 px either way, and how far the page scrolls sideways. */
const layout = (page: Page) =>
  page.evaluate(() => ({
    sideways: document.documentElement.scrollWidth - window.innerWidth,
    small: [...document.querySelectorAll("header a, main a, main button, main input, footer a")]
      .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 43.5 || box.height < 43.5))
      .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
  }));

for (const { name, phone, use } of [
  { name: "phone", phone: true, use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } },
  { name: "desktop", phone: false, use: { viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false } },
]) {
  test.describe(name, () => {
    test.use(use);

    for (const thing of ["wishlist", "look"] as const) {
      const { url, api, ready, title } = PAGES[thing];

      test(`a shared ${thing} opens without a sign-in, and its token is only in the request's body`, async ({ page }) => {
        const requests: { url: string; body: string | null; authorization?: string }[] = [];
        page.on("request", (request) => {
          if (!request.url().includes("/api/")) return;
          requests.push({ url: request.url(), body: request.postData(), authorization: request.headers().authorization });
        });
        await page.route(api, (route) => fulfill(route, { json: ready }));
        await page.goto(url);
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        await expect(page.getByRole("link", { name: "See how it works" })).toHaveAttribute("href", "/");
        const reads = requests.filter((request) => request.body?.includes(TOKEN));
        expect(reads.length).toBeGreaterThan(0);
        // Someone who is signed in reads it like anyone else (their own account is asked for by the app).
        for (const read of reads) expect(read.authorization).toBeUndefined();
        for (const request of requests) expect(request.url).not.toContain(TOKEN);
        const { sideways, small } = await layout(page);
        expect(sideways).toBeLessThanOrEqual(0);
        if (phone) expect(small).toEqual([]);
      });

      test(`a ${thing} that fails to load can be tried again`, async ({ page }) => {
        let answer: Answer = { status: 500 };
        await page.route(api, (route) => fulfill(route, answer));
        await page.goto(url);
        await expect(main(page).getByRole("alert")).toContainText(`We couldn't load this ${thing}`);
        answer = "abort";
        await main(page).getByRole("button", { name: "Try again" }).click();
        await expect(main(page).getByRole("alert")).toContainText(`We couldn't load this ${thing}`);
        answer = { status: 429 };
        await main(page).getByRole("button", { name: "Try again" }).click();
        await expect(main(page).getByRole("alert")).toContainText("Try again in a minute");
        if (phone) expect((await layout(page)).small).toEqual([]);
        answer = { json: ready };
        await main(page).getByRole("button", { name: "Try again" }).click();
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      });

      test(`a ${thing} link that opens nothing says so, with nothing to try again`, async ({ page }) => {
        let answer: Answer = { json: ready };
        await page.route(api, (route) => fulfill(route, answer));
        await page.goto(url);
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        answer = { status: thing === "look" ? 410 : 404 };
        await page.reload();
        await expect(main(page).getByRole("alert")).toContainText(thing === "look" ? "has turned the link off" : "turned off or replaced");
        await expect(page.getByRole("heading", { level: 1, name: title })).toHaveCount(0);
        await expect(main(page).getByRole("button")).toHaveCount(0);
        await expect(page.getByRole("link", { name: "See how it works" })).toBeVisible();

        await page.goto(url.replace(TOKEN, "cut-off"));
        await expect(main(page).getByRole("alert")).toContainText(`doesn't open a ${thing}`);
      });
    }

    test("colors are named in words, and an empty or a cut wishlist says so", async ({ page }) => {
      let answer: Answer = { json: WISHLIST };
      await page.route(PAGES.wishlist.api, (route) => fulfill(route, answer));
      await page.goto(PAGES.wishlist.url);
      const cards = main(page).getByRole("list").getByRole("listitem");
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText("Pale pink");
      await expect(cards.nth(1)).toContainText("Color not known");
      await expect(main(page)).toContainText("2 polishes");
      await expect(main(page)).not.toContainText("#F7D6E0");

      answer = { json: { ...WISHLIST, totalCount: 734, items: Array.from({ length: 500 }, (_, n) => wish(n + 3)) } };
      await page.reload();
      await expect(main(page)).toContainText("Showing 500 of 734 polishes");
      await expect(cards).toHaveCount(500);

      answer = { json: { displayName: null, items: [], totalCount: 0 } };
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "A SwatchWatch wishlist" })).toBeVisible();
      await expect(main(page)).toContainText("This wishlist is empty right now");
    });

    test("the owner shares, checks, replaces and turns off the wishlist link", async ({ page }) => {
      let link: string | null = null;
      let displayName: string | null = null;
      let failing = true;
      const sent: string[] = [];
      await mockApp(page, { shareableWishlist: true });
      await page.route("**/api/wishlist-share**", (route) => {
        const request = route.request();
        const method = request.url().endsWith("/rotate") ? "ROTATE" : request.method();
        if (failing) return route.fulfill({ status: 500, json: { error: "relation wishlist_share does not exist" } });
        if (method !== "GET") sent.push(method);
        if (!link && (method === "PATCH" || method === "ROTATE")) {
          return route.fulfill({ status: 404, json: { error: "off", code: "share_off" } });
        }
        if (method === "POST" || method === "PATCH") displayName = request.postDataJSON().displayName;
        if (method === "POST") link = TOKEN;
        if (method === "ROTATE") link = NEXT_TOKEN;
        if (method === "DELETE") link = null;
        return route.fulfill({
          json: {
            enabled: link !== null,
            token: link,
            path: link && `/w/?token=${link}`,
            displayName: link && displayName,
            wishlistCount: 2,
            hiddenCount: 0,
            createdAt: link && DATE,
            rotatedAt: link && DATE,
          },
        });
      });
      await page.addInitScript(() => {
        const shared: ShareData[] = [];
        Object.assign(window, { shared });
        Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => void shared.push(data) });
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void shared.push({ text }) } });
      });

      await page.goto("/polishes/?status=wishlist");
      await expect(page.getByText("We couldn't check whether your wishlist is shared.")).toBeVisible();
      failing = false;
      const card = page.locator("[data-slot=card]", { hasText: "Share your wishlist" });
      await card.getByRole("button", { name: "Try again" }).click();

      await card.getByLabel("Display name").fill("Sam");
      await card.getByRole("button", { name: "Create share link" }).click();
      const preview = card.getByRole("link", { name: /See what others see/ });
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${TOKEN}$`));
      await expect(preview).toHaveAttribute("target", "_blank");
      await expect(preview).toBeFocused();
      if (phone) expect((await layout(page)).sideways).toBeLessThanOrEqual(0);

      await card.getByRole("button", { name: "Share", exact: true }).click();
      await card.getByRole("button", { name: "Copy link" }).click();
      const url = await preview.getAttribute("href");
      const shared = () => page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared);
      await expect.poll(shared).toEqual([{ title: "Sam's wishlist", url }, { text: url }]);

      const question = card.getByRole("group", { name: "Replace link" });
      await card.getByRole("button", { name: "Replace link" }).click();
      await expect(question).toContainText("The old one stops working right away");
      await question.getByRole("button", { name: "Keep the old link" }).click();
      await expect(card.getByRole("button", { name: "Replace link" })).toBeFocused();
      expect(sent).toEqual(["POST"]);
      await card.getByRole("button", { name: "Replace link" }).click();
      await question.getByRole("button", { name: "Replace link" }).click();
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${NEXT_TOKEN}$`));

      await card.getByRole("button", { name: "Turn off link" }).click();
      const off = card.getByRole("group", { name: "Turn off link" });
      await expect(off).toContainText("stops working right away for everyone you sent it to");
      await off.getByRole("button", { name: "Turn off link" }).click();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeFocused();
      expect(sent).toEqual(["POST", "ROTATE", "DELETE"]);

      // Turned off in another tab: saving a name here must not share the wishlist again.
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toBeVisible();
      link = null;
      await card.getByLabel("Display name").fill("Alex");
      await card.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByText("Sharing was already turned off")).toBeVisible();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      expect(link).toBeNull();
    });

    test("with sharing off on the server there is no share card", async ({ page }) => {
      await mockApp(page, { shareableWishlist: false });
      await page.route("**/api/wishlist-share", (route) =>
        route.fulfill({ status: 404, json: { error: "off", code: "feature_disabled" } })
      );
      await page.goto("/polishes/?status=wishlist");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.getByText("Share your wishlist")).toHaveCount(0);
      await expect(page.getByText("whether your wishlist is shared")).toHaveCount(0);
    });

    test("a look's share dialog says when the link can't be checked, and turns a live one off", async ({ page }) => {
      let failing = true;
      let live = true;
      await mockApp(page, { shareableLooks: true });
      const status = () => ({
        lookKey: LOOK_KEY,
        enabled: live,
        token: live ? TOKEN : null,
        path: live ? `/l/?token=${TOKEN}` : null,
        displayName: null,
        createdAt: DATE,
        revokedAt: live ? null : DATE,
      });
      await page.route(/\/api\/look-share(\?.*)?$/, (route) => {
        if (failing) return route.fulfill({ status: 500, json: { error: "x" } });
        if (route.request().method() === "GET") return route.fulfill({ json: { shares: live ? [status()] : [] } });
        if (route.request().method() === "DELETE") live = false;
        return route.fulfill({ json: status() });
      });
      await page.goto(`/polishes/looks/?view=saved&look=${encodeURIComponent(LOOK_KEY)}`);
      await page.getByRole("button", { name: "Share link" }).click();
      const dialog = page.getByRole("dialog", { name: "Share Berry Gradient" });
      await expect(dialog.getByRole("alert")).toContainText("We couldn't check whether this look is shared.");
      failing = false;
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog.getByRole("link", { name: /See what others see/ })).toHaveAttribute("href", new RegExp(`/l/\\?token=${TOKEN}$`));
      await dialog.getByRole("button", { name: "Turn off link" }).click();
      const question = dialog.getByRole("group", { name: "Turn off link" });
      await expect(question).toContainText("If you share this look again later, it gets a new link.");
      await question.getByRole("button", { name: "Turn off link" }).click();
      await expect(dialog.getByRole("button", { name: "Create share link" })).toBeVisible();
      expect(live).toBe(false);
    });
  });
}

/** What the owner's pages need besides the share routes: the flags, an empty collection and one saved look. */
async function mockApp(page: Page, flags: { shareableWishlist?: boolean; shareableLooks?: boolean }) {
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: {
        flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: false, ...flags },
        features: allUserFeatures(true),
      },
    })
  );
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 250 } }));
  await page.route(/\/api\/looks(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        looks: [
          {
            id: LOOK_KEY,
            templateId: "berry-gradient",
            name: "Berry Gradient",
            vibe: { occasion: "date", mood: "bold", finish: null, ownedOnly: false },
            savedAt: DATE,
            steps: [{ role: "base", label: "Base", hex: "#8B1E3F", source: "template" }],
          },
        ],
      },
    })
  );
}
