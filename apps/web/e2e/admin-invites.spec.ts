/** Admin → Invites (#1177). The API is mocked in the browser. */
import { expect, test, type Page } from "@playwright/test";

const invitation = (invitationId: number, email: string, more = {}) => ({
  invitationId, email, invitedAt: "2026-12-29T18:00:00Z", joined: false, emailStatus: "sent", emailSentAt: "2026-12-29T18:05:00Z", ...more,
});

async function openInvites(page: Page, more = {}) {
  const state = { invitations: [invitation(1, "ann@example.com", { joined: true }), invitation(2, "bo@example.com")] };
  const calls: string[] = [];
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/invitations-admin**", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { ...state, emailOn: true, openSignUp: false, ...more } });
    const { emails } = request.postDataJSON();
    calls.push(`invite ${emails}`);
    const added = emails.filter((email: string) => !state.invitations.some((known) => known.email === email));
    state.invitations.unshift(...added.map((email: string, i: number) => invitation(10 + i, email, { emailStatus: "pending", emailSentAt: null })));
    return route.fulfill({ json: { added, alreadyInvited: emails.filter((email: string) => !added.includes(email)), emailsQueued: added.length } });
  });
  await page.route("**/api/invitations-admin/**", (route) => {
    const request = route.request();
    calls.push(`${request.method()} ${new URL(request.url()).pathname.split("invitations-admin/")[1]}`);
    if (request.method() === "DELETE") state.invitations = state.invitations.filter(({ invitationId }) => !request.url().endsWith(`/${invitationId}`));
    return route.fulfill({ json: { result: "queued", removed: true } });
  });
  await page.goto("/admin/?tab=invites");
  await expect(page.getByText("2 invited, 1 joined")).toBeVisible();
  return calls;
}

test("a pasted list is checked, confirmed, sent and shown", async ({ page }) => {
  const calls = await openInvites(page);
  const box = page.getByRole("textbox", { name: "Invite people" });
  await box.fill("Cy <cy@example.com>\nbo@example.com\nDee");
  await expect(page.getByText("Not an email address: Dee.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite 2 people" })).toBeDisabled();
  await box.fill("Cy <cy@example.com>\nbo@example.com");
  await page.getByRole("button", { name: "Invite 2 people" }).click();
  await expect(page.getByRole("dialog")).toContainText("cy@example.com");
  expect(calls).toEqual([]);
  await page.getByRole("dialog").getByRole("button", { name: "Send invites" }).click();
  await expect(page.getByText("Invited 1 person. The emails go out within 5 minutes. Already on the list, so not emailed again: bo@example.com.")).toBeVisible();
  await expect(page.getByRole("row", { name: /cy@example\.com/ })).toContainText("On its way");
  await expect(box).toHaveValue("");
  expect(calls).toEqual(["invite cy@example.com,bo@example.com"]);
});

test("send again and remove act on that person; somebody who joined is not emailed again", async ({ page }) => {
  const calls = await openInvites(page);
  await expect(page.getByRole("button", { name: "Email ann@example.com" })).toHaveCount(0);
  await page.getByRole("button", { name: "Email bo@example.com" }).click();
  await expect(page.getByText("Another email to bo@example.com goes out within 5 minutes.")).toBeVisible();
  await page.getByRole("button", { name: "Remove bo@example.com" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("bo@example.com is off the list.")).toBeVisible();
  await expect(page.getByText("1 invited, 1 joined")).toBeVisible();
  expect(calls).toEqual(["POST 2/send", "DELETE 2"]);
});

test("says when nothing is emailed and when sign-up is open to everyone", async ({ page }) => {
  await openInvites(page, { emailOn: false, openSignUp: true });
  await expect(page.getByText("Site email is off, so people are added to the list but not emailed.")).toBeVisible();
  await expect(page.getByText("Sign-up is open to everyone here")).toBeVisible();
});

test("a long address does not push the buttons out of view", async ({ page }) => {
  const long = "someone.with.a.very.long.name+swatchwatch-beta-tester@mail.subdomain.example.com";
  await openInvites(page, { invitations: [invitation(1, "ann@example.com", { joined: true }), invitation(2, long)] });
  const buttons = ["Email", "Remove"].map((action) => page.getByRole("button", { name: `${action} ${long}` }));
  for (const width of [375, 1024, 1440]) {
    await page.setViewportSize({ width, height: 812 });
    await buttons[1].scrollIntoViewIfNeeded();
    // scrollIntoViewIfNeeded may also scroll the table sideways; people should not have to.
    await page.locator("[data-slot=table-container]").evaluate((table) => { table.scrollLeft = 0; });
    for (const button of buttons) await expect(button).toBeInViewport({ ratio: 1 });
  }
});
