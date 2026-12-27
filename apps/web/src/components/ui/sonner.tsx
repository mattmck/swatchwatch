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
  actionButton: "h-8! rounded-md! bg-primary! px-3! text-sm! font-semibold! text-primary-foreground!",
  cancelButton: "h-8! rounded-md! bg-secondary! px-3! text-sm! text-secondary-foreground!",
  closeButton: "border-border! bg-card! text-muted-foreground!",
  // The icon says how it went, by its shape too; the words stay readable.
  success: "[&_[data-icon]]:text-emerald-700 dark:[&_[data-icon]]:text-emerald-300",
  warning: "[&_[data-icon]]:text-amber-700 dark:[&_[data-icon]]:text-amber-300",
  error: "[&_[data-icon]]:text-destructive",
};

export function Toaster(props: ToasterProps) {
  const { toastOptions, ...rest } = props;
  return (
    <Sonner
      position="top-right"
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
