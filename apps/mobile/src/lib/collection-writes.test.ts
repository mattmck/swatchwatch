import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import type { CollectionChange } from "./collection-events";
import { createCollectionWrite } from "./collection-writes";

function setup() {
  const steps: string[] = [];
  const changes: CollectionChange[] = [];
  const write = createCollectionWrite({
    invalidate: async (change) => void steps.push(change.manis ? "invalidate+manis" : "invalidate"),
    notify: (change) => {
      steps.push("notify");
      changes.push(change);
    },
  });
  return { steps, changes, write };
}

const failure = (status?: number) => Object.assign(new Error("no"), status === undefined ? {} : { status });

describe("collectionWrite", () => {
  it("drops the saved copies, then tells the screens, then answers", async () => {
    const { steps, changes, write } = setup();
    const polish = { id: "7" } as Polish;
    assert.equal(await write(Promise.resolve(polish), { polish: (p) => p }), polish);
    assert.deepEqual(steps, ["invalidate", "notify"]);
    assert.deepEqual(changes, [{ manis: false, polish }]);
  });

  it("says when the mani log changed", async () => {
    const { steps, changes, write } = setup();
    await write(Promise.resolve({}), { manis: true });
    assert.deepEqual(steps, ["invalidate+manis", "notify"]);
    assert.equal(changes[0].manis, true);
  });

  it("is silent when nothing was written: a refusal, or a request that did not write", async () => {
    const { steps, write } = setup();
    await assert.rejects(write(Promise.reject(failure(409))), /no/);
    await write(Promise.resolve({ status: "unmatched" }), { wrote: (r) => r.status === "matched" });
    assert.deepEqual(steps, []);
  });

  it("refreshes after a failure that may have been carried out, and still fails", async () => {
    for (const status of [undefined, 0, 500, 503]) {
      const { steps, write } = setup();
      await assert.rejects(write(Promise.reject(failure(status))), /no/);
      assert.deepEqual(steps, ["invalidate", "notify"], String(status));
    }
  });

  it("tells the screens also when the saved copies could not be dropped", async () => {
    let told = false;
    const write = createCollectionWrite({
      invalidate: () => Promise.reject(new Error("storage")),
      notify: () => (told = true),
    });
    await write(Promise.resolve(1));
    assert.equal(told, true);
  });
});
