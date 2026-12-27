"use client";

import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const BASE_CLASSNAMES: NonNullable<ToasterProps["toastOptions"]>["classNames"] = {
  toast:
    "group toast group-[.toaster]:rounded-xl group-[.toaster]:border group-[.toaster]:border-border/70 group-[.toaster]:bg-card group-[.toaster]:text-card-foreground group-[.toaster]:shadow-[0_18px_44px_rgba(66,16,126,0.16)]",
  title: "group-[.toast]:font-semibold",
  description: "group-[.toast]:text-muted-foreground",
  // A finger-sized Undo.
  actionButton:
    "group-[.toast]:bg-gradient-brand group-[.toast]:text-white group-[.toast]:border-0 pointer-coarse:min-h-11 pointer-coarse:!px-4",
  cancelButton:
    "group-[.toast]:border group-[.toast]:border-border/70 group-[.toast]:bg-background group-[.toast]:text-foreground",
  closeButton:
    "group-[.toast]:border-border/70 group-[.toast]:bg-background/90 group-[.toast]:text-muted-foreground",
  success:
    "group-[.toast]:border-emerald-500/35 group-[.toast]:bg-emerald-500/10 group-[.toast]:text-emerald-900 dark:group-[.toast]:text-emerald-300",
  info:
    "group-[.toast]:border-brand-purple/35 group-[.toast]:bg-brand-pink-light/45 group-[.toast]:text-brand-purple-deep dark:group-[.toast]:bg-brand-purple/25 dark:group-[.toast]:text-brand-lilac",
  error:
    "group-[.toast]:border-destructive/45 group-[.toast]:bg-destructive/10 group-[.toast]:text-destructive dark:group-[.toast]:text-red-300",
};

/**
 * Bottom right, which on a phone is the whole width just above the navigation bar: there a toast
 * covers no navigation and no dialog's title or close button. Rapid Add and the open "More" sheet
 * use the bottom of a phone themselves, so `globals.css` moves the toasts to the top meanwhile. That
 * is CSS and not the `position` prop, which would start a toast anew: its time and what is read out.
 */
const OFFSET = {
  bottom: "calc(var(--bottom-covered) + 1rem)",
  right: "calc(var(--safe-right) + 1rem)",
  left: "calc(var(--safe-left) + 1rem)",
};

/** Sonner's own text colors on its tinted backgrounds are 3.1:1 to 4.4:1. */
const TEXT_COLORS = {
  "--success-text": "hsl(140 100% 23%)",
  "--info-text": "hsl(210 92% 39%)",
  "--warning-text": "hsl(31 92% 32%)",
  "--error-text": "hsl(360 100% 40%)",
} as CSSProperties;

export function Toaster(props: ToasterProps) {
  const { toastOptions, ...rest } = props;
  return (
    <Sonner
      // An open dialog turns off the pointer for everything outside it; a toast stays usable.
      className="toaster group pointer-events-auto"
      position="bottom-right"
      offset={OFFSET}
      mobileOffset={OFFSET}
      style={TEXT_COLORS}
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
