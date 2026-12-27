/**
 * A phone's Back closes what is open on top of the page instead of leaving the page with it (#1017).
 * While something is open there is one history step more, with the same address; Back takes that one.
 * Closing it any other way removes the step again, so the next Back leaves the page as before.
 *
 * A page may write its address late (`/polishes` after a pause in typing), so while something is open
 * the change can land on the extra step. It is carried over to the page's own entry; otherwise the page
 * would return to its older address and take that for a navigation.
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
  /** Runs `task` a moment later: React closes and opens again in one go (Strict Mode, a changed key). */
  defer: (task: () => void) => void;
}

export function createBackSteps(browser: () => Browser) {
  const handlers: BackHandler[] = [];
  /** The page whose extra step is the current one. */
  let step: string | null = null;
  /** The address of the extra step, as last seen. */
  let address = "";
  /** `history.back()` was called here, and has not arrived yet. */
  let leaving = false;
  let listening = false;
  let queue: (() => void)[] = [];

  function listen() {
    if (listening) return;
    listening = true;
    const { onBack, onAddressChange } = browser();
    onBack(arrived);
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

  function arrived() {
    const wasOurs = leaving;
    const wasOpen = step !== null;
    leaving = false;
    step = null;
    if (!wasOurs && !wasOpen && handlers.length === 0 && isStep()) {
      // Back from a page that a link in it had led to: pass over the step, nothing is open there now.
      leaving = true;
      browser().history.back();
      return;
    }
    if ((wasOurs || wasOpen) && address && browser().address() !== address) {
      browser().history.replaceState(null, "", address);
    }
    address = "";
    if (!wasOurs && wasOpen) {
      if (handlers.at(-1)?.() === false) add();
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
    browser().history.back();
  }

  function flush() {
    const due = queue;
    queue = [];
    for (const task of due) task();
  }

  function closedOne() {
    if (handlers.length > 0) {
      // Back closed the topmost: the one under it needs a step too.
      add();
      return;
    }
    if (step === null) return;
    const { history, page } = browser();
    if (step !== page()) {
      // A link in it led to another page: the step is behind that one now, and so is what waited for it.
      step = null;
      address = "";
      queue = [];
      return;
    }
    leaving = true;
    step = null;
    history.back();
  }

  return {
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
    /** Runs `task` once the extra step is gone: before that a change of the address would be lost with it. */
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
  defer: (task) => void setTimeout(task, 0),
}));
