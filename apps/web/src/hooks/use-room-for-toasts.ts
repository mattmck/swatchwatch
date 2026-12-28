"use client";

import { useEffect, type RefObject } from "react";
import { NO_ROOM, roomForToasts, type Box } from "@/lib/toast-room";

/** Sonner shows a toast behind the front one this much further in, in px. */
const BEHIND = 14;

/**
 * Where a toast is once it has arrived: while it slides in, its own rectangle is on the way. The toaster
 * has no height, so it is the line at which the toasts lie, at the bottom or at the top of the screen.
 */
function restingBox(toast: HTMLElement, line: DOMRect): Box {
  const { left, right, top } = line;
  const inwards = top > window.innerHeight / 2 ? -1 : 1;
  const near = top + inwards * BEHIND * Number(toast.style.getPropertyValue("--toasts-before") || 0);
  const far = near + inwards * toast.offsetHeight;
  return { left, right, top: Math.min(near, far), bottom: Math.max(near, far) };
}

/** Moves and shrinks the dialog in `ref` so that no toast lies over it, as far as one would (`lib/toast-room.ts`). */
export function useRoomForToasts(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const notifications = document.querySelector("section[aria-live][aria-relevant]");
    if (!notifications) return;
    let room = NO_ROOM;
    function measure() {
      const dialog = ref.current;
      const toaster = document.querySelector<HTMLElement>("[data-sonner-toaster]");
      if (!dialog || !toaster) return;
      const toasts = [...toaster.querySelectorAll<HTMLElement>('[data-sonner-toast][data-visible="true"]:not([data-removed="true"])')];
      const next = roomForToasts(
        dialog.getBoundingClientRect(),
        toasts.map((toast) => restingBox(toast, toaster.getBoundingClientRect())),
        window.innerHeight,
        room
      );
      if (next === room) return;
      room = next;
      dialog.style.setProperty("--toasts-above", `${room.top}px`);
      dialog.style.setProperty("--toasts-below", `${room.bottom}px`);
    }
    measure();
    const changes = new MutationObserver(measure);
    changes.observe(notifications, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-mounted", "data-visible", "style"] });
    // The dialog itself may grow until a toast lies over it.
    const sizes = new ResizeObserver(measure);
    const content = ref.current;
    if (content) sizes.observe(content);
    // It zooms in, and is a little smaller until then.
    content?.addEventListener("animationend", measure);
    return () => {
      content?.removeEventListener("animationend", measure);
      changes.disconnect();
      sizes.disconnect();
    };
  }, [ref]);
}
