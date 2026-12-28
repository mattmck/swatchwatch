import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AdminSourceListItem } from "swatchwatch-shared";
import { bulkResultText, planSourceBulk, sourceBulkSkipReason, toggleSection } from "./sources-bulk";

function source(patch: Partial<AdminSourceListItem> & { status?: AdminSourceListItem["permission"]["status"] } = {}): AdminSourceListItem {
  const { status = "granted", ...rest } = patch;
  return {
    dataSourceId: 1,
    name: "Store",
    fetchable: true,
    needsStoreOk: true,
    enabled: true,
    imagesPermitted: true,
    lastJob: null,
    permission: { status },
    ...rest,
  } as AdminSourceListItem;
}

describe("sourceBulkSkipReason", () => {
  it("runs only a fetchable source that is on and has no job under way", () => {
    assert.equal(sourceBulkSkipReason("run", source()), null);
    assert.equal(sourceBulkSkipReason("run", source({ enabled: false })), "is off");
    assert.equal(sourceBulkSkipReason("run", source({ fetchable: false })), "cannot be fetched");
    assert.equal(sourceBulkSkipReason("run", source({ lastJob: { status: "running" } as AdminSourceListItem["lastJob"] })), "has a job running");
    assert.equal(sourceBulkSkipReason("run", source({ lastJob: { status: "succeeded" } as AdminSourceListItem["lastJob"] })), null);
  });

  it("never turns on a store without an OK on record", () => {
    for (const status of ["not_asked", "asked", "declined"] as const) {
      assert.equal(sourceBulkSkipReason("turn-on", source({ enabled: false, status })), "has no OK on record");
    }
    assert.equal(sourceBulkSkipReason("turn-on", source({ enabled: false, status: "granted" })), null);
    assert.equal(sourceBulkSkipReason("turn-on", source({ enabled: false, status: "not_needed" })), null);
    assert.equal(sourceBulkSkipReason("turn-on", source({ enabled: false, status: "not_asked", needsStoreOk: false })), null);
    assert.equal(sourceBulkSkipReason("turn-on", source()), "is already on");
  });

  it("turns off only what is on", () => {
    assert.equal(sourceBulkSkipReason("turn-off", source()), null);
    assert.equal(sourceBulkSkipReason("turn-off", source({ enabled: false })), "is already off");
  });

  it("sets images only on a recorded OK, and only when it changes something", () => {
    assert.equal(sourceBulkSkipReason("images-off", source()), null);
    assert.equal(sourceBulkSkipReason("images-on", source()), "already allows images");
    assert.equal(sourceBulkSkipReason("images-on", source({ imagesPermitted: false })), null);
    assert.equal(sourceBulkSkipReason("images-off", source({ imagesPermitted: false })), "already allows no images");
    assert.equal(sourceBulkSkipReason("images-on", source({ status: "not_needed", imagesPermitted: false })), "has no recorded OK to set images on");
  });
});

describe("planSourceBulk", () => {
  it("keeps list order and gives each skipped source its reason", () => {
    const on = source({ dataSourceId: 1 });
    const off = source({ dataSourceId: 2, enabled: false });
    const plan = planSourceBulk("run", [on, off]);
    assert.deepEqual(plan.apply, [on]);
    assert.deepEqual(plan.skipped, [{ source: off, reason: "is off" }]);
  });
});

describe("toggleSection", () => {
  it("ticks every row of a partly ticked section and leaves other sections alone", () => {
    assert.deepEqual([...toggleSection(new Set([1, 9]), [1, 2, 3])].sort(), [1, 2, 3, 9]);
  });
  it("unticks a fully ticked section", () => {
    assert.deepEqual([...toggleSection(new Set([1, 2, 9]), [1, 2])], [9]);
  });
  it("does nothing for an empty section", () => {
    assert.deepEqual([...toggleSection(new Set([4]), [])], [4]);
  });
});

describe("bulkResultText", () => {
  it("mentions failures only when there are some", () => {
    assert.equal(bulkResultText("queued", 3, 0), "3 queued");
    assert.equal(bulkResultText("queued", 3, 1), "3 queued, 1 failed");
  });
});
