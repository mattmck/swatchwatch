import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeInviteEmail, describeInviteResult } from "./invites";

describe("describeInviteResult", () => {
  it("says who was emailed, who was only added, and who was skipped", () => {
    assert.equal(describeInviteResult({ added: ["a@x.co"], alreadyInvited: [], emailsQueued: 1 }), "Invited 1 person. The emails go out within 5 minutes.");
    assert.equal(
      describeInviteResult({ added: ["a@x.co", "b@x.co"], alreadyInvited: ["c@x.co"], emailsQueued: 0 }),
      "Added 2 people to the list. Site email is off, so nobody was emailed. Already on the list, so not emailed again: c@x.co.",
    );
  });
});

describe("describeInviteEmail", () => {
  it("shows the latest email first, then when one was last sent", () => {
    const text = (emailStatus: Parameters<typeof describeInviteEmail>[0]["emailStatus"], emailSentAt: string | null) =>
      describeInviteEmail({ emailStatus, emailSentAt }, (value) => value);
    assert.equal(text("none", null), "Not sent");
    assert.equal(text("pending", "Monday"), "On its way");
    assert.equal(text("failed", "Monday"), "Failed to send");
    assert.equal(text("sent", "Monday"), "Sent Monday");
  });
});
