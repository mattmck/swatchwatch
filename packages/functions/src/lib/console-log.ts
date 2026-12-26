/**
 * Console output rules for the worker (#644).
 *
 * In Azure every console LINE becomes one Application Insights trace row of about 700 bytes,
 * whatever its length, and counts towards the daily cap that stops all telemetry once hit.
 */
import { inspect } from "node:util";
import { isHostedInAzure } from "./runtime-env";

/**
 * Print objects passed to `console.*` / `context.log` on one line. Node's default puts one key per
 * line once an object is wider than 72 characters, which stored a 9-key object as 11 rows.
 * Called once by src/index.ts. Error stacks still span several lines.
 */
export function printConsoleObjectsOnOneLine(): void {
  inspect.defaultOptions.breakLength = Infinity;
  // `true` also keeps short arrays and nested objects on the line; breakLength alone does not.
  inspect.defaultOptions.compact = true;
}

/**
 * Per-item progress: a line written for every product, image or AI call. Printed on a developer's
 * machine only, because one ingestion of every source writes tens of thousands of them.
 *
 * Use it only for routine progress. Anything someone must be able to look up afterwards goes to
 * the job log (`progressLogger`), and failures stay on `console.warn` / `console.error`.
 */
export function logItem(message: string, data?: unknown): void {
  if (isHostedInAzure()) return;
  if (data === undefined || data === "") {
    console.log(message);
  } else {
    console.log(message, data);
  }
}
