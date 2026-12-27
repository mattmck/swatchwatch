/**
 * Remembers what the vision model was asked about a product's picture (`external_product.hex_*`), so
 * ingestion does not pay for the same question twice:
 *
 * - **Answered without a color** (`hex_unread_key`): a content-filtered picture, or one the model could
 *   not read. Every run asked again. Not asked again until the picture or the prompt changes; a run that
 *   overwrites detected hexes asks anyway.
 * - **In a batch that has not come back** (`hex_asked_key`, `hex_asked_at`, `hex_asked_job_id`): a worker
 *   restarted after it submitted a batch reads the same records again. Not asked again while that job is
 *   alive and `BATCH_ANSWER_HOURS` have not passed, overwrite or not. Once the job ended, nobody will apply
 *   the batch, so its pictures may be asked again. The batch poller clears it when the batch comes back.
 *
 * A call that failed (an outage, throttling, no configuration) or came back empty or garbled is no answer and is never remembered.
 * Every function here only saves money: a database error is logged and the run goes on as before.
 */
import { PROMPT_VERSION } from "./ai-color-detection";
import { query } from "./db";

/** A batch comes back within 24 hours. Shorter, so the next nightly run asks about one that never did. */
export const BATCH_ANSWER_HOURS = 20;

export interface HexQuestion {
  externalId: string;
  /** Checksum of the picture the model is shown. */
  checksumSha256: string;
}

/** The picture and the prompt: with either changed it is another question. */
export function hexQuestionKey(checksumSha256: string): string {
  return `${checksumSha256}|${PROMPT_VERSION}`;
}

export type HexQuestionState = "unread" | "waiting";

async function orWarn<T>(what: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    console.warn(`[hex-questions] ${what} failed: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

/** Which of these questions need not be asked, and why. */
export async function findAskedHexQuestions(
  dataSourceId: number,
  questions: readonly HexQuestion[],
  options: { overwrite: boolean }
): Promise<Map<string, HexQuestionState>> {
  if (questions.length === 0) return new Map();
  return orWarn("Looking up asked pictures", new Map<string, HexQuestionState>(), async () => {
    const result = await query<{ externalId: string; state: HexQuestionState }>(
      `SELECT ep.external_id AS "externalId",
              CASE WHEN waiting.yes
                   THEN 'waiting' ELSE 'unread' END AS state
       FROM unnest($2::text[], $3::text[]) AS q(external_id, key)
       JOIN external_product ep ON ep.data_source_id = $1 AND ep.external_id = q.external_id
       CROSS JOIN LATERAL (
         SELECT ep.hex_asked_key = q.key
            AND ep.hex_asked_at > now() - make_interval(hours => $4)
            AND EXISTS (SELECT 1 FROM ingestion_job job
                        WHERE job.ingestion_job_id = ep.hex_asked_job_id AND job.status IN ('queued', 'running')) AS yes
       ) waiting
       WHERE waiting.yes
          OR (ep.hex_unread_key = q.key AND NOT $5::boolean)`,
      [
        dataSourceId,
        questions.map((question) => question.externalId),
        questions.map((question) => hexQuestionKey(question.checksumSha256)),
        BATCH_ANSWER_HOURS,
        options.overwrite,
      ]
    );
    return new Map(result.rows.map((row) => [row.externalId, row.state]));
  });
}

/** The model answered these without a color. */
export async function rememberUnreadHexes(dataSourceId: number, questions: readonly HexQuestion[]): Promise<void> {
  if (questions.length === 0) return;
  await orWarn("Remembering unreadable pictures", undefined, async () => {
    await query(
      `UPDATE external_product ep
       SET hex_unread_key = q.key
       FROM unnest($2::text[], $3::text[]) AS q(external_id, key)
       WHERE ep.data_source_id = $1 AND ep.external_id = q.external_id`,
      [dataSourceId, questions.map((question) => question.externalId), questions.map((question) => hexQuestionKey(question.checksumSha256))]
    );
  });
}

/** These went out in a batch of this job. */
export async function rememberBatchedHexes(
  dataSourceId: number,
  jobId: number,
  questions: readonly HexQuestion[]
): Promise<void> {
  if (questions.length === 0) return;
  await orWarn("Remembering submitted pictures", undefined, async () => {
    await query(
      `UPDATE external_product ep
       SET hex_asked_key = q.key, hex_asked_at = now(), hex_asked_job_id = $4
       FROM unnest($2::text[], $3::text[]) AS q(external_id, key)
       WHERE ep.data_source_id = $1 AND ep.external_id = q.external_id`,
      [dataSourceId, questions.map((question) => question.externalId), questions.map((question) => hexQuestionKey(question.checksumSha256)), jobId]
    );
  });
}

/**
 * A batch came back. `unread`: answered without a color, so the asked picture becomes an unread one.
 * `settled`: every other row of it, with a color or an error; nothing is waiting for them any more.
 */
export async function settleBatchedHexes(
  dataSourceId: number,
  outcome: { unread: readonly string[]; settled: readonly string[] }
): Promise<void> {
  if (outcome.unread.length === 0 && outcome.settled.length === 0) return;
  await orWarn("Settling a batch's pictures", undefined, async () => {
    await query(
      `UPDATE external_product
       SET hex_unread_key = CASE WHEN external_id = ANY($2::text[]) THEN COALESCE(hex_asked_key, hex_unread_key) ELSE hex_unread_key END,
           hex_asked_key = NULL,
           hex_asked_at = NULL,
           hex_asked_job_id = NULL
       WHERE data_source_id = $1
         AND external_id = ANY($2::text[] || $3::text[])`,
      [dataSourceId, [...outcome.unread], [...outcome.settled]]
    );
  });
}
