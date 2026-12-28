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
import { refreshRuntimeSettings } from "./runtime-settings";

/**
 * Ends a timer's run as failed when something in it went wrong. A timer that caught its error and
 * returned was recorded as a success, so a cleanup could stop for weeks with nobody told; the "scheduled
 * job failed" alert (infrastructure/main.tf) reads the failed runs. Call it last: the steps that still
 * could run have run by then. A timer has no retry, so the next run is the next try.
 */
export function failTimerRun(timer: string, problems: readonly unknown[]): void {
  if (problems.length === 0) return;
  const texts = problems.map((problem) => (problem instanceof Error ? problem.message : String(problem)));
  throw new Error(`${timer} failed: ${texts.join("; ")}`, { cause: problems[0] });
}

/**
 * Runs `handler` after this instance has picked up the runtime setting overrides an admin saved
 * (lib/runtime-settings.ts), so a timer or queue message reads the same flags and limits as a request.
 */
function withRuntimeSettings<Args extends unknown[], Result>(
  handler: (...args: Args) => Result | Promise<Result>
): (...args: Args) => Promise<Result> {
  return async (...args) => {
    await refreshRuntimeSettings();
    return handler(...args);
  };
}

export const registerTimer: typeof app.timer = (name, options) => {
  if (isFeatureEnabled("backgroundFunctionsDisabled")) return;
  app.timer(name, { ...options, handler: withRuntimeSettings(options.handler) });
};

export const registerStorageQueue: typeof app.storageQueue = (name, options) => {
  if (isFeatureEnabled("backgroundFunctionsDisabled")) return;
  app.storageQueue(name, { ...options, handler: withRuntimeSettings(options.handler) });
};
