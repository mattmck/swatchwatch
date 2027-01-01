import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { createOffWishlist } from "./off-wishlist";
import type { ChangePolish } from "./polish-write";

describe("a removal that got no answer", () => {
  const row = (status: Polish["status"]) => ({ id: "7", name: "Coral", status, quantity: 1 }) as Polish;
  /** The first tap loses its answer; `signsOut`: the user signs out before that is known. The next tap finds it owned. */
  async function nextTap(signsOut: boolean) {
    let session = 1;
    let lost = false;
    const changePolish: ChangePolish = async (_id, planFor) => {
      if (lost) return planFor(row("owned")).kind === "nothing" ? { polish: row("owned"), wrote: false, before: row("owned") } : assert.fail("nothing is to be sent");
      planFor(row("wishlist"));
      lost = true;
      if (signsOut) {
        session += 1;
        off.clear();
      }
      throw Object.assign(new Error("lost"), { status: 0 });
    };
    const off = createOffWishlist({
      changePolish,
      session: () => {
        const taken = session;
        return () => taken === session;
      },
    });
    const never = async () => assert.fail("nothing to ask");
    await assert.rejects(off.takeOffWishlist("7", never), /lost/);
    // As if the first account were back: what was forgotten stays forgotten.
    session = 1;
    return (await off.takeOffWishlist("7", never)).kind;
  }

  it("is remembered for the next tap", async () => assert.equal(await nextTap(false), "off"));
  it("is not kept when it became known only after a sign-out", async () => assert.equal(await nextTap(true), "outdated"));
});
