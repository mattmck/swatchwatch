"use client";

import { AlertTriangle, CheckCircle2, Clock, Loader2, Lock, XCircle } from "lucide-react";
import { isStoreClosedIngestionJob, type AdminSourceLastJob, type AdminSourceListItem, type SourcePermission } from "swatchwatch-shared";
import { STORE_CLOSED_LABEL, STORE_CLOSED_TITLE } from "@/lib/ingestion-job-status";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  BRAND_STORES_TITLE,
  OTHER_SOURCES_TITLE,
  SOURCE_GROUP_LABELS,
  groupByBrand,
  sourceGroup,
  sourceLabel,
  sourceTypeLabel,
} from "@/lib/source-groups";
import type { SiteSortKey } from "@/lib/sources-admin-url";
import { toggleSection } from "@/lib/sources-bulk";

/** `2026-11-08` -> `11-08`. */
export function shortDate(value: string | undefined): string {
  return value && value.length >= 10 ? value.slice(5, 10) : (value ?? "");
}

/** Local today as `YYYY-MM-DD`, the format permission dates use. */
export function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const CHIP_TONE = {
  neutral: "bg-muted text-muted-foreground",
  amber: "bg-amber-500/15 text-amber-800 dark:text-amber-400",
  green: "bg-green-600/15 text-green-800 dark:text-green-400",
  red: "bg-red-600/15 text-red-800 dark:text-red-400",
  blue: "bg-blue-600/15 text-blue-800 dark:text-blue-400",
} as const;

/**
 * The details beside the list. On a wide window they stay on screen while the list scrolls, and
 * scroll in themselves when taller than the window, so a click on a row far down never moves the
 * page. Below `lg` they sit under the list and `bringIntoView` scrolls to them.
 */
export const SOURCE_PANEL_CLASS =
  "w-full shrink-0 scroll-mt-4 space-y-4 rounded-lg border p-4 text-sm lg:sticky lg:top-4 lg:max-h-[calc(100svh-2rem)] lg:w-80 lg:overflow-y-auto";

export function Chip({ tone, children, className }: { tone: keyof typeof CHIP_TONE; children: React.ReactNode; className?: string }) {
  return <Badge variant="outline" className={cn("border-transparent", CHIP_TONE[tone], className)}>{children}</Badge>;
}

export function PermissionChip({ permission }: { permission: SourcePermission }) {
  switch (permission.status) {
    case "not_needed":
      return <Chip tone="neutral">Not needed</Chip>;
    case "not_asked":
      return <Chip tone="neutral">Not asked</Chip>;
    case "asked":
      return <Chip tone="amber">Asked {shortDate(permission.askedAt)}</Chip>;
    case "granted":
      return <Chip tone="green">Granted</Chip>;
    case "declined":
      return <Chip tone="red">Declined</Chip>;
  }
}

export function LastJob({ job }: { job: AdminSourceLastJob | null }) {
  if (!job) return <span className="text-muted-foreground">never</span>;
  const storeClosed = isStoreClosedIngestionJob(job);
  const icon =
    storeClosed ? <Lock className="size-3.5 text-violet-600" aria-label={STORE_CLOSED_LABEL} />
    : job.status === "succeeded" ? <CheckCircle2 className="size-3.5 text-green-600" aria-label="Succeeded" />
    : job.status === "failed" || job.status === "cancelled" ? <XCircle className="size-3.5 text-red-600" aria-label={job.status} />
    : job.status === "running" ? <Loader2 className="size-3.5 animate-spin text-blue-600" aria-label="Running" />
    : <Clock className="size-3.5 text-amber-600" aria-label="Queued" />;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={storeClosed ? STORE_CLOSED_TITLE : undefined}>
      {icon}
      {job.startedAt ? relativeTime(job.startedAt) : job.status}
      {storeClosed && <span className="text-violet-700">· {STORE_CLOSED_LABEL}</span>}
      {job.recordsProcessed !== null && <span className="text-muted-foreground">· {job.recordsProcessed.toLocaleString()}</span>}
    </span>
  );
}

function host(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type Column = { key: SiteSortKey; label: string; numeric?: boolean };

const SHARED_COLUMNS: Column[] = [
  { key: "connector", label: "Type" },
  { key: "enabled", label: "On" },
  { key: "permission", label: "Permission" },
  { key: "lastJob", label: "Last job" },
  { key: "listings", label: "Listings", numeric: true },
  { key: "shades", label: "Shades", numeric: true },
];
const BRAND_COLUMNS: Column[] = [{ key: "site", label: "Brand" }, ...SHARED_COLUMNS];
const OTHER_COLUMNS: Column[] = [{ key: "site", label: "Source" }, { key: "kind", label: "Kind" }, ...SHARED_COLUMNS];

export function SortableHead({
  label,
  active,
  dir,
  onClick,
  numeric,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
  numeric?: boolean;
}) {
  return (
    <TableHead aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"} className={numeric ? "text-right" : undefined}>
      <button type="button" onClick={onClick} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
        {label}
        <span aria-hidden className="text-xs">{active ? (dir === "asc" ? "▲" : "▼") : ""}</span>
      </button>
    </TableHead>
  );
}

interface SitesTableProps {
  sites: AdminSourceListItem[];
  sort: SiteSortKey;
  dir: "asc" | "desc";
  openId: number | null;
  onSort: (key: SiteSortKey) => void;
  onOpen: (id: number) => void;
  /** Ids of the ticked rows, for the bulk actions. */
  selected: ReadonlySet<number>;
  onSelect: (selected: Set<number>) => void;
}

/** The brands' own stores, one brand per name, then the sources that are no single brand's store. */
export function SitesTable({ sites, ...table }: SitesTableProps) {
  const { brandStores, others } = groupByBrand(sites);
  if (sites.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No sites match these filters.</p>;
  }
  return (
    <div className="space-y-6">
      {brandStores.length > 0 && (
        <SourceSection
          title={BRAND_STORES_TITLE}
          columns={BRAND_COLUMNS}
          rows={brandStores.flatMap(({ sources }) => sources.map((source, index) => ({ source, sameBrand: index > 0 })))}
          {...table}
        />
      )}
      {others.length > 0 && (
        <SourceSection
          title={OTHER_SOURCES_TITLE}
          columns={OTHER_COLUMNS}
          rows={others.map((source) => ({ source, sameBrand: false }))}
          {...table}
        />
      )}
    </div>
  );
}

function SourceSection({
  title,
  columns,
  rows,
  sort,
  dir,
  openId,
  onSort,
  onOpen,
  selected,
  onSelect,
}: Omit<SitesTableProps, "sites"> & {
  title: string;
  columns: Column[];
  /** `sameBrand`: another store of the brand named in the row above. */
  rows: Array<{ source: AdminSourceListItem; sameBrand: boolean }>;
}) {
  const ids = rows.map((r) => r.source.dataSourceId);
  const ticked = ids.filter((id) => selected.has(id)).length;
  return (
    <section className="space-y-1" aria-label={title}>
      <h3 className="text-sm font-semibold">
        {title} <span className="font-normal text-muted-foreground">({rows.length})</span>
      </h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">
              <input
                type="checkbox"
                className="size-4 cursor-pointer align-middle accent-primary"
                aria-label={`Select all of ${title}`}
                checked={ticked === ids.length}
                ref={(box) => {
                  if (box) box.indeterminate = ticked > 0 && ticked < ids.length;
                }}
                onChange={() => onSelect(toggleSection(selected, ids))}
              />
            </TableHead>
            {columns.map((c) => (
              <SortableHead key={c.key} label={c.label} numeric={c.numeric} active={sort === c.key} dir={dir} onClick={() => onSort(c.key)} />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ source: s, sameBrand }) => (
            <TableRow
              key={s.dataSourceId}
              data-state={openId === s.dataSourceId ? "selected" : undefined}
              className="cursor-pointer"
              tabIndex={0}
              onClick={() => onOpen(s.dataSourceId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpen(s.dataSourceId);
                }
              }}
            >
              {/* The cell takes the click, so a near miss of the box never opens the row. */}
              <TableCell className="w-8" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  className="size-4 cursor-pointer align-middle accent-primary"
                  aria-label={`Select ${sourceLabel(s)}`}
                  checked={selected.has(s.dataSourceId)}
                  onChange={() => onSelect(toggleSection(selected, [s.dataSourceId]))}
                />
              </TableCell>
              <TableCell>
                <div className={sameBrand ? "sr-only" : "font-medium"}>{sourceLabel(s)}</div>
                <div className={cn("text-xs text-muted-foreground", sameBrand && "pl-3")}>
                  {sameBrand && <span aria-hidden>↳ </span>}
                  {host(s.baseUrl)}
                </div>
              </TableCell>
              {columns === OTHER_COLUMNS && <TableCell><Chip tone="blue">{SOURCE_GROUP_LABELS[sourceGroup(s)]}</Chip></TableCell>}
              <TableCell>{sourceTypeLabel(s)}</TableCell>
              <TableCell>{s.fetchable ? (s.enabled ? "On" : <span className="text-muted-foreground">Off</span>) : <span className="text-muted-foreground">n/a</span>}</TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1">
                  <PermissionChip permission={s.permission} />
                  {s.permission.status === "granted" && !s.imagesPermitted && <span className="text-xs text-muted-foreground">no images</span>}
                  {s.onWithoutOk && (
                    <Chip tone="amber"><AlertTriangle aria-hidden />On, no OK recorded</Chip>
                  )}
                </div>
              </TableCell>
              <TableCell><LastJob job={s.lastJob} /></TableCell>
              <TableCell className="text-right tabular-nums">{s.liveListings.toLocaleString()}</TableCell>
              <TableCell className="text-right tabular-nums">{s.shades.toLocaleString()}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
