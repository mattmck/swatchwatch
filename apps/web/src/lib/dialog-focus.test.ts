import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { findDialogOpener as FindDialogOpener } from "./dialog-focus";

/** What Safari does with a click: the focus goes to the nearest thing around the button that takes it. */

let findDialogOpener: typeof FindDialogOpener;

before(async () => {
  const window = new Window();
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
  });
  // It listens to the document from the moment it is loaded.
  ({ findDialogOpener } = await import("./dialog-focus"));
});

afterEach(() => {
  document.body.innerHTML = "";
});

const byId = (id: string) => document.getElementById(id)!;

describe("findDialogOpener", () => {
  it("a button in a tab panel that took the focus instead", () => {
    document.body.innerHTML = `<main id="main-content" tabindex="-1">
      <div id="panel" role="tabpanel" tabindex="0"><button id="edit">Edit</button><button id="next">Next</button></div></main>`;
    byId("edit").click();
    byId("panel").focus();
    assert.equal(document.activeElement!.id, "panel");
    const opener = findDialogOpener();
    assert.equal(opener?.control.id, "edit");
    assert.equal(opener?.neighbours[0].id, "next");
  });

  it("a button in an open dialog that took the focus instead", () => {
    document.body.innerHTML = `<main><button id="page">Open</button></main>
      <div id="dialog" role="dialog" data-state="open" tabindex="-1"><button id="inside">Ask</button></div>`;
    byId("inside").click();
    byId("dialog").focus();
    assert.equal(findDialogOpener()?.control.id, "inside");
  });

  it("a button when nothing around it takes the focus", () => {
    document.body.innerHTML = `<main><button id="edit">Edit</button></main>`;
    byId("edit").click();
    (document.activeElement as HTMLElement | null)?.blur?.();
    assert.equal(findDialogOpener()?.control.id, "edit");
  });

  it("the control with the focus, when what was used last is somewhere else", () => {
    document.body.innerHTML = `<nav><a id="link" href="#x">Page</a></nav><main><input id="field" /></main>`;
    byId("link").click();
    byId("field").focus();
    assert.equal(findDialogOpener()?.control.id, "field");
  });

  it("the focused container itself, when the control used in it is gone", () => {
    document.body.innerHTML = `<main><div id="panel" tabindex="0"><button id="edit">Edit</button></div></main>`;
    byId("edit").click();
    byId("edit").remove();
    byId("panel").focus();
    assert.equal(findDialogOpener()?.control.id, "panel");
  });

  it("the button of the menu whose item was chosen", () => {
    document.body.innerHTML = `<main><button id="more">More</button></main>
      <div role="menu" aria-labelledby="more" tabindex="-1" id="menu"><div id="item" role="menuitem" tabindex="-1">Share</div></div>`;
    byId("item").focus();
    byId("item").click();
    assert.equal(findDialogOpener()?.control.id, "more");
  });
});
