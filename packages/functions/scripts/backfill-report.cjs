/**
 * The `--out` report of a batched admin job script (#552). It is written after every batch, so
 * the batches that finished are on disk when a later one fails, and a run resumed with `--after`
 * and the same file adds to it instead of replacing it.
 */
const fs = require("node:fs");

/**
 * `totals` (numbers) and `collected` (arrays) are the script's own running objects; on a resume
 * they are filled from the file first. Throws when the file holds the other kind of run: a dry
 * run and a real run are never mixed in one report. Throws too when `after` (the `--after` cursor)
 * is not the one the file stopped at: batches would be counted twice or left out.
 */
function openReport({ outPath, dryRun, after, totals, collected }) {
  if (outPath && after > 0 && fs.existsSync(outPath)) {
    const earlier = JSON.parse(fs.readFileSync(outPath, "utf8"));
    if (earlier.dryRun !== dryRun) {
      throw new Error(`${outPath} holds a ${earlier.dryRun ? "dry-run" : "--write"} report: use another --out file`);
    }
    if (earlier.resumeAfter !== after) {
      throw new Error(
        `${outPath} ${earlier.resumeAfter === null ? "holds a finished scan" : `resumes with --after ${earlier.resumeAfter}`}, not --after ${after}: use another --out file for a different slice`
      );
    }
    for (const key of Object.keys(totals)) totals[key] += earlier[key] ?? 0;
    for (const key of Object.keys(collected)) collected[key].unshift(...(earlier[key] ?? []));
  }
  return {
    /** Writes the report; `resumeAfter` is the next batch's cursor, null when the scan is done. */
    save(resumeAfter) {
      if (!outPath) return;
      fs.writeFileSync(outPath, JSON.stringify({ dryRun, resumeAfter, ...totals, ...collected }, null, 2));
    },
  };
}

module.exports = { openReport };
