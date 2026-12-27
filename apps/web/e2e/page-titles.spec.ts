import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/** Every signed-in page has a browser title of its own (#1014), after a load and after a click. */

const TITLES: Record<string, string> = {
  "/dashboard/": "Dashboard",
  "/polishes/": "Polishes",
  "/polishes/looks/": "Looks",
  "/polishes/search/": "Color Search",
  "/polishes/match/": "Photo Match",
  "/polishes/gaps/": "Gap Map",
  "/polishes/import/": "Import a Spreadsheet",
  "/polishes/new/": "Add Polish",
  "/polishes/detail/": "Polish",
  "/manis/": "Mani Log",
  "/account/": "Account",
  "/rapid-add/": "Rapid Add",
  "/admin/": "Admin",
  "/admin/jobs/": "Admin Jobs",
};
/** Lead straight to /admin. */
const REDIRECTS = ["/admin/reference-data/"];

const APP = path.join(__dirname, "../src/app");

/** The routes below a folder of `src/app`, route groups left out of the address. */
function routesIn(folder: string, address: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || entry.name === "components") return [];
    const inside = path.join(folder, entry.name);
    const route = entry.name.startsWith("(") ? address : `${address}${entry.name}/`;
    return [...(existsSync(path.join(inside, "page.tsx")) ? [route] : []), ...routesIn(inside, route)];
  });
}

const features = (page: Page, on: boolean) =>
  page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(on) } }));

test("the list above has every signed-in route", () => {
  const signedIn = [...routesIn(path.join(APP, "(app)"), "/"), ...routesIn(path.join(APP, "(admin)"), "/"), "/rapid-add/"];
  expect([...Object.keys(TITLES), ...REDIRECTS].sort()).toEqual(signedIn.sort());
  expect(new Set(Object.values(TITLES)).size).toBe(Object.keys(TITLES).length);
});

for (const [route, title] of Object.entries(TITLES)) {
  test(`${route} is "${title}"`, async ({ page }) => {
    await features(page, true);
    await page.goto(route);
    await expect(page).toHaveTitle(`${title} · SwatchWatch`);
  });
}

test("the title follows clicks and Back, with the polish's name on its page", async ({ page }) => {
  await features(page, true);
  await page.goto("/dashboard/");
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  for (const name of ["Looks", "Polishes"]) {
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveTitle(`${name} · SwatchWatch`);
  }
  const card = page.getByTestId("polish-card").first();
  const name = await card.getByRole("link").filter({ hasText: /\S/ }).first().innerText();
  await card.getByRole("link").filter({ hasText: /\S/ }).first().click();
  await expect(page).toHaveURL(/\/polishes\/detail\//);
  await expect(page).toHaveTitle(new RegExp(`\\S ${name.trim()} · SwatchWatch$`));
  // It stays when everything else has loaded.
  await page.waitForLoadState("networkidle").catch(() => {});
  await expect(page).toHaveTitle(new RegExp(`\\S ${name.trim()} · SwatchWatch$`));

  await page.goBack();
  await expect(page).toHaveTitle("Polishes · SwatchWatch");
  await nav.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveTitle("Dashboard · SwatchWatch");
});

test("a name with more spaces than the browser keeps is a title too", async ({ page }) => {
  await features(page, true);
  await page.route(/\/api\/polishes\/7$/, (route) =>
    route.fulfill({ json: { id: "7", shadeId: "7", brand: "OPI", name: " Big  Apple\tRed ", status: "owned", quantity: 1 } })
  );
  await page.goto("/polishes/detail/?id=7");
  await expect(page).toHaveTitle("OPI Big Apple Red · SwatchWatch");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("editing is not adding, and a feature that is off is not named", async ({ page }) => {
  await features(page, false);
  await page.goto("/polishes/new/?id=1");
  await expect(page).toHaveTitle("Edit Polish · SwatchWatch");
  for (const route of ["/polishes/gaps/", "/polishes/new/"]) {
    await page.goto(route);
    await expect(page.getByText("This isn't available yet")).toBeVisible();
    await expect(page, route).toHaveTitle("Not available · SwatchWatch");
  }
});
