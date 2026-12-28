"use client";

import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

// Sonner's own style sheet is more specific than a class: its colors are set through its variables,
// which follow our light and dark tokens, and what has no variable is marked important.
const STYLE = {
  "--normal-bg": "var(--card)",
  "--normal-text": "var(--card-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "0.75rem",
  fontFamily: "inherit",
} as CSSProperties;

const BASE_CLASSNAMES: NonNullable<ToasterProps["toastOptions"]>["classNames"] = {
  toast: "shadow-float!",
  title: "text-sm font-semibold!",
  description: "text-sm text-muted-foreground!",
  // A finger-sized Undo.
  actionButton:
    "h-8! rounded-md! bg-primary! px-3! text-sm! font-semibold! text-primary-foreground! pointer-coarse:h-11! pointer-coarse:px-4!",
  cancelButton: "h-8! rounded-md! bg-secondary! px-3! text-sm! text-secondary-foreground! pointer-coarse:h-11!",
  // 20 px to see and 44 px to tap.
  closeButton:
    "border-border! bg-card! text-muted-foreground! after:absolute after:-inset-3 after:content-[''] pointer-fine:after:hidden",
  // The icon says how it went, by its shape too; the words stay readable.
  success: "[&_[data-icon]]:text-emerald-700 dark:[&_[data-icon]]:text-emerald-300",
  warning: "[&_[data-icon]]:text-amber-700 dark:[&_[data-icon]]:text-amber-300",
  error: "[&_[data-icon]]:text-destructive",
};

/**
 * Bottom right, which on a phone is the whole width just above the navigation bar: there a toast
 * covers no navigation. An open dialog keeps clear of it (`use-room-for-toasts.ts`). Rapid Add and the open "More" sheet
 * use the bottom of a phone themselves, so `globals.css` moves the toasts to the top meanwhile. That
 * is CSS and not the `position` prop, which would start a toast anew: its time and what is read out.
 */
const OFFSET = {
  bottom: "calc(var(--bottom-covered) + 1rem)",
  right: "calc(var(--safe-right) + 1rem)",
  left: "calc(var(--safe-left) + 1rem)",
};

export function Toaster(props: ToasterProps) {
  const { toastOptions, ...rest } = props;
  return (
    <Sonner
      // An open dialog turns off the pointer for everything outside it; a toast stays usable.
      className="toaster group pointer-events-auto"
      position="bottom-right"
      offset={OFFSET}
      mobileOffset={OFFSET}
      style={STYLE}
      toastOptions={{
        ...toastOptions,
        classNames: {
          ...BASE_CLASSNAMES,
          ...(toastOptions?.classNames ?? {}),
        },
      }}
      {...rest}
    />
  );
}
