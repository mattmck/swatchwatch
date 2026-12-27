/**
 * A phone's Back closes what is open on top of the page instead of leaving the page with it (#1017).
 * While something is open there is one history step more, with the same address; Back takes that one.
 * Closing it any other way removes the step again, so the next Back leaves the page as before.
 */

/** Back was pressed. Returns false when it stays open, e.g. because it asks a question first. */
export type BackHandler = () => boolean;

/** Marks the step in `history.state`, for a reload while something is open. */
const MARK = "swatchwatchBackStep";

interface Browser {
  history: Pick<History, "state" | "pushState" | "back">;
  /** The page on screen; a step belongs to the page that added it. */
  page: () => string;
  onBack: (listener: () => void) => void;
  /** Runs `task` a moment later: React closes and opens again in one go (Strict Mode, a changed key). */
  defer: (task: () => void) => void;
}

export function createBackSteps(browser: () => Browser) {
  const handlers: BackHandler[] = [];
  /** The page whose extra step is the current one. */
  let step: string | null = null;
  /** `history.back()` was called here, and has not arrived yet. */
  let leaving = false;
  let listening = false;
  let queue: (() => void)[] = [];

  const isStep = () => Boolean((browser().history.state as Record<string, unknown> | null)?.[MARK]);

  function add() {
    const { history, page, onBack } = browser();
    if (!listening) {
      listening = true;
      onBack(arrived);
    }
    if (step !== null || leaving) return;
    if (!isStep()) history.pushState({ [MARK]: true }, "");
    step = page();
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
    if (!wasOurs && wasOpen) {
      if (handlers.at(-1)?.() === false) add();
    } else if (handlers.length > 0) {
      // Something was opened while the step was on its way out.
      add();
    }
    if (step === null) flush();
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
    /** Runs `task` once the extra step is gone: before that a change of the address would be lost with it. */
    whenClosed(task: () => void) {
      if (step === null && !leaving) task();
      else queue.push(task);
    },
  };
}

export const backSteps = createBackSteps(() => ({
  history: window.history,
  page: () => window.location.pathname,
  onBack: (listener) => window.addEventListener("popstate", listener),
  defer: (task) => void setTimeout(task, 0),
}));
