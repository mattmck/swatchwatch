"use client";

import { useSyncExternalStore } from "react";

/** Browser toolbars that come and go take less than this from the page; every on-screen keyboard takes more. */
const KEYBOARD_MIN_PX = 150;

/**
 * True when an on-screen keyboard covers the bottom of the page. A keyboard shrinks only the visual
 * viewport. So does pinching in, which `scale` takes out again.
 */
export function isKeyboardOpen(visual: Pick<VisualViewport, "height" | "scale">, pageHeight: number): boolean {
  return pageHeight - visual.height * visual.scale > KEYBOARD_MIN_PX;
}

/** The page's own height changes too, when the phone is turned, and not always before the visual viewport's. */
export function subscribeToKeyboard(listener: () => void): () => void {
  window.visualViewport?.addEventListener("resize", listener);
  window.addEventListener("resize", listener);
  window.addEventListener("orientationchange", listener);
  return () => {
    window.visualViewport?.removeEventListener("resize", listener);
    window.removeEventListener("resize", listener);
    window.removeEventListener("orientationchange", listener);
  };
}

/** Whether the on-screen keyboard is up, for what is fixed to the bottom of the screen. */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(
    subscribeToKeyboard,
    () => window.visualViewport !== null && isKeyboardOpen(window.visualViewport, window.innerHeight),
    () => false
  );
}
