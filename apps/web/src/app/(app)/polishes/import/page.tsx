"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type {
  ArchiveReason,
  CatalogSearchResult,
  PolishImportColumnMapping,
  PolishImportField,
  PolishImportRow,
  PolishImportSession,
  PolishImportStatusChoice,
} from "swatchwatch-shared";
import { ChevronLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ARCHIVE_REASON_LABELS } from "swatchwatch-shared";
import { commitPolishImport, createPolishImport, getPolish, getPolishImport } from "@/lib/api";
import { trackImportCompleted } from "@/lib/metrics-events";
import {
  IMPORT_TABS,
  IMPORT_TAB_LABELS,
  acceptTopCandidates,
  actionCounts,
  buildImportPreview,
  changedDecisions,
  checkImportFile,
  importColumns,
  importDataRowCount,
  importMappingError,
  importRowPlans,
  importableCount,
  looksLikeText,
  lowersCount,
  pickSearchResult,
  setCandidateHeld,
  rowsForTab,
  rowsNeedingStatus,
  setActionForState,
  setColumnField,
  setRowDecision,
  setStatusChoice,
  tabCounts,
  undecidedStatusCount,
  type ImportPreview,
  type ImportTab,
} from "@/lib/polish-import";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  CatalogSearchDialog,
  ColumnMappingTable,
  CsvDropZone,
  HeaderRowSelect,
  ReviewTable,
} from "./import-components";
import { cn } from "@/lib/utils";
import { loadErrorMessage } from "@/lib/offline";

type Step = "upload" | "mapping" | "matching" | "review" | "committing" | "summary";
const ROWS_PER_PAGE = 100;
const COLLECTION_HREF = "/polishes?status=owned";

const rowCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? "row" : "rows"}`;
const polishCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? "polish" : "polishes"}`;

export default function PolishImportPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading import…" />}>
      <PolishImportWizard />
    </Suspense>
  );
}

/**
 * CSV import wizard: upload → column mapping → review (matched / needs review / not in
 * catalog / can't import) → commit → summary. The session id lives in `?session=` so a
 * reload resumes the review.
 */
function PolishImportWizard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sessionParam = searchParams.get("session");

  const [step, setStep] = useState<Step>(sessionParam ? "matching" : "upload");
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [csvText, setCsvText] = useState<string>("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [headerRowIndex, setHeaderRowIndex] = useState(-1);
  const [mapping, setMapping] = useState<PolishImportColumnMapping>({});
  const [session, setSession] = useState<PolishImportSession | null>(null);
  const [rows, setRows] = useState<PolishImportRow[]>([]);
  const [tab, setTab] = useState<ImportTab>("ambiguous");
  const [visible, setVisible] = useState(ROWS_PER_PAGE);
  const [searchRow, setSearchRow] = useState<PolishImportRow | null>(null);
  const [bulkArchiveReason, setBulkArchiveReason] = useState<ArchiveReason>("used_up");
  const loadedSessionRef = useRef<string | null>(null);

  const showSession = useCallback((loaded: PolishImportSession) => {
    setSession(loaded);
    setRows(loaded.rows);
    setFileName(loaded.fileName);
    const counts = tabCounts(loaded.rows);
    setTab(counts.ambiguous ? "ambiguous" : counts.unmatched ? "unmatched" : "matched");
    setVisible(ROWS_PER_PAGE);
    setStep(loaded.status === "committed" ? "summary" : "review");
  }, []);

  // Resume a session from the URL (reload / shared link to your own import).
  useEffect(() => {
    if (!sessionParam || loadedSessionRef.current === sessionParam) return;
    loadedSessionRef.current = sessionParam;
    let cancelled = false;
    getPolishImport(sessionParam)
      .then((loaded) => {
        if (!cancelled) showSession(loaded);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(loadErrorMessage(err, "That import could not be opened. Choose the file again."));
        setStep("upload");
        router.replace(pathname);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionParam, pathname, router, showSession]);

  const reset = useCallback(() => {
    loadedSessionRef.current = null;
    setStep("upload");
    setError(null);
    setPreview(null);
    setCsvText("");
    setSession(null);
    setRows([]);
    router.replace(pathname);
  }, [pathname, router]);

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    const problem = checkImportFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      const text = await file.text();
      if (!looksLikeText(text)) {
        setError("That file isn't a readable CSV. In your spreadsheet app, save or export it as CSV (UTF-8) and choose that file.");
        return;
      }
      const built = buildImportPreview(text);
      if (built.records.length === 0) {
        setError("That file has no rows.");
        return;
      }
      setFileName(file.name);
      setCsvText(text);
      setPreview(built);
      setHeaderRowIndex(built.headerRowIndex);
      setMapping(built.mapping);
      setStep("mapping");
    } catch {
      setError("Couldn't read that file. Is it a text CSV?");
    }
  }, []);

  const columns = useMemo(
    () => (preview ? importColumns(preview, headerRowIndex) : []),
    [preview, headerRowIndex]
  );
  const dataRows = preview ? importDataRowCount(preview, headerRowIndex) : 0;
  const mappingProblem = preview ? importMappingError(mapping, preview.columnCount, dataRows) : null;

  const upload = useCallback(async () => {
    setStep("matching");
    setError(null);
    try {
      const created = await createPolishImport({
        csv: csvText,
        fileName: fileName ?? undefined,
        mapping,
        headerRowIndex,
      });
      loadedSessionRef.current = created.id;
      showSession(created);
      router.replace(`${pathname}?session=${created.id}`);
    } catch (err: unknown) {
      setError(loadErrorMessage(err, "The file could not be matched. Try again."));
      setStep("mapping");
    }
  }, [csvText, fileName, mapping, headerRowIndex, pathname, router, showSession]);

  const commit = useCallback(async () => {
    if (!session) return;
    setStep("committing");
    setError(null);
    try {
      const response = await commitPolishImport(session.id, changedDecisions(session.rows, rows));
      trackImportCompleted(response);
      showSession(response.session);
      toast.success(
        `Imported ${polishCount(response.result.created + response.result.updated)} (${response.result.created} new, ${response.result.updated} updated)`
      );
    } catch (err: unknown) {
      setError(loadErrorMessage(err, "The import did not finish. Try again: polishes already added are not doubled."));
      setStep("review");
    }
  }, [session, rows, showSession]);

  const counts = useMemo(() => tabCounts(rows), [rows]);
  const actions = useMemo(() => actionCounts(rows), [rows]);
  const tabRows = useMemo(() => rowsForTab(rows, tab), [rows, tab]);
  const statusRows = useMemo(() => rowsNeedingStatus(rows).length, [rows]);
  const statusUndecided = useMemo(() => undecidedStatusCount(rows), [rows]);
  const plans = useMemo(() => importRowPlans(rows), [rows]);
  // A second row of one polish is skipped, so it is no polish more.
  const importable = useMemo(
    () => importableCount(rows) - [...plans.values()].filter((plan) => plan.kind === "duplicate").length,
    [rows, plans]
  );
  const lowering = useMemo(
    () =>
      rows.flatMap((row) => {
        const plan = plans.get(row.rowNumber);
        return lowersCount(plan) ? [{ row, from: plan.from, to: plan.to }] : [];
      }),
    [rows, plans]
  );

  const onDecision = useCallback((rowNumber: number, action: PolishImportRow["action"], shadeId?: string) => {
    setRows((current) => setRowDecision(current, rowNumber, action, shadeId));
  }, []);
  const onStatusChoice = useCallback((rowNumber: number, choice: PolishImportStatusChoice, reason?: ArchiveReason) => {
    setRows((current) => setStatusChoice(current, choice, reason, rowNumber));
  }, []);
  const onPick = useCallback((row: PolishImportRow, result: CatalogSearchResult) => {
    setRows((current) => pickSearchResult(current, row.rowNumber, result));
    setSearchRow(null);
    // The search does not say what the user has of it. Unread, the row says that a count may be replaced.
    void getPolish(result.shadeId)
      .then((polish) => setRows((current) => setCandidateHeld(current, result.shadeId, polish)))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        <Link
          href={COLLECTION_HREF}
          className="-ml-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Polishes
        </Link>
        <h1 className="heading-page">Import a Spreadsheet</h1>
        <p className="text-muted-foreground">Importing the same file again updates your polishes, it never doubles them.</p>
      </div>

      <StepIndicator step={step} />

      {error && step !== "matching" && step !== "committing" && (
        <ErrorState title="Import problem" message={error} className="min-h-0 py-2" />
      )}

      {step === "upload" && <CsvDropZone onFile={handleFile} />}

      {step === "mapping" && preview && (
        <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle>Check your columns</CardTitle>
            <CardDescription>
              {fileName}, {rowCount(dataRows)}.{" "}
              {preview.confident && headerRowIndex === preview.headerRowIndex
                ? "We recognized your columns; adjust anything that looks off."
                : "We couldn't recognize every column. Pick what each column holds; brand and shade name are required."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-4 sm:px-6">
            <div className="space-y-1">
              <p className="text-sm font-medium">Header row</p>
              <HeaderRowSelect records={preview.records} value={headerRowIndex} onChange={setHeaderRowIndex} />
            </div>
            <div className="overflow-x-auto">
              <ColumnMappingTable
                columns={columns}
                mapping={mapping}
                onChange={(column: number, field: PolishImportField | null) =>
                  setMapping((current) => setColumnField(current, column, field))
                }
              />
            </div>
            {mappingProblem && <p className="text-sm text-amber-700 dark:text-amber-300">{mappingProblem}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={reset}>
                Choose another file
              </Button>
              <Button disabled={Boolean(mappingProblem)} onClick={upload}>
                Match {rowCount(dataRows)}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "matching" && <BrandSpinner label="Matching your polishes to the catalog…" />}
      {step === "committing" && <BrandSpinner label="Adding polishes to your collection…" />}

      {(step === "review" || step === "summary") && session && (
        <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle>{step === "summary" ? "Import complete" : "Review matches"}</CardTitle>
            <CardDescription>
              {session.fileName ?? "Uploaded file"}, {rowCount(rows.length)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-4 sm:px-6">
            {step === "summary" && session.result && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <SummaryStat label="Added" value={session.result.created} />
                <SummaryStat label="Updated" value={session.result.updated} />
                <SummaryStat label="Skipped" value={session.result.skipped} />
                <SummaryStat label="Failed" value={session.result.failed} tone={session.result.failed ? "bad" : undefined} />
              </div>
            )}
            {step === "summary" && session.result && session.result.shadesCreated > 0 && (
              <p className="text-sm text-muted-foreground">
                {polishCount(session.result.shadesCreated)} not in the catalog{" "}
                {session.result.shadesCreated === 1 ? "was" : "were"} added as private shades only you can see.
              </p>
            )}

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Rows by match result">
              {IMPORT_TABS.map((key) => (
                <Button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  variant={tab === key ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setTab(key);
                    setVisible(ROWS_PER_PAGE);
                  }}
                >
                  {IMPORT_TAB_LABELS[key]} ({counts[key]})
                </Button>
              ))}
            </div>

            {step === "review" && statusRows > 0 && (
              <div
                className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30"
                role="group"
                aria-label="Status for rows with quantity 0"
              >
                <p className="mr-auto">
                  {statusRows} {statusRows === 1 ? "row has" : "rows have"} quantity 0 and no status. Do you want
                  {statusRows === 1 ? " it" : " them"}, or did you use {statusRows === 1 ? "it" : "them"} up?
                  {statusUndecided > 0 && (
                    <span className="text-amber-700 dark:text-amber-300"> {statusUndecided} undecided.</span>
                  )}
                </p>
                <Button variant="outline" size="sm" onClick={() => setRows((current) => setStatusChoice(current, "wishlist"))}>
                  Mark as wishlist
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRows((current) => setStatusChoice(current, "archived", bulkArchiveReason))}
                >
                  Mark as archived
                </Button>
                <div className="flex items-center gap-1" role="radiogroup" aria-label="Archive reason">
                  {(["used_up", "decluttered"] as const).map((reason) => (
                    <Button
                      key={reason}
                      role="radio"
                      aria-checked={bulkArchiveReason === reason}
                      variant={bulkArchiveReason === reason ? "secondary" : "ghost"}
                      size="xs"
                      onClick={() => setBulkArchiveReason(reason)}
                    >
                      {ARCHIVE_REASON_LABELS[reason]}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {step === "review" && lowering.length > 0 && <LoweredCounts rows={lowering} />}

            {step === "review" && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {tab === "ambiguous" && counts.ambiguous > 0 && (
                  <Button variant="outline" size="sm" onClick={() => setRows((current) => acceptTopCandidates(current))}>
                    Accept best match for undecided rows
                  </Button>
                )}
                {tab === "unmatched" && counts.unmatched > 0 && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRows((current) => setActionForState(current, "unmatched", "create"))}
                    >
                      Add all as private shades
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRows((current) => setActionForState(current, "unmatched", "skip"))}
                    >
                      Skip all
                    </Button>
                  </>
                )}
              </div>
            )}

            {tabRows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No rows here.</p>
            ) : (
              <div className="overflow-x-auto">
                <ReviewTable
                  rows={tabRows.slice(0, visible)}
                  plans={plans}
                  readOnly={step === "summary"}
                  onDecision={onDecision}
                  onStatusChoice={onStatusChoice}
                  onSearch={setSearchRow}
                />
              </div>
            )}
            {tabRows.length > visible && (
              <div className="flex justify-center">
                <Button variant="ghost" size="sm" onClick={() => setVisible((n) => n + ROWS_PER_PAGE)}>
                  Show {Math.min(ROWS_PER_PAGE, tabRows.length - visible)} more
                </Button>
              </div>
            )}

            {step === "review" ? (
              <div className="sticky bottom-(--bottom-covered) -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-b-xl border-t bg-card px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6 sm:py-4">
                <p className="text-sm text-muted-foreground">
                  <span className="max-sm:hidden">
                    {actions.match} matched
                    {actions.create > 0 && <>, {actions.create} new private</>}
                    {actions.skip > 0 && <>, {actions.skip} skipped</>}.{" "}
                  </span>
                  {actions.pending + statusUndecided > 0 && (
                    <span className="text-amber-700 dark:text-amber-300">
                      {[
                        actions.pending > 0 && `${rowCount(actions.pending)} without a match`,
                        statusUndecided > 0 && `${rowCount(statusUndecided)} without a status`,
                      ]
                        .filter(Boolean)
                        .join(" and ")}{" "}
                      will be skipped.
                    </span>
                  )}
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={reset}>
                    Start over
                  </Button>
                  <Button disabled={importable === 0} onClick={commit}>
                    Import {polishCount(importable)}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                <Button variant="outline" onClick={reset}>
                  Import another file
                </Button>
                <Button asChild>
                  <Link href={COLLECTION_HREF}>View my collection</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <CatalogSearchDialog row={searchRow} onClose={() => setSearchRow(null)} onPick={onPick} />
    </div>
  );
}

const STEPS: Array<{ key: Step[]; label: string }> = [
  { key: ["upload"], label: "Upload" },
  { key: ["mapping"], label: "Columns" },
  { key: ["matching", "review"], label: "Review" },
  { key: ["committing", "summary"], label: "Done" },
];

function StepIndicator({ step }: { step: Step }) {
  const current = STEPS.findIndex((entry) => entry.key.includes(step));
  return (
    <ol className="flex items-center gap-1.5 text-xs sm:gap-2 sm:text-sm" aria-label="Import steps">
      {STEPS.map((entry, index) => (
        <li
          key={entry.label}
          aria-current={index === current ? "step" : undefined}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-1 sm:px-3",
            index === current
              ? "border-transparent bg-accent font-medium text-accent-foreground"
              : index < current
                ? "text-foreground"
                : "text-muted-foreground"
          )}
        >
          {(entry.key.includes("matching") && step === "matching") ||
          (entry.key.includes("committing") && step === "committing") ? (
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          ) : null}
          {index + 1}. {entry.label}
        </li>
      ))}
    </ol>
  );
}

/** Named in the note above the table; every one of them says it on its own row too. */
const LOWERED_SHOWN = 5;

/** Said before anything is written: the import replaces a count, also with a smaller one (#1041). */
function LoweredCounts({ rows }: { rows: { row: PolishImportRow; from: number; to: number }[] }) {
  const more = rows.length - LOWERED_SHOWN;
  return (
    <div
      className="space-y-1 rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30"
      role="note"
      data-testid="lowered-counts"
    >
      <p className="font-medium">
        {rows.length === 1 ? "1 polish will have fewer bottles than now." : `${rows.length} polishes will have fewer bottles than now.`}
      </p>
      <ul className="list-disc pl-5">
        {rows.slice(0, LOWERED_SHOWN).map(({ row, from, to }) => (
          <li key={row.rowNumber} className="break-words">
            {row.values.brand} {row.values.name}: {from} now, {to} after
          </li>
        ))}
      </ul>
      {more > 0 && <p>And {more} more, marked in the table.</p>}
      <p className="text-muted-foreground">
        The number in your sheet replaces the one you have here. To keep yours, choose “Skip this row”.
      </p>
    </div>
  );
}

function SummaryStat({ label, value, tone }: { label: string; value: number; tone?: "bad" }) {
  return (
    <div className="rounded-xl border bg-muted/30 p-3 text-center">
      <div className={cn("text-2xl font-semibold", tone === "bad" && "text-red-600 dark:text-red-400")}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
