/**
 * Page-wide state behind `<InstallPrompt />`. Chromium fires `beforeinstallprompt` once per page
 * load, usually before the page that shows the hint has rendered (the dashboard renders it after
 * its data loads), so the event is captured from app start (`TelemetryProvider`) and kept here for
 * whichever page mounts the hint. DOM access goes through the injected target and storage.
 */
import { INSTALL_PROMPT_DISMISSED_KEY, isInstallPromptSnoozed } from "./install-prompt";

/** Chromium's `beforeinstallprompt` event (not in lib.dom). */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export interface InstallPromptState {
  deferred: BeforeInstallPromptEvent | null;
  /** Installed during this page load. */
  installed: boolean;
  /** "Not now" during this page load, or a stored dismissal that still holds. */
  snoozed: boolean;
}

type DismissalStorage = Pick<Storage, "getItem" | "setItem">;

const INITIAL_STATE: InstallPromptState = { deferred: null, installed: false, snoozed: false };

export function createInstallPromptStore(getStorage: () => DismissalStorage, now: () => number = Date.now) {
  let state = INITIAL_STATE;
  let started = false;
  const listeners = new Set<() => void>();

  function update(patch: Partial<InstallPromptState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  function dismiss() {
    try {
      getStorage().setItem(INSTALL_PROMPT_DISMISSED_KEY, String(now()));
    } catch {
      // Private mode / blocked storage: hiding it for this visit is enough.
    }
    update({ snoozed: true });
  }

  return {
    /** Starts listening; later calls do nothing. */
    start(target: EventTarget) {
      if (started) return;
      started = true;
      target.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        update({ deferred: event as BeforeInstallPromptEvent });
      });
      target.addEventListener("appinstalled", () => update({ deferred: null, installed: true }));
      try {
        if (isInstallPromptSnoozed(getStorage().getItem(INSTALL_PROMPT_DISMISSED_KEY), now())) {
          update({ snoozed: true });
        }
      } catch {
        // Blocked storage: nothing remembered.
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => INITIAL_STATE,
    dismiss,
    /** Replays the deferred event. Turning down the browser's own dialog counts as "Not now". */
    async promptInstall() {
      const { deferred } = state;
      if (!deferred) return;
      // A deferred event can only be prompted once.
      update({ deferred: null });
      const outcome = await deferred
        .prompt()
        .then(() => deferred.userChoice)
        .then((choice) => choice.outcome)
        .catch(() => null);
      if (outcome === "accepted") update({ installed: true });
      if (outcome === "dismissed") dismiss();
    },
  };
}

export const installPromptStore = createInstallPromptStore(() => window.localStorage);
