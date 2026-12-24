"use client";

import { useEffect, useSyncExternalStore } from "react";
import { detectInstallSurface, shouldShowInstallPrompt, type InstallSurface } from "@/lib/install-prompt";
import { installPromptStore } from "@/lib/install-prompt-store";

const noopSubscribe = () => () => {};

function readStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.("(display-mode: standalone)").matches === true;
}

/**
 * Whether to offer "install SwatchWatch" and how: replays Chromium's deferred
 * `beforeinstallprompt` from our own button, falls back to an iOS hint, and remembers "Not now"
 * for a couple of weeks. Every page shares one state (`lib/install-prompt-store.ts`).
 */
export function useInstallPrompt() {
  const { deferred, installed, snoozed } = useSyncExternalStore(
    installPromptStore.subscribe,
    installPromptStore.getSnapshot,
    installPromptStore.getServerSnapshot,
  );
  // False during the static prerender so server and first client render agree (hidden).
  const isClient = useSyncExternalStore(noopSubscribe, () => true, () => false);

  // TelemetryProvider normally started it already; this re-checks whether the snooze has ended.
  useEffect(() => installPromptStore.start(window), []);

  const surface: InstallSurface = !isClient
    ? "none"
    : installed
      ? "installed"
      : detectInstallSurface({
          userAgent: navigator.userAgent,
          maxTouchPoints: navigator.maxTouchPoints ?? 0,
          isStandalone: readStandalone(),
          hasDeferredPrompt: deferred !== null,
          isTouchDevice: window.matchMedia?.("(pointer: coarse)").matches === true,
        });

  return {
    surface,
    visible: shouldShowInstallPrompt(surface, snoozed),
    promptInstall: installPromptStore.promptInstall,
    dismiss: installPromptStore.dismiss,
  };
}
