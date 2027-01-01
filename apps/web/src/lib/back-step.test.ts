import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createBackSteps } from "./back-step";

/** A browser with a history of pages; `back()` arrives when `settle` runs, as in a real one. */
function fakeBrowser(first = "/manis", reloadedOnStep = false) {
  const entries: { path: string; state: unknown }[] = [{ path: "/dashboard", state: null }, { path: first, state: null }];
  if (reloadedOnStep) entries.push({ path: first, state: { swatchwatchBackStep: true } });
  let at = entries.length - 1;
  let pending = 0;
  let listener = () => {};
  let addressChanged: (before: string) => void = () => {};
  let entryAdded = () => {};
  let loading = () => {};
  const deferred: (() => void)[] = [];
  const later: (() => void)[] = [];
  const steps = createBackSteps(() => ({
    history: {
      get state() {
        return entries[at].state;
      },
      pushState(state: unknown) {
        entries.splice(at + 1, Infinity, { path: entries[at].path, state });
        at += 1;
      },
      replaceState(state: unknown, _unused: string, path?: string | URL | null) {
        entries[at] = { path: path ? String(path) : entries[at].path, state };
      },
      back() {
        pending += 1;
      },
    },
    page: () => entries[at].path.split("?")[0],
    address: () => entries[at].path,
    onBack: (next) => (listener = next),
    onAddressChange: (next) => (addressChanged = next),
    onNewEntry: (next) => (entryAdded = next),
    onLeaving: (next) => (loading = next),
    defer: (task) => void deferred.push(task),
    later: (task) => void later.push(task),
  }));
  /** `drawn`: what React does with the page it returns to, before anybody else hears of it. */
  function goBack(drawn = () => {}) {
    at -= 1;
    steps.beforeRouter();
    // The router writes the entry's own address again before anybody else hears of it.
    addressChanged(entries[at].path);
    drawn();
    listener();
  }
  return {
    steps,
    depth: () => entries.slice(0, at + 1).length,
    path: () => entries[at].path,
    state: () => entries[at].state,
    goBack,
    /** The browser's Forward: the next entry is still there. */
    goForward() {
      at += 1;
      steps.beforeRouter();
      listener();
    },
    /** The page changes its own query. */
    setQuery(query: string) {
      const before = entries[at].path;
      // As the router does, which keeps no state of anybody else's.
      entries[at] = { path: `${before.split("?")[0]}?${query}`, state: null };
      addressChanged(before);
    },
    /** The entry is the extra step, as a reload finds it. */
    markStep: () => void (entries[at] = { ...entries[at], state: { swatchwatchBackStep: true } }),
    /** A reload begins, or a page load. */
    startLoading: () => loading(),
    /** Half a second passes. */
    wait() {
      for (const task of later.splice(0)) task();
    },
    goTo(path: string) {
      entries.splice(at + 1, Infinity, { path, state: null });
      at += 1;
      entryAdded();
    },
    /** `meanwhile` runs after `back()` was called and before it has arrived. */
    settle(meanwhile = () => {}, drawn = () => {}) {
      for (const task of deferred.splice(0)) task();
      meanwhile();
      for (; pending > 0; pending -= 1) goBack(drawn);
    },
  };
}

describe("backSteps", () => {
  it("Back closes what is open and stays on the page", () => {
    const browser = fakeBrowser();
    let open = true;
    const closed = browser.steps.open(() => {
      open = false;
      return true;
    });
    browser.goBack();
    closed();
    browser.settle();
    assert.deepEqual([open, browser.path(), browser.depth()], [false, "/manis", 2]);
    browser.goBack();
    assert.equal(browser.path(), "/dashboard", "the next Back leaves");
  });

  it("asks again on every Back while it stays open", () => {
    const browser = fakeBrowser();
    let asked = 0;
    browser.steps.open(() => {
      asked += 1;
      return false;
    });
    browser.goBack();
    browser.goBack();
    assert.deepEqual([asked, browser.path(), browser.depth()], [2, "/manis", 3]);
  });

  it("does not go back while the browser loads a page, which would call that off (#1042)", () => {
    const browser = fakeBrowser();
    const closed = browser.steps.open(() => assert.fail("nobody pressed Back"));
    browser.startLoading();
    closed();
    browser.settle();
    assert.equal(browser.depth(), 3, "the step stays for the reloaded page to take away");

    // It was a download: the page is still here, and what opens next takes the same step.
    browser.wait();
    browser.steps.open(() => true)();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/manis", 2]);
  });

  it("closing it another way takes the step out, and only then changes the address", () => {
    const browser = fakeBrowser();
    const closed = browser.steps.open(() => assert.fail("nobody pressed Back"));
    const done: number[] = [];
    browser.steps.whenClosed(() => done.push(browser.depth()));
    closed();
    assert.equal(done.length, 0);
    browser.settle();
    assert.deepEqual([done, browser.path()], [[2], "/manis"]);
    browser.steps.whenClosed(() => done.push(0));
    assert.deepEqual(done, [2, 0], "nothing open: at once");
  });

  it("closed and opened again in one go keeps one step", () => {
    const browser = fakeBrowser();
    let backs = 0;
    browser.steps.open(() => assert.fail("this one is closed"))();
    browser.steps.open(() => {
      backs += 1;
      return true;
    });
    browser.settle();
    assert.equal(browser.depth(), 3);
    browser.goBack();
    assert.deepEqual([backs, browser.depth()], [1, 2]);
  });

  it("opened while the last step is on its way out gets one of its own", () => {
    const browser = fakeBrowser();
    const closed = browser.steps.open(() => true);
    closed();
    let backs = 0;
    browser.settle(() => void
      browser.steps.open(() => {
        backs += 1;
        return true;
      })
    );
    assert.equal(browser.depth(), 3);
    browser.goBack();
    assert.deepEqual([backs, browser.path(), browser.depth()], [1, "/manis", 2]);
  });

  it("an address that changed while it was open stays changed", () => {
    for (const closing of ["Back", "a button"]) {
      const browser = fakeBrowser("/polishes");
      const closed = browser.steps.open(() => true);
      browser.setQuery("q=red");
      assert.ok(browser.state(), "still marked, for a reload");
      if (closing === "Back") browser.goBack();
      closed();
      browser.settle();
      assert.deepEqual([browser.path(), browser.depth()], ["/polishes?q=red", 2], closing);
    }
  });

  it("the router never finds the older address, which it would draw the page for (#1133)", () => {
    for (const closing of ["Back", "a button"]) {
      const browser = fakeBrowser("/polishes?status=owned");
      const closed = browser.steps.open(() => true);
      browser.setQuery("status=owned&q=red");
      let drawn = "";
      if (closing === "Back") browser.goBack(() => (drawn = browser.path()));
      closed();
      browser.settle(undefined, () => (drawn = browser.path()));
      assert.equal(drawn, "/polishes?status=owned&q=red", closing);
    }
  });

  it("an address written while the step is on its way out is kept too", () => {
    const browser = fakeBrowser("/polishes");
    browser.steps.open(() => true)();
    browser.settle(() => browser.setQuery("q=late"));
    assert.deepEqual([browser.path(), browser.depth(), browser.state()], ["/polishes?q=late", 2, null]);
  });

  it("a link that leads away is not undone", () => {
    const browser = fakeBrowser();
    const closed = browser.steps.open(() => true);
    browser.steps.whenClosed(() => assert.fail("that page is gone"));
    browser.goTo("/polishes");
    closed();
    browser.settle();
    assert.equal(browser.path(), "/polishes");
    browser.goBack();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/manis", 2], "one Back returns to the page itself");
  });

  it("a dialog that the address opens again on the way back stays open, and the next Back closes it", () => {
    const browser = fakeBrowser("/looks?look=1");
    const closed = browser.steps.open(() => true);
    browser.goTo("/polishes/detail");
    closed();
    browser.settle();
    let open = false;
    let close = () => {};
    browser.goBack(() => {
      open = true;
      close = browser.steps.open(() => !(open = false));
    });
    browser.settle();
    assert.deepEqual([open, browser.depth()], [true, 3]);
    browser.goBack();
    close();
    browser.settle();
    assert.deepEqual([open, browser.path(), browser.depth()], [false, "/looks?look=1", 2]);
  });

  it("a reload with something open leaves no Back that does nothing", () => {
    const browser = fakeBrowser("/manis", true);
    browser.steps.pageShown();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/manis", 2]);
    browser.goBack();
    assert.equal(browser.path(), "/dashboard");
  });

  it("an address that changed while it was open is kept by a reload, and by a link that led away and Back (#1117)", () => {
    const reloaded = fakeBrowser("/polishes", true);
    reloaded.setQuery("page=3");
    reloaded.markStep();
    reloaded.steps.pageShown();
    reloaded.settle();
    assert.deepEqual([reloaded.path(), reloaded.depth()], ["/polishes?page=3", 2]);

    const browser = fakeBrowser("/polishes");
    const close = browser.steps.open(() => true);
    browser.setQuery("page=3");
    browser.goTo("/dashboard");
    close();
    browser.settle();
    browser.wait();
    browser.goBack();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/polishes?page=3", 2]);
  });

  it("Forward to the page a link in it had led to is no Back: that page keeps its address (#1130)", () => {
    const browser = fakeBrowser("/polishes?status=owned");
    browser.steps.open(() => true)();
    const left = browser.steps.open(() => true);
    browser.goTo("/looks?pile=1,2");
    left();
    browser.settle();
    // Back to the list, which has its ticks again at once.
    let closed: (() => void) | undefined;
    browser.goBack(() => (closed = browser.steps.open(() => assert.fail("nobody closed it"))));
    assert.equal(browser.path(), "/polishes?status=owned");
    browser.goForward();
    assert.equal(browser.path(), "/looks?pile=1,2");
    closed?.();
    browser.settle();
    browser.wait();
    assert.deepEqual([browser.path(), browser.state()], ["/looks?pile=1,2", null]);
  });

  it("a reload that opens it again at once keeps its step", () => {
    const browser = fakeBrowser("/manis", true);
    let closed = false;
    browser.steps.pageShown();
    browser.steps.open(() => (closed = true));
    browser.settle();
    assert.equal(browser.depth(), 3);
    browser.goBack();
    assert.deepEqual([closed, browser.depth()], [true, 2]);
  });

  it("a link to the same page with another query is not undone either", () => {
    const browser = fakeBrowser("/polishes");
    const closed = browser.steps.open(() => true);
    browser.goTo("/polishes?status=owned");
    closed();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/polishes?status=owned", 4]);
  });

  it("a link that closes what it is in, before the new page is there, is not called off", () => {
    const browser = fakeBrowser();
    const closed = browser.steps.open(() => true);
    browser.steps.linkFollowed();
    closed();
    browser.settle();
    assert.equal(browser.depth(), 3, "nothing goes back while the page is on its way");
    browser.goTo("/polishes");
    browser.goBack();
    browser.settle();
    assert.deepEqual([browser.path(), browser.depth()], ["/manis", 2]);
    // The link is history now, also for somebody quick: what is opened next takes its step with it.
    browser.steps.open(() => true)();
    browser.settle();
    assert.equal(browser.depth(), 2);
  });

  it("an answer to a question over a form is given with the form still open", () => {
    const browser = fakeBrowser();
    browser.steps.open(() => true);
    const answered = browser.steps.open(() => true);
    let told = false;
    browser.steps.whenClosed(() => (told = true));
    answered();
    browser.settle();
    assert.deepEqual([told, browser.depth()], [true, 3]);
  });

  it("what stays open although it said that it closes is found by the next Back", () => {
    const browser = fakeBrowser();
    let asked = 0;
    const closed = browser.steps.open(() => {
      asked += 1;
      return true;
    });
    browser.goBack();
    browser.wait();
    assert.equal(browser.depth(), 3);
    browser.goBack();
    closed();
    browser.settle();
    browser.wait();
    assert.deepEqual([asked, browser.path(), browser.depth()], [2, "/manis", 2], "and nothing is added once it has closed");
  });

  it("the topmost one closes first", () => {
    const browser = fakeBrowser();
    const order: string[] = [];
    const closeForm = browser.steps.open(() => (order.push("form"), true));
    const closePhoto = browser.steps.open(() => (order.push("photo"), true));
    browser.goBack();
    closePhoto();
    browser.settle();
    // The form is still open: Back must reach it.
    assert.equal(browser.depth(), 3);
    browser.goBack();
    closeForm();
    assert.deepEqual([order, browser.path()], [["photo", "form"], "/manis"]);
  });
});
