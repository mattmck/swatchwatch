/**
 * Registration of the functions that start without a request: timers and queue consumers. Use these
 * instead of `app.timer` / `app.storageQueue`, so that `BACKGROUND_FUNCTIONS_DISABLED=true` leaves
 * them all out of an app (#885).
 *
 * Two Function Apps can serve the same database and queue for a while (the move to Flex
 * Consumption), and then only one may run them, or every timer fires twice. Azure's own
 * `AzureWebJobs.<name>.Disabled` setting cannot do this: on Linux it has no effect on a function
 * with a hyphen in its name, and all of ours have one.
 */
import { app } from "@azure/functions";
import { isFeatureEnabled } from "./feature-flags";

export const registerTimer: typeof app.timer = (name, options) => {
  if (!isFeatureEnabled("backgroundFunctionsDisabled")) app.timer(name, options);
};

export const registerStorageQueue: typeof app.storageQueue = (name, options) => {
  if (!isFeatureEnabled("backgroundFunctionsDisabled")) app.storageQueue(name, options);
};
