/**
 * A phone's Back closes what is open on top of the page instead of leaving the page with it (#1017). Every
 * dialog and sheet takes part (#1042, `components/ui/dialog.tsx`); of several, the topmost closes.
 * While something is open there is one history step more, with the same address; Back takes that one.
 * Closing it any other way removes the step again, so the next Back leaves the page as before.
 *
 * A page may write its address late (`/polishes` after a pause in typing), so while something is open
 * the change can land on the extra step. It is carried over to the page's own entry, before the router reads
 * the address of that one; otherwise the page would return to its older address and take that for a navigation.
 */

/** Back was pressed. Returns false when it stays open, e.g. because it asks a question first. */
export type BackHandler = () => boolean;

/** Marks the step in `history.state`, for a reload while something is open. */
const MARK = "swatchwatchBackStep";

interface Browser {
  history: Pick<History, "state" | "pushState" | "replaceState" | "back">;
  /** The page on screen; a step belongs to the page that added it. */
  page: () => string;
  /** The page with its query. */
  address: () => string;
  onBack: (listener: () => void) => void;
  /** Calls `listener` after the current entry was given an address, with the one it had. */
  onAddressChange: (listener: (before: string) => void) => void;
  /** Calls `listener` after somebody else added an entry: a link was followed. */
  onNewEntry: (listener: () => void) => void;
  /** Calls `listener` when a reload or a full page load has begun. */
  onLeaving: (listener: () => void) => void;
  /** Runs `task` a moment later: React closes and opens again in one go (Strict Mode, a changed key). */
  defer: (task: () => void) => void;
  /** Runs `task` when what a Back closed has surely closed, also what closes by a change of the address. */
  later: (task: () => void) => void;
}

export function createBackSteps(browser: () => Browser) {
  const handlers: BackHandler[] = [];
  /** The page whose extra step is the current one. */
  let step: string | null = null;
  /** The address of the extra step, as last seen. */
  let address = "";
  /** `history.back()` was called here, and has not arrived yet. */
  let leaving = false;
  /** A link was just followed, which may close what it is in before the router gets to the new page. */
  let following = false;
  /** The browser is loading another page, or this one again. */
  let unloading = false;
  let listening = false;
  let queue: (() => void)[] = [];

  function listen() {
    if (listening) return;
    listening = true;
    const { onBack, onAddressChange, onNewEntry, onLeaving } = browser();
    onBack(arrived);
    onLeaving(() => {
      unloading = true;
      // It may have been a download, which leaves the page where it is.
      browser().later(() => (unloading = false));
    });
    onNewEntry(() => {
      if (step === null) return;
      // Also a link to this page with another query: the step lies behind the new entry, to be passed over.
      forgetStep();
      browser().later(() => handlers.length > 0 && add());
    });
    onAddressChange((before) => {
      const now = browser().address();
      // After Back the router writes to the page's own entry before `arrived` runs; that one is older.
      if ((step === null && !leaving) || before !== address || now === address) return;
      address = now;
      // The router's write took the mark away, which a reload needs.
      const { history } = browser();
      if (step !== null && !isStep()) history.replaceState({ ...(history.state as object | null), [MARK]: true }, "");
    });
  }

  const isStep = () => Boolean((browser().history.state as Record<string, unknown> | null)?.[MARK]);

  function add() {
    const { history, page } = browser();
    listen();
    if (step !== null || leaving) return;
    if (!isStep()) history.pushState({ [MARK]: true }, "");
    step = page();
    address = browser().address();
  }

  /** Gives the page's own entry the address that was written to the extra step. */
  function carryAddress() {
    if (address && browser().address() !== address) browser().history.replaceState(null, "", address);
  }

  function arrived() {
    // Not away from the step but back onto it, from a page that a link in the dialog had led to: the router
    // heard of it first, and the address has opened the dialog again. The step is there for it already.
    if (step !== null && !leaving && isStep()) return;
    // Forward, to the page that a link in it had led to: nobody closed it, and that page has an address of its own.
    if (step !== null && !leaving && browser().page() !== step) {
      forgetStep();
      browser().later(() => handlers.length > 0 && add());
      return;
    }
    following = false;
    const wasOurs = leaving;
    const wasOpen = step !== null;
    leaving = false;
    step = null;
    if (!wasOurs && !wasOpen && handlers.length === 0 && isStep()) {
      // Back from a page that a link in it had led to: pass over the step, nothing is open there now. Its address
      // comes along: the page may have changed it while the step was the current entry (select mode, #1117).
      leaving = true;
      address = browser().address();
      browser().history.back();
      return;
    }
    // Done already in `beforeRouter`, unless the router listened first.
    if (wasOurs || wasOpen) carryAddress();
    address = "";
    if (!wasOurs && wasOpen) {
      if (handlers.at(-1)?.() === false) add();
      // It said that it closes, and did not (a dialog that is busy): the next Back must find it again.
      else browser().later(() => handlers.length > 0 && add());
    } else if (handlers.length > 0) {
      // Something was opened while the step was on its way out.
      add();
    }
    if (step === null) flush();
  }

  /** A reload with something open leaves the page on the extra step with nothing open: a Back that does nothing. */
  function dropLeftover() {
    if (step !== null || leaving || handlers.length > 0 || !isStep()) return;
    listen();
    leaving = true;
    address = browser().address();
    browser().history.back();
  }

  function flush() {
    const due = queue;
    queue = [];
    for (const task of due) task();
  }

  /** The step is not the current entry any more, so what waited for its end must not run. */
  function forgetStep() {
    following = false;
    step = null;
    address = "";
    queue = [];
  }

  function closedOne() {
    if (handlers.length > 0) {
      // Back closed the topmost: the one under it needs a step too.
      add();
      if (!leaving) flush();
      return;
    }
    // Going back now would call the new page off; the step stays, behind it.
    if (step === null || following) return;
    if (unloading) {
      // Going back now would call the load off. After a reload `pageShown` takes the step away.
      flush();
      return;
    }
    const { history, page } = browser();
    if (step !== page()) {
      // A link in it led to another page: the step is behind that one now, and so is what waited for it.
      forgetStep();
      return;
    }
    leaving = true;
    step = null;
    history.back();
  }

  return {
    /**
     * Back or Forward, before the router hears of it: the router draws the page for the address it finds, and with
     * the older one `/polishes` would go back to the list from before a search (#1133). Only on the way from the
     * step to the page's own entry; back onto the step, and Forward to another page, keep their own address.
     */
    beforeRouter() {
      if (leaving || (step !== null && !isStep() && browser().page() === step)) carryAddress();
    },
    /** Something opened; call the result when it has closed. */
    open(handler: BackHandler): () => void {
      handlers.push(handler);
      add();
      return () => {
        handlers.splice(handlers.indexOf(handler), 1);
        browser().defer(closedOne);
      };
    },
    /** Call it when a page is shown: what a reload left behind is taken away, unless something opens at once. */
    pageShown() {
      browser().defer(dropLeftover);
    },
    /** A link inside something open was followed: call it in the click, before that closes. */
    linkFollowed() {
      following = true;
      browser().later(() => (following = false));
    },
    /**
     * Runs `task` once what is being closed has closed and its step is gone: before that a change of the
     * address would be lost with it, and a new page called off.
     */
    whenClosed(task: () => void) {
      if (step === null && !leaving) task();
      else queue.push(task);
    },
  };
}

const addressNow = () => window.location.pathname + window.location.search;

export const backSteps = createBackSteps(() => ({
  history: window.history,
  page: () => window.location.pathname,
  address: addressNow,
  onBack: (listener) => window.addEventListener("popstate", listener),
  // There is no event for it, so `replaceState` is wrapped, as the router does itself: it writes through it too.
  onAddressChange: (listener) => {
    const { history } = window;
    const replaceState = history.replaceState;
    history.replaceState = (...args: Parameters<History["replaceState"]>) => {
      const before = addressNow();
      replaceState.apply(history, args);
      listener(before);
    };
  },
  onNewEntry: (listener) => {
    const { history } = window;
    const pushState = history.pushState;
    history.pushState = (...args: Parameters<History["pushState"]>) => {
      pushState.apply(history, args);
      if (!(args[0] as Record<string, unknown> | null)?.[MARK]) listener();
    };
  },
  onLeaving: (listener) => window.addEventListener("beforeunload", listener),
  defer: (task) => void setTimeout(task, 0),
  later: (task) => void setTimeout(task, 500),
}));

// Listeners are called in the order they were added, so this one is added as soon as the file is read. The router
// adds its own when it has drawn the root layout, which has read this file by then (`components/back-steps-first.tsx`).
if (typeof window !== "undefined") window.addEventListener("popstate", () => backSteps.beforeRouter());
