import type { ManicureWearStat } from "swatchwatch-shared";
import { createChangeSignal } from "./change-signal";

/**
 * Tells what is on screen that a mani was logged, undone, deleted or put back outside a form. The Undo
 * sits in a toast, which outlives the page of its button: a mani logged on a polish page can be undone
 * on the dashboard, whose numbers then change too (#1003). `wearStats` is what the write answered with;
 * null when nobody knows, so a page has to ask.
 */
const signal = createChangeSignal<readonly ManicureWearStat[] | null>();

/** Calls the listener after every such change; returns the way to stop. */
export const onManisChanged = (listener: (wearStats: readonly ManicureWearStat[] | null) => void): (() => void) =>
  signal.on(listener);

export const notifyManisChanged = (wearStats: readonly ManicureWearStat[] | null = null): void => signal.notify(wearStats);
