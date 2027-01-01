/**
 * CSV import wizard (#263): the rules it shares with the web (`packages/shared/src/import/import-review.ts`), and what
 * only the app needs.
 */
import { rowsForTab, type ImportTab, type PolishImportRow } from "swatchwatch-shared";

export {
  acceptTopCandidates,
  actionCounts,
  buildImportPreview,
  changedDecisions,
  checkImportFile,
  decisionValue,
  fieldForColumn,
  formatConfidence,
  IMPORT_TAB_LABELS,
  IMPORT_TABS,
  type ImportColumn,
  importColumns,
  importDataRowCount,
  importMappingError,
  importPlanText,
  importRowPlans,
  type ImportRowPlan,
  LOWERED_SHOWN,
  loweredCounts,
  loweredCountsText,
  lowersCount,
  polishesToImport,
  type ImportPreview,
  type ImportTab,
  parseDecisionValue,
  parseStatusChoiceValue,
  pickSearchResult,
  rowsForTab,
  rowsNeedingStatus,
  selectedCandidate,
  setActionForState,
  setColumnField,
  setRowDecision,
  setStatusChoice,
  statusChoiceValue,
  tabCounts,
  undecidedStatusCount,
} from "swatchwatch-shared";

/** Document picker types for a CSV (iOS reports text/plain or tab-separated for exports too). */
export const IMPORT_PICKER_TYPES = ["text/csv", "text/comma-separated-values", "text/tab-separated-values", "text/plain"];

/** Short "Brand · finish" line for a sheet row. */
export function rowSummary(row: Pick<PolishImportRow, "values">): string {
  const { brand, name, finishes } = row.values;
  return [name, brand, finishes.slice(0, 2).join(", ")].filter(Boolean).join(" · ");
}

/** Rows a tab shows, ordered by row number (the list is chunked by FlatList, not paged). */
export function sortedTabRows(rows: readonly PolishImportRow[], tab: ImportTab): PolishImportRow[] {
  return rowsForTab(rows, tab).sort((a, b) => a.rowNumber - b.rowNumber);
}

/** Drop a UTF-8 byte order mark so the first header cell still matches. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** UTF-8 byte length of the text (the API limit is on bytes, not characters). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}
