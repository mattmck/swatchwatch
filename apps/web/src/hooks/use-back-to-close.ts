"use client";

import { useEffect, useRef } from "react";
import { backSteps, type BackHandler } from "@/lib/back-step";

/**
 * While `open`, the browser's Back calls `onBack` instead of leaving the page (#1017). `onBack` closes
 * it, or returns false to stay open. Every `Dialog` does this by itself (#1042); use the hook only for
 * something that lies over the page and is not one.
 */
export function useBackToClose(open: boolean, onBack: BackHandler): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => backSteps.pageShown(), []);
  useEffect(() => (open ? backSteps.open(() => latest.current()) : undefined), [open]);
}
