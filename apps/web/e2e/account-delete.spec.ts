import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/** "Delete my account" to its end (#539, #1042), through the real API as a user made for each test. */

interface Db {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, string>[] }>;
}
const functionsRequire = createRequire(path.join(__dirname, "../../../packages/functions/package.json"));
const { pgConfig } = functionsRequire("./tests/helpers/catalog-barcode.cjs") as { pgConfig: () => object };
const { Client } = functionsRequire("pg") as { Client: new (config: object) => Db };

let db: Db;
let userId: string;

test.beforeEach(async ({ context, page }) => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-account-delete-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Leaving Tester')
     RETURNING user_id::text AS id`,
    [handle]
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);
  // The page signs in as the dev user; its requests are sent as the user of this test instead.
  await context.setExtraHTTPHeaders({ Authorization: `Bearer dev:${userId}` });
  await page.goto("/dashboard/");
  await page.goto("/account/");
  await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Leaving Tester");
});

test.afterEach(async () => {
  await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await db.end();
});

const dialog = (page: Page) => page.getByTestId("delete-account-dialog");
const users = async () => (await db.query(`SELECT 1 FROM app_user WHERE user_id = $1`, [userId])).rows.length;

async function confirmDelete(page: Page) {
  await page.getByRole("button", { name: "Delete account" }).click();
  await dialog(page).getByRole("button", { name: /^Continue/ }).click();
  await dialog(page).getByRole("textbox").fill("DELETE");
  await dialog(page).getByRole("button", { name: /^Delete/ }).click();
}

test("a deleted account is signed out, on the landing page", async ({ page }) => {
  await confirmDelete(page);
  // The dialog's step back in the history must not call this off.
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await expect(page.getByText("Signing you out…")).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(page, "and it stays there").toHaveURL(/^https?:\/\/[^/]+\/$/);
  expect(await users()).toBe(0);
});

test("while it deletes, Back twice does not leave the page", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/account", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    await held;
    await route.fulfill({ status: 500, json: { error: "Internal server error" } });
  });
  await confirmDelete(page);
  await expect(dialog(page).getByRole("button", { name: /^Deleting/ })).toBeVisible();
  for (let press = 0; press < 3; press += 1) {
    await page.evaluate(() => window.history.back());
    await page.waitForTimeout(150);
  }
  await expect(page).toHaveURL(/\/account\/$/);
  await expect(dialog(page)).toBeVisible();

  // Nothing was deleted: it can be closed again, and one Back leaves the page.
  answer();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/account\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  expect(await users()).toBe(1);
});
