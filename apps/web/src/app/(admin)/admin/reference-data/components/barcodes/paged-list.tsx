"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { BrandSpinner } from "@/components/brand-spinner";
import { Button } from "@/components/ui/button";
import { loadErrorMessage } from "@/lib/offline";

export const PAGE_SIZE = 25;

const pageCount = (total: number, pageSize: number) => Math.max(1, Math.ceil(total / pageSize));

interface Page {
  page: number;
  pageSize: number;
}

/**
 * One page of an admin list. Changing `version` loads it again; what was shown stays until the answer
 * is there, so a decision does not empty the list. When the page is gone (its last row was decided),
 * the last page there is opens instead. `load` and `total` must keep their identity.
 */
export function usePagedList<T extends Page>(
  load: (page: number, pageSize: number) => Promise<T>,
  total: (data: T) => number,
  version: number
) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<T | null>(null);
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const key = `${page}-${version}-${attempt}`;

  useEffect(() => {
    let cancelled = false;
    load(page, PAGE_SIZE).then(
      (answer) => {
        if (cancelled) return;
        const last = pageCount(total(answer), answer.pageSize);
        if (page > last) {
          setPage(last);
          return;
        }
        setData(answer);
        setSettled({ key, error: null });
      },
      (error: unknown) => {
        if (!cancelled) setSettled({ key, error: loadErrorMessage(error, "The list could not be loaded. Try again.") });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [load, total, page, key]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const answered = settled?.key === key ? settled : null;
  const pages = data ? pageCount(total(data), data.pageSize) : 1;
  return { data, page, pages, setPage, retry, loading: !answered, error: answered?.error ?? null };
}

export type PagedList<T extends Page> = ReturnType<typeof usePagedList<T>>;

/** Loading, error, the rows and the page buttons of one list. */
export function PagedSection<T extends Page>({
  list,
  label,
  children,
}: {
  list: PagedList<T>;
  /** What the list holds, for the page buttons: "brands". */
  label: string;
  children: (data: T) => ReactNode;
}) {
  const { data, page, pages, setPage, loading, error, retry } = list;
  return (
    <div className="space-y-3" aria-busy={loading}>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <span className="min-w-0">{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            <RefreshCw className="size-3.5" aria-hidden />
            Try again
          </Button>
        </div>
      )}
      {!data && loading && <BrandSpinner label={`Loading ${label}…`} />}
      {data && children(data)}
      {data && (pages > 1 || page > 1) && (
        <nav aria-label={`Pages of ${label}`} className="flex items-center justify-between gap-3">
          <Button type="button" variant="outline" disabled={loading || page <= 1} onClick={() => setPage(Math.min(page - 1, pages))}>
            Previous
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {loading ? "Loading…" : `Page ${page} of ${pages}`}
          </p>
          <Button type="button" variant="outline" disabled={loading || page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
