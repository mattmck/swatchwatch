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
  /** This page load's dismissal, for when storage is blocked. */
  let dismissedAt: string | null = null;
  const listeners = new Set<() => void>();

  function update(patch: Partial<InstallPromptState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  function refreshSnooze() {
    let stored: string | null = null;
    try {
      stored = getStorage().getItem(INSTALL_PROMPT_DISMISSED_KEY);
    } catch {
      // Blocked storage: only this page load's dismissal counts.
    }
    const snoozed = isInstallPromptSnoozed(stored ?? dismissedAt, now());
    if (snoozed !== state.snoozed) update({ snoozed });
  }

  function dismiss() {
    dismissedAt = String(now());
    try {
      getStorage().setItem(INSTALL_PROMPT_DISMISSED_KEY, dismissedAt);
    } catch {
      // Private mode / blocked storage: hiding it for this visit is enough.
    }
    update({ snoozed: true });
  }

  return {
    /** Called with the app and by each hint that mounts: listens once, re-checks the snooze every time. */
    start(target: EventTarget) {
      refreshSnooze();
      if (started) return;
      started = true;
      target.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        update({ deferred: event as BeforeInstallPromptEvent });
      });
      target.addEventListener("appinstalled", () => update({ deferred: null, installed: true }));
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
