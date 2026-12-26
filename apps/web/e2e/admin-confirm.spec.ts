import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

/** Every admin question is asked in the page: an embedded browser pane answers "no" to window.confirm unseen. */
async function openAdmin(page: Page, tab: string) {
  await page.addInitScript(() => {
    window.confirm = () => false;
  });
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto(`/admin/?tab=${tab}`);
}

const user = (userId: number, displayName: string) => ({
  userId, displayName, email: `${displayName.toLowerCase()}@example.test`, handle: null, role: "user", state: "active",
  linkedExternalIds: [], inventoryCount: userId, submissionCount: 0, captureSessionCount: 0,
});

test("a merge names both people first, and Cancel merges nothing", async ({ page }) => {
  await openAdmin(page, "users");
  let merges = 0;
  for (const person of [user(3, "Ada"), user(4, "Bo")]) {
    await page.route(`**/api/users-admin/${person.userId}`, (route) => route.fulfill({ json: { user: person, identities: [], auditEvents: [] } }));
  }
  await page.route("**/api/users-admin/merge", (route) => {
    merges += 1;
    return route.fulfill({ json: { message: "Merged", mergedInventoryRows: 3, mergedIdentityRows: 1, mergedSubmissionRows: 0, mergedCaptureRows: 0 } });
  });
  await page.getByLabel("User ID to delete").fill("3");
  await page.getByLabel("User ID to keep").fill("4");
  await page.getByRole("button", { name: "Merge…" }).click();
  const question = page.getByRole("dialog");
  await expect(question).toContainText("Ada (ada@example.test), #3, 3 polishes");
  await expect(question).toContainText("Bo (bo@example.test), #4, 4 polishes");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Merge…" })).toBeEnabled();
  expect(merges).toBe(0);

  await page.getByRole("button", { name: "Merge…" }).click();
  await question.getByRole("button", { name: "Merge and delete" }).click();
  await expect(page.getByText("Inventory moved: 3")).toBeVisible();
  expect(merges).toBe(1);
});

test("a failed user list says so, and not that there are no users", async ({ page }) => {
  await openAdmin(page, "users");
  await expect(page.getByRole("alert").filter({ hasText: /\w/ }).first()).toBeVisible();
  await expect(page.getByText("No users found.")).toHaveCount(0);
});

test("Escape in a question over another dialog closes only the question", async ({ page }) => {
  await openAdmin(page, "users");
  const ada = user(3, "Ada");
  const patches: unknown[] = [];
  await page.route("**/api/users-admin?*", (route) => route.fulfill({ json: { users: [ada], total: 1 } }));
  await page.route("**/api/users-admin/3", (route) => {
    if (route.request().method() === "PATCH") patches.push(route.request().postDataJSON());
    return route.fulfill({ json: { user: ada, identities: [], auditEvents: [] } });
  });
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByRole("button", { name: "Manage" }).click();
  await page.getByLabel("Suspended").click();
  await page.getByRole("button", { name: "Save changes" }).click();
  const question = page.getByRole("dialog", { name: "Suspend ada@example.test?" });
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  // Opened fully: in its first moments the dialog below still takes the Escape key.
  await question.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "User #3" })).toBeVisible();
  expect(patches).toEqual([]);
});
