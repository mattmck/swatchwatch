import pLimit = require("p-limit");
import type { AzureBatchFile } from "./azure-openai-batch";

/**
 * Deletes the hex-detection batch input files left on the Azure OpenAI account from before uploads
 * carried an expiry. Azure allows 500 files without an expiry; at that point every new batch is
 * refused and detection falls back to the dearer direct calls.
 */

/**
 * Batches normally end within their 24 h completion window, but Azure may let one run longer, so age
 * alone proves nothing: files of running jobs (`fileIdsInUse`) are kept whatever their age.
 */
export const BATCH_FILE_MIN_AGE_DAYS = 3;
const DAY_SECONDS = 86_400;
const DELETE_CONCURRENCY = 5;
/** The name `submitVisionHexBatch` gives its uploads. */
const OUR_FILE_NAME = /^hex-detection-.+\.jsonl$/;

export interface BatchFileCleanupOptions {
  /** Unix seconds; files created later are looked at (0 = all). */
  afterCreatedAt: number;
  limit: number;
  dryRun: boolean;
}

export interface BatchFileCleanupDeps {
  /** Epoch milliseconds. */
  now: () => number;
  listFiles: () => Promise<AzureBatchFile[]>;
  /** Input files of batches a running ingestion job still waits for. */
  fileIdsInUse: () => Promise<ReadonlySet<string>>;
  deleteFile: (fileId: string) => Promise<void>;
}

export interface BatchFileCleanupReport {
  dryRun: boolean;
  scanned: number;
  /** Deleted, or in a dry run what would be. */
  deleted: number;
  keptRecent: number;
  keptInUse: number;
  keptExpiring: number;
  keptNotOurs: number;
  failed: number;
  byAge: Record<string, number>;
  files: { id: string; filename: string; createdAt: string; ageDays: number }[];
  failures: { id: string; error: string }[];
  nextAfterCreatedAt: number | null;
}

function ageBucket(ageDays: number): string {
  if (ageDays > 30) return "over 30 days";
  return ageDays > 7 ? "8 to 30 days" : "3 to 7 days";
}

/**
 * One batch, oldest files first. The cursor is a creation second, so files created in the same
 * second always go in one batch, even past `limit`.
 */
export async function runBatchFileCleanupBatch(
  deps: BatchFileCleanupDeps,
  options: BatchFileCleanupOptions
): Promise<BatchFileCleanupReport> {
  const nowSeconds = deps.now() / 1000;
  const inUse = await deps.fileIdsInUse();
  const files = (await deps.listFiles())
    .filter((file) => file.createdAt > options.afterCreatedAt)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  let end = Math.min(options.limit, files.length);
  while (end > 0 && end < files.length && files[end].createdAt === files[end - 1].createdAt) end += 1;
  const batch = files.slice(0, end);

  const report: BatchFileCleanupReport = {
    dryRun: options.dryRun,
    scanned: batch.length,
    deleted: 0,
    keptRecent: 0,
    keptInUse: 0,
    keptExpiring: 0,
    keptNotOurs: 0,
    failed: 0,
    byAge: {},
    files: [],
    failures: [],
    nextAfterCreatedAt: end < files.length ? batch[batch.length - 1].createdAt : null,
  };

  const doomed: AzureBatchFile[] = [];
  for (const file of batch) {
    if (file.purpose !== "batch" || !OUR_FILE_NAME.test(file.filename)) report.keptNotOurs += 1;
    else if (file.expiresAt !== null) report.keptExpiring += 1;
    else if (inUse.has(file.id)) report.keptInUse += 1;
    else if (nowSeconds - file.createdAt < BATCH_FILE_MIN_AGE_DAYS * DAY_SECONDS) report.keptRecent += 1;
    else doomed.push(file);
  }

  const limit = pLimit(DELETE_CONCURRENCY);
  const errors = await Promise.all(
    doomed.map((file) =>
      limit(async () => {
        if (options.dryRun) return null;
        try {
          await deps.deleteFile(file.id);
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      })
    )
  );
  doomed.forEach((file, index) => {
    const error = errors[index];
    if (error !== null) {
      report.failed += 1;
      report.failures.push({ id: file.id, error });
      return;
    }
    const ageDays = Math.floor((nowSeconds - file.createdAt) / DAY_SECONDS);
    const bucket = ageBucket(ageDays);
    report.deleted += 1;
    report.byAge[bucket] = (report.byAge[bucket] ?? 0) + 1;
    report.files.push({
      id: file.id,
      filename: file.filename,
      createdAt: new Date(file.createdAt * 1000).toISOString(),
      ageDays,
    });
  });
  return report;
}
