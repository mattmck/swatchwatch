"use client";

import { useEffect, useRef } from "react";
import { backSteps, type BackHandler } from "@/lib/back-step";

/**
 * While `open`, the browser's Back calls `onBack` instead of leaving the page (#1017). `onBack` closes
 * it, or returns false to stay open.
 */
export function useBackToClose(open: boolean, onBack: BackHandler): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => backSteps.pageShown(), []);
  useEffect(() => (open ? backSteps.open(() => latest.current()) : undefined), [open]);
}
