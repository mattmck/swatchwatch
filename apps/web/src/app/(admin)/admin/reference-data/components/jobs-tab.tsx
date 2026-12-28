"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isStoreClosedIngestionJob, type AdminSourceListItem, type IngestionJob } from "swatchwatch-shared";
import { JOB_RUNS_PAGE_SIZE, jobRunsPageCount, nextJobRunSort, sortJobRuns, type JobRunSort, type JobRunSortKey } from "@/lib/admin-jobs";
import { listAdminJobs, listAdminSources } from "@/lib/api";
import { bringIntoView } from "@/lib/bring-into-view";
import { ingestionJobStatusLabel, STORE_CLOSED_BADGE_CLASS, STORE_CLOSED_TITLE } from "@/lib/ingestion-job-status";
import { sourceLabel, sourceTypeLabel } from "@/lib/source-groups";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SortableHead } from "./sources/sites-table";

const SORT_COLUMNS: Array<{ key: JobRunSortKey; label: string; numeric?: boolean }> = [
  { key: "source", label: "Data source" },
  { key: "jobType", label: "Job type" },
  { key: "status", label: "Status" },
  { key: "started", label: "Started" },
  { key: "completed", label: "Completed" },
  { key: "records", label: "Records processed", numeric: true },
];

type JobStatusFilter = "all" | IngestionJob["status"];

function formatDateTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function statusBadgeClass(status: IngestionJob["status"]): string {
  switch (status) {
    case "queued":
      return "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300";
    case "running":
      return "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300";
    case "succeeded":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300";
    case "failed":
      return "border-destructive/40 bg-destructive/10 text-red-800 dark:text-red-300";
    case "cancelled":
      return "border-border bg-muted text-muted-foreground";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

/** Both the stored name (`OrlyShopify`) and the one the table shows (`Orly`), so either finds the row. */
function sourceSearchText(job: IngestionJob, sources: ReadonlyMap<string, AdminSourceListItem>): string {
  const source = job.dataSourceName ? sources.get(job.dataSourceName) : undefined;
  return `${job.dataSourceName ?? ""} ${source ? sourceLabel(source) : ""}`;
}

/** The brand or shop name with its shop system; the stored name when the source is not in the list. */
function SourceName({ job, source }: { job: IngestionJob; source: AdminSourceListItem | undefined }) {
  if (!source) return <>{job.dataSourceName ?? `Source ${job.dataSourceId}`}</>;
  return (
    <span title={source.name}>
      {sourceLabel(source)}
      {source.fetchable && <span className="text-muted-foreground"> · {sourceTypeLabel(source)}</span>}
    </span>
  );
}

export function JobsTab() {
  const latestRequestRef = useRef(0);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [jobTypeFilter, setJobTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<JobStatusFilter>("all");
  const [page, setPage] = useState(1);
  // Orders the loaded page only; null is the API order (newest first).
  const [sort, setSort] = useState<JobRunSort | null>(null);

  // Names only: without the admin list the table shows the stored source name.
  const [sources, setSources] = useState<ReadonlyMap<string, AdminSourceListItem>>(new Map());
  useEffect(() => {
    let cancelled = false;
    listAdminSources()
      .then((response) => {
        if (!cancelled) setSources(new Map(response.sources.map((source) => [source.name, source])));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [selectedErrorJob, setSelectedErrorJob] = useState<IngestionJob | null>(null);

  // The API filters by status and pages; the text filters below narrow the loaded page.
  const loadJobs = useCallback(async () => {
    const request = ++latestRequestRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const response = await listAdminJobs({
        page,
        pageSize: JOB_RUNS_PAGE_SIZE,
        status: statusFilter === "all" ? undefined : statusFilter,
      });
      // A slower answer for an earlier page or status must not replace the current one.
      if (request !== latestRequestRef.current) return;
      setJobs(response.jobs);
      setTotal(response.total);
    } catch (loadError: unknown) {
      if (request !== latestRequestRef.current) return;
      setJobs([]);
      setTotal(0);
      setError(loadError instanceof Error ? loadError.message : "Failed to load admin jobs");
    } finally {
      if (request === latestRequestRef.current) setIsLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const filteredJobs = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const normalizedSource = sourceFilter.trim().toLowerCase();
    const normalizedJobType = jobTypeFilter.trim().toLowerCase();

    const filtered = jobs.filter((job) => {
      if (normalizedSource.length > 0) {
        const sourceText = `${sourceSearchText(job, sources)} ${job.dataSourceId}`.toLowerCase();
        if (!sourceText.includes(normalizedSource)) return false;
      }

      if (normalizedJobType.length > 0 && !job.jobType.toLowerCase().includes(normalizedJobType)) {
        return false;
      }

      if (normalizedQuery.length > 0) {
        const haystack = [
          job.jobType,
          job.status,
          // The label shown in the table ("Store closed"), so searching for it finds the row.
          ingestionJobStatusLabel(job),
          sourceSearchText(job, sources),
          String(job.dataSourceId),
          String(job.ingestionJobId),
          job.errorSummary ?? "",
        ]
          .join(" ")
          .toLowerCase();

        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });
    return sortJobRuns(filtered, sort, {
      source: (job) => {
        const source = job.dataSourceName ? sources.get(job.dataSourceName) : undefined;
        return source ? sourceLabel(source) : (job.dataSourceName ?? `Source ${job.dataSourceId}`);
      },
      status: ingestionJobStatusLabel,
    });
  }, [jobs, query, sourceFilter, jobTypeFilter, sources, sort]);

  const pageCount = jobRunsPageCount(total);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge variant="outline" className="tabular-nums">
          {filteredJobs.length} shown / {total} {statusFilter === "all" ? "total" : statusFilter}
        </Badge>
        <Button variant="outline" onClick={() => void loadJobs()} disabled={isLoading}>
          {isLoading ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {pageCount > 1 && (
        <p className="text-sm text-muted-foreground">
          The status filter covers every run. The three text filters and the column sort look only at the {jobs.length} runs on this page.
        </p>
      )}
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        <Input
          aria-label="Search jobs on this page"
          placeholder="Search this page…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Input
          aria-label="Filter data source on this page"
          placeholder="Filter data source…"
          value={sourceFilter}
          onChange={(event) => setSourceFilter(event.target.value)}
        />
        <Input
          aria-label="Filter job type on this page"
          placeholder="Filter job type…"
          value={jobTypeFilter}
          onChange={(event) => setJobTypeFilter(event.target.value)}
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value as JobStatusFilter);
            setPage(1);
          }}
        >
          <SelectTrigger aria-label="Status">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="queued">Queued</SelectItem>
            <SelectItem value="running">Running</SelectItem>
            <SelectItem value="succeeded">Succeeded</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {SORT_COLUMNS.map((c) => (
                <SortableHead
                  key={c.key}
                  label={c.label}
                  numeric={c.numeric}
                  active={sort?.key === c.key}
                  dir={sort?.dir ?? "desc"}
                  onClick={() => setSort(nextJobRunSort(sort, c.key))}
                />
              ))}
              <TableHead className="w-28">Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredJobs.length === 0 && !isLoading && !error && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  No jobs found.
                </TableCell>
              </TableRow>
            )}
            {isLoading && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  Loading jobs…
                </TableCell>
              </TableRow>
            )}
            {filteredJobs.map((job) => (
              <TableRow key={job.ingestionJobId}>
                <TableCell>
                  <SourceName job={job} source={job.dataSourceName ? sources.get(job.dataSourceName) : undefined} />
                </TableCell>
                <TableCell title={job.jobType}>{job.jobType.replace(/_/g, " ")}</TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={isStoreClosedIngestionJob(job) ? STORE_CLOSED_BADGE_CLASS : statusBadgeClass(job.status)}
                    title={isStoreClosedIngestionJob(job) ? STORE_CLOSED_TITLE : undefined}
                  >
                    {ingestionJobStatusLabel(job)}
                  </Badge>
                </TableCell>
                <TableCell>{formatDateTime(job.startedAt)}</TableCell>
                <TableCell>{formatDateTime(job.completedAt)}</TableCell>
                <TableCell className="text-right">{job.recordsProcessed ?? "—"}</TableCell>
                <TableCell>
                  {job.errorSummary ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2"
                      onClick={() => setSelectedErrorJob(job)}
                    >
                      Error
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-end gap-2">
          <span className="text-sm tabular-nums text-muted-foreground">
            Page {page} of {pageCount}
          </span>
          <Button variant="outline" size="sm" onClick={() => setPage(page - 1)} disabled={isLoading || page <= 1}>
            Newer
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(page + 1)}
            disabled={isLoading || page >= pageCount}
          >
            Older
          </Button>
        </div>
      )}

      {selectedErrorJob && (
        <div
          key={selectedErrorJob.ingestionJobId}
          ref={bringIntoView}
          className="scroll-mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-destructive">
              Error details for job #{selectedErrorJob.ingestionJobId}
            </p>
            <Button variant="ghost" size="sm" onClick={() => setSelectedErrorJob(null)}>
              Close
            </Button>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-destructive">{selectedErrorJob.errorSummary}</p>
        </div>
      )}
    </div>
  );
}
