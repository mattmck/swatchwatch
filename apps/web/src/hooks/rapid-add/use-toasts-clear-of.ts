"use client";

import { useEffect, type RefObject } from "react";
import { toastsTopClearOf } from "@/lib/toasts-clear";

/**
 * Keeps toasts off the inventory run's bar (#533): its line says what the last bottle came to and holds
 * the Undo, while "Update available" stays until it is answered. Sets `--toasts-top` for `globals.css`,
 * which moves the toasts as they are: a toast that starts anew is read out again.
 */
export function useToastsClearOf(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const root = document.documentElement;
    const place = () => {
      const top = toastsTopClearOf(element.getBoundingClientRect(), window.innerHeight);
      if (top === null) root.style.removeProperty("--toasts-top");
      else root.style.setProperty("--toasts-top", `${top}px`);
    };
    place();
    const size = new ResizeObserver(place);
    size.observe(element);
    // What is above the bar changes height too.
    size.observe(document.body);
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      size.disconnect();
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      root.style.removeProperty("--toasts-top");
    };
  }, [ref, active]);
}
