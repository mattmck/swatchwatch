import { InvocationContext } from "@azure/functions";
import type { IngestionLogEntry, IngestionLogLevel } from "swatchwatch-shared";
import { updateIngestionJobMetrics } from "./ingestion-repo";
import {
  compactJobLog,
  createJobLogEntry,
  JobLogLimits,
  resolveJobLogLimits,
  sanitizeJobLog,
} from "./job-log";

export type LogLevel = IngestionLogLevel;
export type LogEntry = IngestionLogEntry;

export interface JobLoggerOptions {
  jobId: number;
  context: InvocationContext;
  baseMetrics?: Record<string, unknown>;
  flushIntervalMs?: number;
  /** Entries kept in `metrics.logs`; defaults to `INGESTION_JOB_LOG_MAX_ENTRIES` (see job-log.ts). */
  maxEntries?: number;
}

function parseIntEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

/**
 * JobLogger accumulates structured log entries during job execution
 * and periodically flushes them to the job's metrics_json field.
 *
 * The stored log is bounded (see job-log.ts): it keeps the start of the run, the most recent
 * lines and one marker counting the lines omitted in between, so a long run never silently
 * loses its beginning.
 *
 * Also forwards all logs to the Azure Functions context logger.
 */
export class JobLogger {
  private readonly jobId: number;
  private readonly context: InvocationContext;
  private entries: LogEntry[] = [];
  private readonly limits: JobLogLimits;
  private baseMetrics: Record<string, unknown>;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  /** Bumped on every change to `entries`; compared with the version last flushed. */
  private version = 0;
  private flushedVersion = 0;
  /** Tail of the row-write chain (see {@link write}); never rejects. */
  private writes: Promise<unknown> = Promise.resolve();
  private flushPending = false;
  private flushesStopped = false;
  private readonly flushIntervalMs: number;

  constructor(options: JobLoggerOptions) {
    this.jobId = options.jobId;
    this.context = options.context;
    this.baseMetrics = options.baseMetrics || {};
    this.limits = resolveJobLogLimits(options.maxEntries);

    this.flushIntervalMs =
      options.flushIntervalMs ??
      parseIntEnv(process.env.INGESTION_LOG_FLUSH_INTERVAL_MS, 10000, 1000, 120000);
  }

  /**
   * Start writing the log to the job row periodically. Call it only once this invocation owns the
   * row: before that a flush would replace another invocation's (or the AI batch poller's) metrics.
   */
  startPeriodicFlush(): void {
    if (this.flushTimer || this.flushesStopped || this.flushIntervalMs <= 0) {
      return;
    }
    this.flushTimer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
  }

  /**
   * Run one write of the job row. Writes of this logger never overlap: each starts after the
   * previous one has settled and reads the metrics at that moment, so a slow periodic flush can
   * never land after, and undo, a later write such as the `awaiting_ai` hand-over (#630). Every
   * write of the row by the worker must go through here.
   */
  write<T>(operation: (metrics: Record<string, unknown>) => Promise<T>): Promise<T> {
    const run = this.writes.then(async () => {
      const writingVersion = this.version;
      const result = await operation(this.getMetricsWithLogs());
      this.flushedVersion = writingVersion;
      return result;
    });
    this.writes = run.catch(() => undefined);
    return run;
  }

  private addEntry(level: LogLevel, msg: string, data?: Record<string, unknown>): void {
    this.entries.push(createJobLogEntry(level, msg, data));
    if (this.entries.length > this.limits.maxEntries) {
      this.entries = compactJobLog(this.entries, this.limits);
    }
    this.version += 1;
  }

  debug(msg: string, data?: Record<string, unknown>): void {
    this.addEntry("debug", msg, data);
    if (data) {
      this.context.log(`[DEBUG] ${msg}`, data);
    } else {
      this.context.log(`[DEBUG] ${msg}`);
    }
  }

  info(msg: string, data?: Record<string, unknown>): void {
    this.addEntry("info", msg, data);
    if (data) {
      this.context.log(`[INFO] ${msg}`, data);
    } else {
      this.context.log(`[INFO] ${msg}`);
    }
  }

  warn(msg: string, data?: Record<string, unknown>): void {
    this.addEntry("warn", msg, data);
    if (data) {
      this.context.warn(`[WARN] ${msg}`, data);
    } else {
      this.context.warn(`[WARN] ${msg}`);
    }
  }

  error(msg: string, data?: Record<string, unknown>): void {
    this.addEntry("error", msg, data);
    if (data) {
      this.context.error(`[ERROR] ${msg}`, data);
    } else {
      this.context.error(`[ERROR] ${msg}`);
    }
  }

  /**
   * Restore log entries persisted by earlier invocations of the same job (ingestion
   * continuations, the AI batch poller), so the job's log spans the whole run. Malformed
   * entries are dropped; the merged log is bounded like any other (head + marker + tail).
   */
  restoreEntries(entries: unknown): void {
    const restored = sanitizeJobLog(entries);
    if (restored.length === 0) {
      return;
    }
    this.entries = compactJobLog([...restored, ...this.entries], this.limits);
    // Force the next flush to write the merged history.
    this.version += 1;
  }

  /**
   * Update base metrics that get merged with logs on flush.
   */
  updateBaseMetrics(metrics: Record<string, unknown>): void {
    this.baseMetrics = { ...this.baseMetrics, ...metrics };
  }

  /**
   * Get current log entries (for final metrics).
   */
  getEntries(): LogEntry[] {
    return [...this.entries];
  }

  /**
   * Get metrics object with logs included.
   */
  getMetricsWithLogs(): Record<string, unknown> {
    return {
      ...this.baseMetrics,
      // A copy: lines added while the write waits for a connection must not appear beside older metrics.
      logs: [...this.entries],
    };
  }

  /**
   * Flush logs to the database if there are new entries.
   */
  async flush(): Promise<void> {
    if (this.version === this.flushedVersion || this.flushPending) {
      return;
    }

    this.flushPending = true;
    try {
      await this.write(async (metrics) => {
        // Re-checked when the flush's turn comes: an earlier write may have covered it, or this
        // invocation may have given the row up meanwhile.
        if (this.flushesStopped || this.version === this.flushedVersion) {
          return;
        }
        await updateIngestionJobMetrics(this.jobId, metrics);
      });
    } catch (err) {
      // Don't let flush errors break the job - just log to context
      this.context.warn("Failed to flush job logs:", err);
    } finally {
      this.flushPending = false;
    }
  }

  /**
   * Stop the flush timer and do a final flush. Pass `{ flush: false }` when this invocation
   * must not write to the job row any more (e.g. another invocation now owns the job). Either
   * way it resolves only after a write already in flight has settled.
   */
  async dispose(options?: { flush?: boolean }): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (options?.flush === false) {
      this.flushesStopped = true;
      await this.writes;
      return;
    }
    // A flush already queued may predate the last lines: let it settle, then write the rest.
    await this.writes;
    await this.flush();
  }
}
