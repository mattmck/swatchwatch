import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { focusNext } from "./focus-next";

const frames: (() => void)[] = [];
/** Draws one frame. */
const frame = () => {
  for (const callback of frames.splice(0)) callback();
};

before(() => {
  const window = new Window();
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
  });
});

afterEach(() => {
  frames.length = 0;
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.innerHTML = "";
});

const focused = () => document.activeElement?.id ?? "";

describe("focusNext", () => {
  it("goes to the first of the controls that is there", () => {
    document.body.innerHTML = `<button id="b">B</button>`;
    focusNext("#a", "#b");
    frame();
    assert.equal(focused(), "b");
  });

  it("waits for a control that is still disabled, however many frames the page takes", () => {
    document.body.innerHTML = `<li id="entry"><button id="undo" disabled>Saving…</button></li><button id="next">Next</button>`;
    focusNext("#entry button", "#next");
    for (let i = 0; i < 5; i++) frame();
    assert.equal(focused(), "", "not somewhere else meanwhile");
    document.getElementById("entry")!.innerHTML = `<button id="add">Add</button>`;
    frame();
    assert.equal(focused(), "add");
    assert.equal(frames.length, 0, "and stops");
  });

  it("goes to the next one when the first stays disabled", () => {
    document.body.innerHTML = `<button id="a" disabled>A</button><button id="b">B</button>`;
    focusNext("#a", "#b");
    for (let i = 0; i < 100; i++) frame();
    assert.equal(focused(), "b");
  });

  it("leaves the focus where the user has put it", () => {
    document.body.innerHTML = `<button id="a" disabled>A</button><button id="mine">Mine</button>`;
    focusNext("#a");
    frame();
    document.getElementById("mine")!.focus();
    document.getElementById("a")!.removeAttribute("disabled");
    frame();
    assert.equal(focused(), "mine");
  });
});
