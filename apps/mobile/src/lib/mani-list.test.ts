import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Manicure } from "swatchwatch-shared";
import { emptyManiList, isManiListLoading, maniListFor, maniListReducer, reloadPages, type ManiListAction, type ManiListState } from "./mani-list";

const manis = (...ids: string[]) => ids.map((id) => ({ id })) as Manicure[];
const run = (state: ManiListState, ...actions: ManiListAction[]) => actions.reduce(maniListReducer, state);
const ids = (state: ManiListState) => state.items.map((m) => m.id);

const ALL = run(emptyManiList(""), { type: "loaded", filter: "", page: 1, items: manis("a", "b"), total: 3 });

describe("the mani list", () => {
  it("never shows one filter's manis under another, not while loading and not after a failure", () => {
    const view = maniListFor(ALL, "7");
    assert.deepEqual(ids(view), []);
    assert.equal(isManiListLoading(view), true);

    const failed = maniListFor(run(ALL, { type: "failed", filter: "7", message: "Offline." }), "7");
    assert.deepEqual(ids(failed), []);
    assert.equal(failed.error, "Offline.");
    assert.equal(isManiListLoading(failed), false);
  });

  it("keeps the rows when a reload of the same filter fails, and clears the error when one works", () => {
    const failed = run(ALL, { type: "failed", filter: "", message: "Offline." });
    assert.deepEqual(ids(failed), ["a", "b"]);
    assert.equal(run(failed, { type: "loaded", filter: "", page: 1, items: manis("a"), total: 1 }).error, null);
  });

  it("shows the saved copy until the server answers, never after", () => {
    const saved = run(emptyManiList(""), { type: "restored", filter: "", items: manis("old"), total: 1 });
    assert.deepEqual(ids(saved), ["old"]);
    assert.equal(saved.saved, true);
    assert.equal(run(saved, { type: "failed", filter: "", message: "x" }).saved, true);
    assert.equal(run(saved, { type: "loaded", filter: "", page: 1, items: manis("new"), total: 1 }).saved, false);
    assert.equal(run(ALL, { type: "restored", filter: "", items: manis("old"), total: 1 }), ALL);
  });

  it("appends the next page once, and drops a page that would leave a gap", () => {
    const two = run(ALL, { type: "loaded", filter: "", page: 2, items: manis("b", "c"), total: 3 });
    assert.deepEqual(ids(two), ["a", "b", "c"]);
    assert.equal(run(ALL, { type: "loaded", filter: "", page: 3, items: manis("z"), total: 9 }), ALL);
  });

  it("reloads as many pages as are on screen", () => {
    assert.equal(reloadPages(emptyManiList("")), 1);
    const long = run(ALL, { type: "loaded", filter: "", page: 1, pages: 4, items: manis("a", "b", "c"), total: 90 });
    assert.equal(reloadPages(long), 4);
    assert.equal(reloadPages({ ...long, page: 30 }), 10);
  });

  it("removes a deleted mani from the rows and the total", () => {
    const next = run(ALL, { type: "removed", id: "a" });
    assert.deepEqual(ids(next), ["b"]);
    assert.equal(next.total, 2);
    assert.equal(run(next, { type: "removed", id: "a" }), next);
  });
});
