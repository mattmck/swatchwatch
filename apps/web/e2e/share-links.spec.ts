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

/** A look of a set the API computes: its page is named from the id and the colors. */
const TREND_LOOK = {
  ...LOOK,
  templateId: "arriving-now-0a1b2c3d-french",
  steps: [
    { ...LOOK.steps[1], role: "base", hex: "#1F4D2E" },
    LOOK.steps[1],
    { ...LOOK.steps[1], hex: "#1F3A93" },
  ],
};
const TREND_SET = {
  id: "arriving-now",
  title: "Arriving now",
  whyNow: "Dark green stands out.",
  kind: "arrivals",
  window: null,
  stops: [
    { name: "dark green", lab: { L: 0.38, a: -0.06, b: 0.02 } },
    { name: "pale pink", lab: { L: 0.86, a: 0.05, b: 0.02 } },
    { name: "dark blue", lab: { L: 0.39, a: 0, b: -0.15 } },
  ],
  finishes: [],
  looks: [{ style: "french", base: 0, accents: [1, 2] }],
  vibe: { occasion: "everyday", mood: "bold" },
  source: "computed",
  reviewedOn: "2026-12-27",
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
        await expect(page.getByRole("link", { name: "See what it does" })).toHaveAttribute("href", "/");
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
        await expect(page.getByRole("link", { name: "See what it does" })).toBeVisible();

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

    test("a shared look from Trending now has its own name, description and labels", async ({ page }) => {
      await page.route(PAGES.look.api, (route) => fulfill(route, { json: TREND_LOOK }));
      await page.goto(PAGES.look.url);
      await expect(page.getByRole("heading", { level: 1, name: "Arriving now: French tips" })).toBeVisible();
      await expect(main(page)).toContainText("Dark green nails with pale pink tips and one dark blue accent nail.");
      const polishes = page.getByRole("region", { name: "Polishes" }).getByRole("listitem");
      await expect(polishes.nth(1)).toContainText("Tip");
      await expect(polishes.nth(2)).toContainText("Accent nail");
    });

    test("Share link works from Trending now while the links load and after they fail", async ({ page }) => {
      let failing = true;
      let fail: () => void = () => {};
      const held = new Promise<void>((resolve) => (fail = resolve));
      await mockApp(page, { shareableLooks: true });
      await page.route("**/api/looks/trends", (route) => route.fulfill({ json: { sets: [TREND_SET] } }));
      await page.route("**/api/look-share", async (route) => {
        const request = route.request();
        if (request.method() === "POST") {
          const { lookKey } = request.postDataJSON();
          return route.fulfill({ json: { lookKey, enabled: true, token: TOKEN, path: `/l/?token=${TOKEN}`, displayName: null, createdAt: DATE, revokedAt: null } });
        }
        await held;
        return failing ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fulfill({ json: { shares: [] } });
      });
      await page.goto("/polishes/looks/?view=trending");
      await page.getByRole("button", { name: "Show looks for Arriving now" }).click();
      const card = page.getByRole("article", { name: "Arriving now: French tips" });
      await card.getByRole("button", { name: /^More for/ }).click();
      await page.getByRole("menuitem", { name: "Share link" }).click();
      const dialog = page.getByRole("dialog", { name: "Share Arriving now: French tips" });
      await expect(dialog).toContainText("Checking this look’s link");
      fail();
      await expect(dialog.getByRole("alert")).toContainText("We couldn't check whether this look is shared.");
      failing = false;
      await dialog.getByRole("button", { name: "Try again" }).click();
      await dialog.getByRole("button", { name: "Create share link" }).click();
      await expect(dialog.getByRole("link", { name: /See what others see/ })).toBeVisible();
    });

    test("the owner shares, checks, replaces and turns off the wishlist link", async ({ page }) => {
      let link: string | null = null;
      let displayName: string | null = null;
      let failing = true;
      /** Does what was asked, then loses the answer. */
      let loseAnswer = false;
      /** Holds back the answer to the next status request, as it is now. */
      let heldBack: Promise<void> | null = null;
      const sent: string[] = [];
      const names: unknown[] = [];
      await mockApp(page, { shareableWishlist: true, wishlist: 2 });
      await page.route("**/api/wishlist-share**", async (route) => {
        const request = route.request();
        const method = request.url().endsWith("/rotate") ? "ROTATE" : request.method();
        if (failing) return route.fulfill({ status: 500, json: { error: "relation wishlist_share does not exist" } });
        if (method !== "GET") sent.push(method);
        if (!link && (method === "PATCH" || method === "ROTATE")) {
          return route.fulfill({ status: 404, json: { error: "off", code: "share_off" } });
        }
        if (method === "POST") names.push(request.postDataJSON());
        if (method === "POST" || method === "PATCH") displayName = request.postDataJSON().displayName ?? null;
        if (method === "POST") link = TOKEN;
        if (method === "ROTATE") link = NEXT_TOKEN;
        if (method === "DELETE") link = null;
        if (loseAnswer) {
          loseAnswer = false;
          return route.fulfill({ status: 500, json: { error: "x" } });
        }
        const wait = method === "GET" ? heldBack : null;
        const answer = {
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
        };
        await wait;
        return route.fulfill(answer);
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
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("button", { name: "Share your wishlist" }).click();
      const card = page.getByRole("dialog", { name: "Share your wishlist" });
      // Before there is a link: what sharing shows. Afterwards the link comes first (#1017).
      await expect(card).toHaveAccessibleDescription(/^Anyone with the link can see the brand, shade, finish.+They can't see your email/);

      await card.getByLabel("Display name").fill("Sam");
      await card.getByRole("button", { name: "Create share link" }).click();
      const preview = card.getByRole("link", { name: /See what others see/ });
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${TOKEN}$`));
      await expect(preview).toHaveAttribute("target", "_blank");
      await expect(preview).toBeFocused();
      if (phone) expect((await layout(page)).sideways).toBeLessThanOrEqual(0);
      await expect(card).toHaveAccessibleDescription("Anyone with the link can see your wishlist, without signing in.");
      const privacy = card.getByText(/They can't see your email/);
      await expect(privacy).toBeHidden();
      await card.getByText("What people can see").click();
      await expect(privacy).toBeVisible();

      await card.getByRole("button", { name: "Share", exact: true }).click();
      await card.getByRole("button", { name: "Copy link" }).click();
      const url = await preview.getAttribute("href");
      const shared = () => page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared);
      await expect.poll(shared).toEqual([{ title: "Sam's wishlist", url }, { text: url }]);
      await expect(page.getByText("Link copied"), "said once").toHaveCount(1);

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

      // A status asked for before a change, answered after it, does not bring the old link back.
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${TOKEN}$`));
      let release: () => void = () => {};
      heldBack = new Promise<void>((resolve) => (release = resolve));
      const reads = () => page.waitForRequest((r) => r.url().endsWith("/api/wishlist-share") && r.method() === "GET");
      const late = page.waitForResponse((r) => r.url().endsWith("/api/wishlist-share") && r.request().method() === "GET");
      await Promise.all([reads(), page.evaluate(() => window.dispatchEvent(new Event("online")))]);
      await card.getByRole("button", { name: "Replace link" }).click();
      await question.getByRole("button", { name: "Replace link" }).click();
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${NEXT_TOKEN}$`));
      release();
      await (await late).finished();
      heldBack = null;
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${NEXT_TOKEN}$`));
      await card.getByRole("button", { name: "Turn off link" }).click();
      await off.getByRole("button", { name: "Turn off link" }).click();
      names.length = 0;

      // Without a name nothing is said about it: a link that is live after all keeps its own.
      await card.getByLabel("Display name").fill("");
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${TOKEN}$`));
      expect(names).toEqual([{}]);

      // Replaced, but the answer was lost: the old link is not offered any more.
      loseAnswer = true;
      await card.getByRole("button", { name: "Replace link" }).click();
      await question.getByRole("button", { name: "Replace link" }).click();
      await expect(page.getByText("Couldn't confirm that the link was replaced.")).toBeVisible();
      await expect(preview).toHaveAttribute("href", new RegExp(`/w/\\?token=${NEXT_TOKEN}$`));

      // Turned off in another tab: saving a name here must not share the wishlist again.
      link = null;
      await card.getByLabel("Display name").fill("Alex");
      await card.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByText("Sharing was already turned off")).toBeVisible();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      expect(link).toBeNull();
      await expect(page.getByRole("button", { name: "Share your wishlist", includeHidden: true })).toHaveCount(1);

      // Turned off in another tab, then copied here: not called copied (#1017).
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toBeVisible();
      link = null;
      await card.getByRole("button", { name: "Copy link" }).click();
      await expect(page.getByText("That link no longer works")).toBeVisible();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      // Turned off there, then turned off again here: off, and said so.
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toBeVisible();
      link = null;
      await card.getByRole("button", { name: "Turn off link" }).click();
      await off.getByRole("button", { name: "Turn off link" }).click();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      expect(link).toBeNull();
      // A replace that answers after the link was turned off does not bring it back.
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toBeVisible();
      let answerReplace: () => void = () => {};
      const slow = new Promise<void>((resolve) => (answerReplace = resolve));
      const replaced = { enabled: true, token: NEXT_TOKEN, path: `/w/?token=${NEXT_TOKEN}`, displayName: null, wishlistCount: 2, hiddenCount: 0, createdAt: DATE, rotatedAt: DATE };
      await page.route("**/api/wishlist-share/rotate", async (route) => {
        await slow;
        await route.fulfill({ json: replaced });
      });
      await card.getByRole("button", { name: "Replace link" }).click();
      await question.getByRole("button", { name: "Replace link" }).click();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await page.getByRole("button", { name: /^Link is on/ }).click();
      await card.getByRole("button", { name: "Turn off link" }).click();
      await off.getByRole("button", { name: "Turn off link" }).click();
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      const late2 = page.waitForResponse("**/api/wishlist-share/rotate");
      answerReplace();
      await (await late2).finished();
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
      // Turned off while the user was in the other tab: right as soon as they are back.
      await card.getByRole("button", { name: "Create share link" }).click();
      await expect(preview).toBeVisible();
      link = null;
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(card.getByRole("button", { name: "Create share link" })).toBeVisible();
    });

    test("the wishlist comes first, and sharing it is one button (#1017)", async ({ page }) => {
      let live = false;
      await mockApp(page, { shareableWishlist: true, wishlist: 3 });
      await page.route("**/api/wishlist-share", (route) =>
        route.fulfill({
          json: { enabled: live, token: live ? TOKEN : null, path: live ? `/w/?token=${TOKEN}` : null, displayName: null, wishlistCount: 3, hiddenCount: 0, createdAt: null, rotatedAt: null },
        })
      );
      await page.goto("/polishes/?status=wishlist");
      const share = page.getByRole("button", { name: "Share your wishlist" });
      await expect(share).toBeVisible();
      const first = page.getByText("Wish 1", { exact: true }).locator("visible=true").first();
      const top = (await first.boundingBox())!.y;
      expect(top, "the first polish is on the first screen").toBeLessThan(500);
      if (phone) expect((await layout(page)).small.filter((text) => /share/i.test(text))).toEqual([]);

      await share.click();
      const dialog = page.getByRole("dialog", { name: "Share your wishlist" });
      await expect(dialog.getByRole("button", { name: "Create share link" })).toBeVisible();
      await page.goBack();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/status=wishlist/);
      await expect(share).toBeFocused();

      live = true;
      await page.reload();
      await expect(page.getByRole("button", { name: /^Link is on/ })).toBeVisible();
    });

    test("an empty wishlist offers no sharing, but a link that is on can be turned off (#1017)", async ({ page }) => {
      let live = false;
      await mockApp(page, { shareableWishlist: true });
      await page.route("**/api/wishlist-share", (route) => {
        if (route.request().method() === "DELETE") live = false;
        return route.fulfill({
          json: { enabled: live, token: live ? TOKEN : null, path: live ? `/w/?token=${TOKEN}` : null, displayName: null, wishlistCount: 0, hiddenCount: 0, createdAt: null, rotatedAt: null },
        });
      });
      const asked = page.waitForResponse("**/api/wishlist-share");
      await page.goto("/polishes/?status=wishlist");
      await asked;
      await expect(page.getByText("Nothing on your wishlist yet")).toBeVisible();
      await expect(page.getByRole("button", { name: /share|link is on/i })).toHaveCount(0);

      live = true;
      await page.reload();
      await page.getByRole("button", { name: /^Link is on/ }).click();
      const dialog = page.getByRole("dialog", { name: "Share your wishlist" });
      await dialog.getByRole("button", { name: "Turn off link" }).click();
      await dialog.getByRole("group", { name: "Turn off link" }).getByRole("button", { name: "Turn off link" }).click();
      await expect(dialog.getByRole("button", { name: "Create share link" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: /share|link is on/i })).toHaveCount(0);
    });

    test("with sharing off on the server there is no share button", async ({ page }) => {
      await mockApp(page, { shareableWishlist: false });
      await page.route("**/api/wishlist-share", (route) =>
        route.fulfill({ status: 404, json: { error: "off", code: "feature_disabled" } })
      );
      await page.goto("/polishes/?status=wishlist");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("button", { name: /share/i })).toHaveCount(0);
      await expect(page.getByText("whether your wishlist is shared")).toHaveCount(0);
    });

    test("a look's share dialog says when the link can't be checked, and turns a live one off", async ({ page }) => {
      let failing = true;
      let live = true;
      let loseAnswer = false;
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
        if (loseAnswer) {
          loseAnswer = false;
          return route.fulfill({ status: 500, json: { error: "x" } });
        }
        return route.fulfill({ json: status() });
      });
      await page.goto(`/polishes/looks/?view=saved&look=${encodeURIComponent(LOOK_KEY)}`);
      await page.getByRole("button", { name: "Share link" }).click();
      const dialog = page.getByRole("dialog", { name: "Share Berry Gradient" });
      await expect(dialog.getByRole("alert")).toContainText("We couldn't check whether this look is shared.");
      failing = false;
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog.getByRole("link", { name: /See what others see/ })).toHaveAttribute("href", new RegExp(`/l/\\?token=${TOKEN}$`));
      // With a link, what people can see is folded away below it (#1042), as in the wishlist's dialog.
      const note = dialog.getByText("They can't see your email");
      await expect(note).toBeHidden();
      await dialog.getByText("What people can see").click();
      await expect(note).toBeVisible();
      await dialog.getByRole("button", { name: "Turn off link" }).click();
      const question = dialog.getByRole("group", { name: "Turn off link" });
      await expect(question).toContainText("If you share this look again later, it gets a new link.");
      // The answer is lost, so the dialog looks again instead of still offering the link.
      loseAnswer = true;
      await question.getByRole("button", { name: "Turn off link" }).click();
      await expect(page.getByText("Couldn't confirm that the link is off.")).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Create share link" })).toBeVisible();
      expect(live).toBe(false);
    });

    test("the look dialog closes when the server says sharing is off", async ({ page }) => {
      await mockApp(page, { shareableLooks: true });
      let answer: () => void = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route("**/api/look-share", async (route) => {
        await held;
        await route.fulfill({ status: 404, json: { error: "off", code: "feature_disabled" } });
      });
      await page.goto(`/polishes/looks/?view=saved&look=${encodeURIComponent(LOOK_KEY)}`);
      const open = page.getByRole("button", { name: "Share link" });
      await open.click();
      const dialog = page.getByRole("dialog", { name: "Share Berry Gradient" });
      await expect(dialog).toContainText("Checking this look’s link");
      answer();
      await expect(dialog).toHaveCount(0);
      await expect(open).toHaveCount(0);
      await expect(page.getByRole("dialog", { name: "Berry Gradient" })).toBeVisible();
    });

    test("a list of links asked for before a look was removed is asked for again", async ({ page }) => {
      await mockApp(page, { shareableLooks: true });
      let lists = 0;
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const link = { lookKey: LOOK_KEY, enabled: true, token: TOKEN, path: `/l/?token=${TOKEN}`, displayName: null, createdAt: DATE, revokedAt: null };
      let shares = [link];
      await page.route("**/api/look-share", async (route) => {
        lists += 1;
        const answer = { json: { shares } };
        await held;
        await route.fulfill(answer);
      });
      await Promise.all([page.waitForRequest("**/api/look-share"), page.goto("/polishes/looks/?view=saved")]);
      await page.getByRole("button", { name: /^Remove Berry Gradient/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Remove look" }).click();
      await expect(page.getByText("Removed Berry Gradient")).toBeVisible();
      // The link went with the look, and so it is not back when the look is.
      shares = [];
      const before = lists;
      release();
      await expect.poll(() => lists).toBeGreaterThan(before);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByRole("button", { name: "Open Berry Gradient" })).toBeVisible();
      await expect(page.getByText("Has a share link")).toHaveCount(0);
    });

    test("removing a look asks about its link also while nobody knows whether it has one", async ({ page }) => {
      let answer: { status: number; json: unknown } = { status: 500, json: { error: "x" } };
      await mockApp(page, { shareableLooks: true });
      await page.route("**/api/look-share", (route) => route.fulfill(answer));
      const question = page.getByRole("dialog");
      const keepIt = async () => {
        await question.getByRole("button", { name: "Cancel" }).click();
        // A reload from outside the page a few milliseconds after the click can meet the dialog's step on its
        // way out of the history, which no page can prevent; one of the app's own is in `back-closes.spec.ts`.
        await expect(question).toHaveCount(0);
      };
      const remove = page.getByRole("button", { name: /^Remove Berry Gradient/ });
      const loaded = () => page.waitForResponse("**/api/look-share");

      await Promise.all([loaded(), page.goto("/polishes/looks/?view=saved")]);
      await remove.click();
      await expect(question).toContainText("Remove Berry Gradient?");
      await expect(question).toContainText("If it has a share link, that link will stop working.");
      await keepIt();

      answer = { status: 200, json: { shares: [{ lookKey: LOOK_KEY, enabled: true, token: TOKEN, path: `/l/?token=${TOKEN}`, displayName: null, createdAt: DATE, revokedAt: null }] } };
      await page.reload();
      await expect(page.getByText("Has a share link")).toBeVisible();
      await remove.click();
      await expect(question).toContainText("Its share link will stop working.");
      await keepIt();

      // Known to have none: nothing to ask.
      answer = { status: 200, json: { shares: [] } };
      await Promise.all([loaded(), page.reload()]);
      const removed = page.waitForRequest((request) => request.method() === "DELETE" && request.url().includes("/api/looks?"));
      await remove.click();
      await removed;
      await expect(question).toHaveCount(0);
    });
  });
}

/** What the owner's pages need besides the share routes: the flags, a list of polishes (empty unless asked) and one saved look. */
async function mockApp(
  page: Page,
  { wishlist = 0, ...flags }: { shareableWishlist?: boolean; shareableLooks?: boolean; /** Polishes on every list. */ wishlist?: number }
) {
  const polishes = Array.from({ length: wishlist }, (_, i) => ({
    id: String(i + 1),
    shadeId: String(i + 1),
    brand: "OPI",
    name: `Wish ${i + 1}`,
    color: "Pink",
    vendorHex: "#F7D6E0",
    finishes: ["creme"],
    status: "wishlist",
    quantity: 0,
    createdAt: DATE,
    updatedAt: DATE,
  }));
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: {
        flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: false, ...flags },
        features: allUserFeatures(true),
      },
    })
  );
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes, total: wishlist, page: 1, pageSize: 250 } }));
  await page.route(/\/api\/looks(\?.*)?$/, (route) => {
    if (route.request().method() === "POST") {
      return route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), savedAt: DATE } });
    }
    return route.fulfill({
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
    });
  });
}
