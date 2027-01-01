/**
 * Pure helpers of the CSV import wizard in both apps (#263, #1041, #1088): file checks, the column-mapping preview (the
 * same parser and header detection the API runs), and the local review state (decisions per row, tabs, bulk
 * actions, what an import does to a row). No React, no fetch.
 */
import type { ArchiveReason } from "../types/inventory";
import type { CatalogSearchResult, Polish } from "../types/polish";
import type {
  PolishImportAction,
  PolishImportCandidate,
  PolishImportDecision,
  PolishImportMatchState,
  PolishImportRow,
  PolishImportStatusChoice,
} from "../types/polish-import";
import { parseCsv, type CsvDelimiter } from "./csv";
import {
  detectPolishImportHeader,
  importMatchKey,
  importRowNeedsStatus,
  POLISH_IMPORT_FIELDS,
  POLISH_IMPORT_MAX_BYTES,
  POLISH_IMPORT_MAX_ROWS,
  stripFormulaGuard,
  validateImportMapping,
  type PolishImportColumnMapping,
  type PolishImportField,
} from "./polish-import";

const ALLOWED_EXTENSIONS = [".csv", ".tsv", ".txt"];
/** Sample values shown per column in the mapping step. */
const SAMPLE_VALUES = 3;

/** Reject files the API would refuse before reading them. Returns an error message or null. */
export function checkImportFile(file: { name: string; size: number }): string | null {
  const lower = file.name.toLowerCase();
  if (/\.(xlsx|xls|numbers|ods)$/.test(lower)) {
    return "Spreadsheet files can't be read directly. Export or \"Save as\" CSV first, then upload that file.";
  }
  if (lower.includes(".") && !ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return "Upload a .csv file (comma, semicolon or tab separated).";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > POLISH_IMPORT_MAX_BYTES) {
    return `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${POLISH_IMPORT_MAX_BYTES / 1024 / 1024} MB. Split it and import each part.`;
  }
  return null;
}

/**
 * False for a file that is not text at all, such as a photo or a spreadsheet renamed to .csv. A few
 * unreadable characters are fine: Excel's older CSV formats store accents in another encoding.
 */
export function looksLikeText(text: string): boolean {
  if (text.includes("\u0000")) return false;
  const unreadable = text.split("\uFFFD").length - 1;
  return unreadable <= text.length * 0.05;
}

export interface ImportColumn {
  index: number;
  /** Header cell, or "Column N" for a headerless sheet. */
  label: string;
  samples: string[];
}

export interface ImportPreview {
  delimiter: CsvDelimiter;
  /** Every non-blank record (header included), for re-deriving columns when the header row changes. */
  records: string[][];
  headerRowIndex: number;
  mapping: PolishImportColumnMapping;
  /** False when the header could not be recognized with confidence: the user must check the mapping. */
  confident: boolean;
  columnCount: number;
}

/** Parse the file locally and detect its header row + mapping (mirrors the API). */
export function buildImportPreview(text: string): ImportPreview {
  const parsed = parseCsv(text, { maxRecords: POLISH_IMPORT_MAX_ROWS + 12 });
  const detected = detectPolishImportHeader(parsed.records);
  const columnCount = parsed.records.reduce((max, record) => Math.max(max, record.length), 0);
  return {
    delimiter: parsed.delimiter,
    records: parsed.records,
    headerRowIndex: detected.headerRowIndex,
    mapping: detected.mapping,
    confident: detected.confident,
    columnCount,
  };
}

/** Columns with their header label and a few sample values below the header row. */
export function importColumns(preview: Pick<ImportPreview, "records" | "columnCount">, headerRowIndex: number): ImportColumn[] {
  const header = headerRowIndex >= 0 ? preview.records[headerRowIndex] ?? [] : [];
  const data = preview.records.slice(headerRowIndex + 1);
  return Array.from({ length: preview.columnCount }, (_, index) => ({
    index,
    label: header[index]?.trim() || `Column ${index + 1}`,
    samples: data
      .map((record) => stripFormulaGuard(record[index] ?? "").trim())
      .filter((value) => value.length > 0)
      .slice(0, SAMPLE_VALUES),
  }));
}

/** Data rows the import will contain for a header row choice. */
export function importDataRowCount(preview: Pick<ImportPreview, "records">, headerRowIndex: number): number {
  return Math.max(0, preview.records.length - (headerRowIndex + 1));
}

/** Field mapped to a column, if any. */
export function fieldForColumn(mapping: PolishImportColumnMapping, column: number): PolishImportField | null {
  return POLISH_IMPORT_FIELDS.find((field) => mapping[field] === column) ?? null;
}

/**
 * Assign `field` to `column` (or clear the column with `null`). A field lives on one column
 * and a column holds one field, so the previous holders are cleared.
 */
export function setColumnField(
  mapping: PolishImportColumnMapping,
  column: number,
  field: PolishImportField | null
): PolishImportColumnMapping {
  const next: PolishImportColumnMapping = {};
  for (const key of POLISH_IMPORT_FIELDS) {
    const current = mapping[key];
    if (current === undefined || current === column || key === field) continue;
    next[key] = current;
  }
  if (field) next[field] = column;
  return next;
}

/** Problem with the mapping that blocks upload, or null. */
export function importMappingError(mapping: PolishImportColumnMapping, columnCount: number, dataRows: number): string | null {
  if (dataRows === 0) return "There are no rows below the header row.";
  if (dataRows > POLISH_IMPORT_MAX_ROWS) {
    return `This file has ${dataRows} rows; imports are limited to ${POLISH_IMPORT_MAX_ROWS}. Split it and import each part.`;
  }
  return validateImportMapping(mapping, columnCount);
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export type ImportTab = PolishImportMatchState;
export const IMPORT_TABS: readonly ImportTab[] = ["matched", "ambiguous", "unmatched", "invalid"];

export const IMPORT_TAB_LABELS: Readonly<Record<ImportTab, string>> = {
  matched: "Matched",
  ambiguous: "Needs review",
  unmatched: "Not in catalog",
  invalid: "Can't import",
};

export function rowsForTab(rows: readonly PolishImportRow[], tab: ImportTab): PolishImportRow[] {
  return rows.filter((row) => row.matchState === tab);
}

export function tabCounts(rows: readonly PolishImportRow[]): Record<ImportTab, number> {
  const counts: Record<ImportTab, number> = { matched: 0, ambiguous: 0, unmatched: 0, invalid: 0 };
  for (const row of rows) counts[row.matchState] += 1;
  return counts;
}

/** What will happen on commit, per action (pending rows are skipped). */
export function actionCounts(rows: readonly PolishImportRow[]): Record<PolishImportAction, number> {
  const counts: Record<PolishImportAction, number> = { match: 0, create: 0, skip: 0, pending: 0 };
  for (const row of rows) counts[row.action] += 1;
  return counts;
}

/** Set one row's decision. `shadeId` is required for `match` and ignored otherwise. */
export function setRowDecision(
  rows: readonly PolishImportRow[],
  rowNumber: number,
  action: PolishImportAction,
  shadeId?: string | null
): PolishImportRow[] {
  return rows.map((row) => {
    if (row.rowNumber !== rowNumber || row.matchState === "invalid") return row;
    if (action === "match" && !shadeId) return row;
    return { ...row, action, shadeId: action === "match" ? shadeId ?? null : null };
  });
}

/** Ambiguous rows still pending → match their best candidate. */
export function acceptTopCandidates(rows: readonly PolishImportRow[]): PolishImportRow[] {
  return rows.map((row) =>
    row.matchState === "ambiguous" && row.action === "pending" && row.candidates[0]
      ? { ...row, action: "match", shadeId: row.candidates[0].shadeId }
      : row
  );
}

/** Set every row in `state` to `action` (create / skip), e.g. "create all unmatched". */
export function setActionForState(
  rows: readonly PolishImportRow[],
  state: Exclude<PolishImportMatchState, "invalid">,
  action: "create" | "skip"
): PolishImportRow[] {
  return rows.map((row) => (row.matchState === state ? { ...row, action, shadeId: null } : row));
}

/** Add a catalog-search pick as a candidate (if new) and match the row to it. */
export function pickSearchResult(
  rows: readonly PolishImportRow[],
  rowNumber: number,
  result: Pick<CatalogSearchResult, "shadeId" | "brand" | "name" | "finishes" | "similarity">
): PolishImportRow[] {
  return rows.map((row) => {
    if (row.rowNumber !== rowNumber || row.matchState === "invalid") return row;
    const known = row.candidates.some((candidate) => candidate.shadeId === result.shadeId);
    const candidate: PolishImportCandidate = {
      shadeId: result.shadeId,
      brand: result.brand,
      name: result.name,
      finishes: result.finishes ?? [],
      hex: null,
      confidence: Math.round(result.similarity * 1000) / 1000,
      inCollection: false,
      userSubmitted: false,
      exactMatch: false,
    };
    return {
      ...row,
      candidates: known ? row.candidates : [...row.candidates, candidate],
      action: "match",
      shadeId: result.shadeId,
    };
  });
}

// ── Quantity-0 rows without a status (D5b) ──────────────────────────────────

/** Rows that will import and need a wishlist / archived choice (quantity 0, no status cell). */
export function rowsNeedingStatus(rows: readonly PolishImportRow[]): PolishImportRow[] {
  return rows.filter((row) => row.matchState !== "invalid" && row.action !== "skip" && importRowNeedsStatus(row.values));
}

/** Of `rowsNeedingStatus`, the ones still undecided (commit skips them). */
export function undecidedStatusCount(rows: readonly PolishImportRow[]): number {
  return rowsNeedingStatus(rows).filter((row) => !row.statusChoice).length;
}

/** Rows commit will write: a match/create decision and, when one is needed, a status choice. */
export function importableCount(rows: readonly PolishImportRow[]): number {
  return rows.filter(
    (row) =>
      (row.action === "match" || row.action === "create") &&
      (!importRowNeedsStatus(row.values) || Boolean(row.statusChoice))
  ).length;
}

/**
 * Set the status choice on rows that need one: every such row (the bulk "Mark as wishlist" /
 * "Mark as archived"), or only `rowNumber`. `archived` carries a reason (default `used_up`).
 */
export function setStatusChoice(
  rows: readonly PolishImportRow[],
  choice: PolishImportStatusChoice,
  reason: ArchiveReason = "used_up",
  rowNumber?: number
): PolishImportRow[] {
  return rows.map((row) => {
    if (rowNumber !== undefined && row.rowNumber !== rowNumber) return row;
    if (row.matchState === "invalid" || !importRowNeedsStatus(row.values)) return row;
    return { ...row, statusChoice: choice, archiveReason: choice === "archived" ? reason : null };
  });
}

/** Encode/decode a row's status choice as one Select value (`wishlist`, `archived:used_up`, …). */
export function statusChoiceValue(row: Pick<PolishImportRow, "statusChoice" | "archiveReason">): string {
  if (row.statusChoice === "archived") return `archived:${row.archiveReason ?? "used_up"}`;
  return row.statusChoice ?? "";
}

export function parseStatusChoiceValue(value: string): { choice: PolishImportStatusChoice; reason?: ArchiveReason } | null {
  if (value === "wishlist") return { choice: "wishlist" };
  if (value === "archived:used_up" || value === "archived:decluttered") {
    return { choice: "archived", reason: value.slice("archived:".length) as ArchiveReason };
  }
  return null;
}

// ── What an import does to a row (#1041) ─────────────────────────────────────

/** What importing a row does to the bottles the user has of that polish; `from` is null when not known. */
export interface ImportCountChange {
  kind: "count";
  from: number | null;
  to: number;
}

/** The import skips it: an earlier row of the sheet, `of`, is the same polish. */
export interface ImportDuplicate {
  kind: "duplicate";
  of: number;
}

export type ImportRowPlan = ImportCountChange | ImportDuplicate;

const willImport = (row: PolishImportRow) =>
  row.matchState !== "invalid" &&
  row.outcome !== "skipped" &&
  row.outcome !== "failed" &&
  (row.action === "match" || row.action === "create") &&
  (!importRowNeedsStatus(row.values) || Boolean(row.statusChoice));

/**
 * The count a row replaces: the import sets the number the sheet names, it does not add to it. Null when
 * it names no quantity, for a polish without bottles in the collection or on the destash list, and when
 * the number stays what it is.
 */
function countChange(row: PolishImportRow): ImportCountChange | null {
  const to = row.values.quantity;
  if (to === undefined) return null;
  // "New private shade" ends on a polish that exists already when there is one, the catalog's too: the
  // server says which (`createTarget`).
  const target = row.action === "create" ? row.createTarget : selectedCandidate(row);
  if (target === null) return null;
  if (target?.held === undefined) return { kind: "count", from: null, to };
  const { held } = target;
  if (!held || (held.status !== "owned" && held.status !== "destash") || held.quantity === to) return null;
  return { kind: "count", from: held.quantity, to };
}

/**
 * What the import will do to each row that is worth a word, by row number: rows are taken in the sheet's
 * order, and a later row of a polish that is dealt with already is skipped, as the commit does it.
 */
export function importRowPlans(rows: readonly PolishImportRow[]): Map<number, ImportRowPlan> {
  const plans = new Map<number, ImportRowPlan>();
  const dealtWith = new Map<string, number>();
  for (const row of rows) {
    if (!willImport(row)) continue;
    const shadeId = row.action === "match" ? row.shadeId : row.createTarget?.shadeId;
    const keys = [
      ...(shadeId ? [`shade:${shadeId}`] : []),
      ...(row.action === "create" ? [`new:${importMatchKey(row.values.brand)}|${importMatchKey(row.values.name)}`] : []),
    ];
    const of = keys.map((key) => dealtWith.get(key)).find((earlier) => earlier !== undefined);
    if (of !== undefined) {
      plans.set(row.rowNumber, { kind: "duplicate", of });
      continue;
    }
    for (const key of keys) dealtWith.set(key, row.rowNumber);
    const change = countChange(row);
    if (change) plans.set(row.rowNumber, change);
  }
  return plans;
}

const bottleCount = (count: number) => (count === 1 ? "1 bottle" : `${count} bottles`);

/** A row's plan in words, before the import or (`done`) after it. */
export function importPlanText(plan: ImportRowPlan, done = false): string {
  if (plan.kind === "duplicate") return `The same polish as row ${plan.of} of your sheet, so this row is skipped.`;
  if (plan.from === null) return `If you have this polish already, its count becomes ${plan.to}.`;
  return done
    ? `${bottleCount(plan.from)} before, now ${plan.to}`
    : `You have ${bottleCount(plan.from)}. This sets it to ${plan.to}.`;
}

/** Whether the plan takes bottles away. */
export function lowersCount(plan: ImportRowPlan | undefined): plan is ImportCountChange & { from: number } {
  return plan?.kind === "count" && plan.from !== null && plan.to < plan.from;
}

/** The rows that take bottles away, in the sheet's order. */
export function loweredCounts(
  rows: readonly PolishImportRow[],
  plans: ReadonlyMap<number, ImportRowPlan>
): { row: PolishImportRow; from: number; to: number }[] {
  return rows.flatMap((row) => {
    const plan = plans.get(row.rowNumber);
    return lowersCount(plan) ? [{ row, from: plan.from, to: plan.to }] : [];
  });
}

/** How many `loweredCounts` the note above the rows names; each of them says it on its own row too. */
export const LOWERED_SHOWN = 5;

/** The heading of that note. */
export function loweredCountsText(count: number): string {
  return count === 1 ? "1 polish will have fewer bottles than now." : `${count} polishes will have fewer bottles than now.`;
}

/** How many polishes the import saves: a second row of one polish is skipped, so it is no polish more. */
export function polishesToImport(rows: readonly PolishImportRow[], plans: ReadonlyMap<number, ImportRowPlan>): number {
  return importableCount(rows) - [...plans.values()].filter((plan) => plan.kind === "duplicate").length;
}

/** What the user has of a polish found by search, once it was read. */
export function setCandidateHeld(
  rows: readonly PolishImportRow[],
  shadeId: string,
  polish: Pick<Polish, "status" | "quantity">
): PolishImportRow[] {
  const held = polish.status ? { status: polish.status, quantity: polish.quantity ?? 0 } : null;
  return rows.map((row) =>
    row.candidates.some((candidate) => candidate.shadeId === shadeId && candidate.held === undefined)
      ? {
          ...row,
          candidates: row.candidates.map((candidate) =>
            candidate.shadeId === shadeId && candidate.held === undefined ? { ...candidate, held, inCollection: held !== null } : candidate
          ),
        }
      : row
  );
}

/** Decisions that differ from what the server stored (sent with commit). */
export function changedDecisions(
  original: readonly PolishImportRow[],
  edited: readonly PolishImportRow[]
): PolishImportDecision[] {
  const before = new Map(original.map((row) => [row.rowNumber, row]));
  const out: PolishImportDecision[] = [];
  for (const row of edited) {
    const prior = before.get(row.rowNumber);
    if (!prior) continue;
    const decision: PolishImportDecision = { rowNumber: row.rowNumber };
    if (row.action !== "pending" && (prior.action !== row.action || prior.shadeId !== row.shadeId)) {
      decision.action = row.action;
      if (row.action === "match") decision.shadeId = row.shadeId ?? undefined;
    }
    if (
      row.statusChoice &&
      (prior.statusChoice !== row.statusChoice || (prior.archiveReason ?? null) !== (row.archiveReason ?? null))
    ) {
      decision.statusChoice = row.statusChoice;
      if (row.statusChoice === "archived" && row.archiveReason) decision.archiveReason = row.archiveReason;
    }
    if (decision.action || decision.statusChoice) out.push(decision);
  }
  return out;
}

/** Encode/decode a row decision as one Select value. */
export function decisionValue(row: Pick<PolishImportRow, "action" | "shadeId">): string {
  return row.action === "match" && row.shadeId ? `match:${row.shadeId}` : row.action;
}

export function parseDecisionValue(value: string): { action: PolishImportAction; shadeId?: string } {
  if (value.startsWith("match:")) return { action: "match", shadeId: value.slice("match:".length) };
  if (value === "create" || value === "skip" || value === "pending") return { action: value };
  return { action: "pending" };
}

export function formatConfidence(confidence: number): string {
  return `${Math.round(Math.max(0, Math.min(1, confidence)) * 100)}%`;
}

/** The candidate a row is currently matched to, if any. */
export function selectedCandidate(row: PolishImportRow): PolishImportCandidate | null {
  if (row.action !== "match" || !row.shadeId) return null;
  return row.candidates.find((candidate) => candidate.shadeId === row.shadeId) ?? null;
}
