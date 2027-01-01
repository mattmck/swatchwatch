"use client";

import "@/lib/back-step";

/** In the root layout, so that `lib/back-step.ts` hears of a Back before the router does (#1133). */
export function BackStepsFirst() {
  return null;
}
