import type { Polish } from "swatchwatch-shared";
import { createChangeSignal } from "./change-signal";

/**
 * Tells the page on screen that a polish was changed from somewhere else in the app: a toast's Undo, the
 * Rapid Add shelf, or a save that ended after its page was left. A polish added in Photo Match can be undone
 * on the polish's own page, or on a new visit to Photo Match, whose row would go on saying "Owned" (#1016).
 */
const changes = createChangeSignal<Polish>();

/** Calls `listener` with the polish as it is after every such change; returns the way to stop. `source`: the page's own changes are not told. */
export const onPolishChanged = changes.on;
export const notifyPolishChanged = changes.notify;
