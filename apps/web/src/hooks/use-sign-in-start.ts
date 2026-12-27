"use client";

import { useEffect, useState } from "react";

/**
 * Runs `start` (which leaves for the sign-in page) and says while that is under way, so a slow
 * network does not look like a dead button. Cleared when it fails, and when the browser's Back button
 * restores this page as it was.
 */
export function useSignInStart(start: () => Promise<void>): { opening: boolean; open: () => void } {
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const open = () => {
    if (opening) return;
    setOpening(true);
    void start().finally(() => setOpening(false));
  };
  return { opening, open };
}
