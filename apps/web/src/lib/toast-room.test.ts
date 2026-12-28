import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NO_ROOM, roomForToasts } from "./toast-room";

const SCREEN = 812;
const dialog = { top: 16, bottom: 796, left: 16, right: 359 };
const atBottom = { top: 722, bottom: 796, left: 16, right: 359 };
const atTop = { top: 64, bottom: 138, left: 16, right: 359 };

describe("roomForToasts", () => {
  it("lifts a tall dialog above a toast at the bottom, and lowers it below one at the top", () => {
    assert.deepEqual(roomForToasts(dialog, [atBottom], SCREEN, NO_ROOM), { top: 0, bottom: 82 });
    assert.deepEqual(roomForToasts(dialog, [atTop], SCREEN, NO_ROOM), { top: 130, bottom: 0 });
  });

  it("leaves a dialog alone that no toast reaches", () => {
    const small = { ...dialog, top: 300, bottom: 500 };
    assert.equal(roomForToasts(small, [atBottom, atTop], SCREEN, NO_ROOM), NO_ROOM);
    const beside = { ...atBottom, left: 900, right: 1256 };
    assert.equal(roomForToasts(dialog, [beside], SCREEN, NO_ROOM), NO_ROOM);
  });

  it("keeps the room when the toast goes, and grows for a taller one", () => {
    const room = { top: 0, bottom: 82 };
    assert.equal(roomForToasts(dialog, [], SCREEN, room), room);
    assert.deepEqual(roomForToasts(dialog, [{ ...atBottom, top: 700 }], SCREEN, room), { top: 0, bottom: 104 });
  });
});
