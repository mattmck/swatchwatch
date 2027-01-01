"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarHeart, Droplets, Pencil, Trash2, X } from "lucide-react";
import type { Manicure, ManicureCreateRequest, ManicureMutationResponse, ManicureWearStat, Polish } from "swatchwatch-shared";
import { isEstimatedDisplayHex } from "swatchwatch-shared";
import { toast } from "sonner";
import { ApiError, createManicure, getPolish, listAllPolishes, listManicures } from "@/lib/api";
import { backSteps } from "@/lib/back-step";
import {
  ManiChangedError,
  ManiUnreadError,
  deleteShownMani,
  findNotLoggable,
  notLoggableText,
  restoreRequest,
  whatIsLostForGood,
} from "@/lib/fresh-mani";
import { notifyManisChanged, onManisChanged } from "@/lib/mani-changes";
import {
  MANICURE_ROLE_LABELS,
  addDays,
  allPages,
  applyWearStats,
  buildCalendarMonth,
  byMonth,
  calendarMonthRange,
  canLogPolish,
  formatDateInWords,
  formatMonth,
  formatWornOn,
  maniErrorMessage,
  maniOf,
  manicurePolishHex,
  monthOf,
  newClientRequestId,
  pickablePolishes,
  withSavedManicure,
  type CalendarDay,
} from "@/lib/mani-log";
import { BrandSpinner } from "@/components/brand-spinner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { detailHref } from "@/lib/detail-href";
import { manisHref, parseManisView } from "@/lib/manis-url";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { CATALOG_SEARCH_HREF } from "@/lib/onboarding";
import { quickLogAttempts } from "@/lib/quick-log-attempts";
import { ManiCalendar } from "@/components/mani-calendar";
import { ManiLogForm } from "@/components/mani-log-form";
import { ManiPhoto } from "@/components/mani-photo";
import { RetryNotice } from "@/components/retry-notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useRefreshable } from "@/hooks/use-refreshable";
import { useTodayIso } from "@/hooks/use-today-iso";

/** Long enough for Undo to be read and reached, as after a one-tap mani. */
const UNDO_TOAST = { duration: 8000 };

const HISTORY_PAGE_SIZE = 20;
/** The API's page limit; one page holds any ordinary month. */
const MAX_PAGE_SIZE = 200;

type FormState =
  | { mode: "closed" }
  | { mode: "create"; date?: string; shadeIds?: string[] }
  | { mode: "edit"; manicure: Manicure };

/** Change the query of this page's address, not its path: the export serves `/manis/`, with the slash. */
function replaceAddress(href: string) {
  const { search } = new URL(href, window.location.origin);
  window.history.replaceState(null, "", `${window.location.pathname}${search}`);
}

/** Put the deleted mani `deletedId` back. The request's own id makes a second try log nothing twice. */
async function restoreMani(deletedId: string, request: ManicureCreateRequest & { clientRequestId: string }): Promise<void> {
  try {
    const restored = await createManicure(request);
    // A "Log today's mani" button that logged it has to find it again, not log it twice.
    quickLogAttempts.replace(deletedId, request.clientRequestId, restored.id);
    notifyManisChanged(restored.wearStats);
    toast.success("The mani is back in your log");
  } catch (err: unknown) {
    const refused = err instanceof ApiError && err.status < 500;
    // Without an answer it may be back all the same.
    if (!refused) notifyManisChanged();
    const polish = refused ? await findNotLoggable(request.polishes.map((entry) => String(entry.shadeId)), getPolish).catch(() => null) : null;
    toast.error("The mani wasn't put back", {
      ...UNDO_TOAST,
      description: polish ? notLoggableText(polish) : maniErrorMessage(err, "Please try again."),
      action: polish ? undefined : { label: "Try again", onClick: () => void restoreMani(deletedId, request) },
    });
  }
}

interface History {
  manicures: Manicure[];
  total: number;
  /** Pages of `HISTORY_PAGE_SIZE` on screen. */
  pages: number;
}

function loadOwnedPolishes(): Promise<Polish[]> {
  return listAllPolishes({ status: ["owned"] });
}

export default function ManisPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading your mani log…" />}>
      <ManisPageContent />
    </Suspense>
  );
}

/**
 * Mani log (issue #269): a month calendar, the full history (newest first, paged) and the "Log a
 * mani" dialog. `?log=<shadeId>` opens the dialog with that polish picked once the collection has
 * loaded; `?shade=<shadeId>` (from the polish detail "Worn N times" card) limits the log to manis
 * with that polish; `?month=` and `?day=` keep the calendar's place, for a reload and for Back. What is on
 * screen stays there while it refreshes and when a refresh fails.
 */
function ManisPageContent() {
  const searchParams = useSearchParams();
  const logShadeId = searchParams.get("log");
  const todayIso = useTodayIso();
  const address = parseManisView(searchParams, todayIso);
  const shadeFilter = address.shade;

  const [place, setPlace] = useState({ month: address.month, day: address.day });
  // The hooks see the new address a moment after a tap, so the place is state of its own. It follows
  // the address again once that has caught up, for a link to another place of this page.
  const addressKey = `${address.month} ${address.day}`;
  const [seenKey, setSeenKey] = useState(addressKey);
  const [awaitedKey, setAwaitedKey] = useState<string | null>(null);
  if (addressKey !== seenKey) {
    setSeenKey(addressKey);
    if (awaitedKey === null) setPlace({ month: address.month, day: address.day });
    else if (awaitedKey === addressKey) setAwaitedKey(null);
  }
  const { month, day: selectedDate } = place;
  /** The address of what is on screen, for links back to it. */
  const here = manisHref({ shade: shadeFilter, month, day: selectedDate }, todayIso);

  function goTo(next: { month?: string; day: string | null }) {
    const target = { month: next.month ?? month, day: next.day };
    const key = `${target.month} ${target.day}`;
    setPlace(target);
    setAwaitedKey(key === addressKey ? null : key);
    // Not the router, which changes the address only later: by then the form may have added its Back step.
    replaceAddress(manisHref({ shade: shadeFilter, ...target }, todayIso));
  }

  const [form, setForm] = useState<FormState>({ mode: "closed" });
  /** The `?log=` whose form was closed; it stays in the address until the router has caught up. */
  const [closedLogId, setClosedLogId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** The mani a question is asked about, because deleting it could not be undone. */
  /** `isUnsure`: whether it could be put back is not known. */
  const [askDelete, setAskDelete] = useState<{ manicure: Manicure; isUnsure: boolean } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);

  const collection = useRefreshable(loadOwnedPolishes, "Please try again.");
  const owned = collection.data;

  const loadCalendar = useCallback(async () => {
    const { from, to } = calendarMonthRange(month);
    return allPages(async (page) => {
      const { manicures, total } = await listManicures({
        from,
        to,
        page,
        pageSize: MAX_PAGE_SIZE,
        shadeId: shadeFilter ?? undefined,
      });
      return { rows: manicures, total };
    });
  }, [month, shadeFilter]);
  const calendar = useRefreshable(loadCalendar, "Please try again.");

  /** How far "Show more" went, and for which filter, so a refresh brings back the same rows. */
  const shown = useRef<{ shade: string | null; pages: number }>({ shade: null, pages: 1 });
  const loadHistory = useCallback(async (): Promise<History> => {
    const pagesShown = () => (shown.current.shade === shadeFilter ? shown.current.pages : 1);
    for (;;) {
      const pages = pagesShown();
      const rowsShown = HISTORY_PAGE_SIZE * pages;
      let total = 0;
      const manicures = await allPages(async (page) => {
        const answer = await listManicures({
          page,
          pageSize: Math.min(rowsShown, MAX_PAGE_SIZE),
          shadeId: shadeFilter ?? undefined,
        });
        total = answer.total;
        return { rows: answer.manicures, total };
      }, rowsShown);
      // "Show more" may have brought another page while this was on its way: ask for that one too.
      if (pagesShown() > pages) continue;
      shown.current = { shade: shadeFilter, pages };
      return { manicures, total, pages };
    }
  }, [shadeFilter]);
  const history = useRefreshable(loadHistory, "Please try again.");

  const { refresh: refreshCalendar } = calendar;
  const { refresh: refreshHistory } = history;
  const refreshLog = useCallback(() => {
    refreshCalendar();
    refreshHistory();
  }, [refreshCalendar, refreshHistory]);
  const { refresh: refreshCollection, update: updateCollection } = collection;
  /** The form's "Worn last" reads the collection, so it follows every write too. */
  const wearChanged = useCallback(
    (stats: readonly ManicureWearStat[] | null) =>
      stats ? updateCollection((polishes) => applyWearStats(polishes, stats)) : refreshCollection(),
    [updateCollection, refreshCollection]
  );
  // A mani deleted or put back here, or undone from the toast of another page.
  useEffect(
    () =>
      onManisChanged((stats) => {
        refreshLog();
        wearChanged(stats);
      }),
    [refreshLog, wearChanged]
  );

  async function loadMore(current: History) {
    setLoadingMore(true);
    try {
      const next = await listManicures({
        page: current.pages + 1,
        pageSize: HISTORY_PAGE_SIZE,
        shadeId: shadeFilter ?? undefined,
      });
      history.update((rows) =>
        // A refresh may have come in between with fewer pages; this one would leave a gap after them.
        rows.pages !== current.pages
          ? rows
          : {
              manicures: [...rows.manicures, ...next.manicures.filter((m) => !rows.manicures.some((c) => c.id === m.id))],
              total: next.total,
              pages: current.pages + 1,
            }
      );
      shown.current = { shade: shadeFilter, pages: current.pages + 1 };
    } catch (err: unknown) {
      toast.error("Couldn't load more manis", { description: maniErrorMessage(err, "Please try again.") });
    } finally {
      setLoadingMore(false);
    }
  }

  const matchesFilter = (manicure: Manicure) =>
    !shadeFilter || manicure.polishes.some((polish) => polish.shadeId === shadeFilter);

  /** Show a saved mani at once; the refresh after it brings the server's view, and may fail. */
  function handleSaved(saved: ManicureMutationResponse) {
    wearChanged(saved.wearStats);
    const { from, to } = calendarMonthRange(month);
    calendar.update((rows) => withSavedManicure(rows, saved, (m) => matchesFilter(m) && m.wornOn >= from && m.wornOn <= to));
    // An edited mani was counted already; it can only have left the filter.
    const added = Number(matchesFilter(saved)) - (form.mode === "edit" ? 1 : 0);
    history.update((rows) => {
      const oldest = rows.manicures.at(-1);
      // Older than everything on screen while there are more pages: it belongs on one of those.
      const beyond = rows.manicures.length < rows.total && oldest !== undefined && saved.wornOn < oldest.wornOn;
      const manicures = withSavedManicure(rows.manicures, saved, (m) => matchesFilter(m) && !beyond);
      return { ...rows, manicures, total: rows.total + added };
    });
    refreshLog();
  }

  /** Delete at once when it can be put back; else ask, also when that could not be checked. */
  async function requestDelete(manicure: Manicure) {
    setDeletingId(manicure.id);
    const lost = await whatIsLostForGood(manicure, getPolish);
    if (!lost) return handleDelete(manicure, restoreRequest(manicure));
    setDeletingId(null);
    // The collection here can be old: it did not know of the polish.
    if (lost.kind === "polish") refreshCollection();
    setAskDelete({ manicure, isUnsure: lost.kind === "unknown" });
  }

  /** `undo`: what puts it back; null when the user was told that nothing does. */
  async function handleDelete(manicure: Manicure, undo: ManicureCreateRequest | null) {
    setAskDelete(null);
    setDeletingId(manicure.id);
    let wearStats: ManicureWearStat[] | null = null;
    try {
      const deleted = await deleteShownMani(manicure);
      wearStats = deleted.wearStats;
      calendar.update((rows) => rows.filter((m) => m.id !== manicure.id));
      history.update((rows) => ({
        ...rows,
        manicures: rows.manicures.filter((m) => m.id !== manicure.id),
        total: Math.max(0, rows.total - 1),
      }));
      if (deleted.byUs && undo) {
        const request = { ...undo, clientRequestId: newClientRequestId() };
        toast.success("Mani deleted", { ...UNDO_TOAST, action: { label: "Undo", onClick: () => void restoreMani(manicure.id, request) } });
      } else {
        toast.success(deleted.byUs ? "Mani deleted" : "That mani was already deleted");
      }
      // The button that had the focus is gone.
      historyHeading.current?.focus({ preventScroll: true });
    } catch (err: unknown) {
      if (err instanceof ManiChangedError) {
        toast.error("The mani wasn't deleted", {
          description: "It was changed somewhere else. Look at how it is now, then delete it if you still want to.",
        });
      } else if (err instanceof ManiUnreadError || (err instanceof ApiError && err.status < 500)) {
        toast.error("The mani wasn't deleted", {
          description: maniErrorMessage(err instanceof ManiUnreadError ? err.cause : err, "Please try again."),
        });
      } else {
        // Trying again finds out, and has the Undo when this one did delete it.
        toast.error("The delete may not have worked", {
          ...UNDO_TOAST,
          description: maniErrorMessage(err, "Please try again."),
          action: { label: "Try again", onClick: () => void handleDelete(manicure, undo) },
        });
      }
    } finally {
      setDeletingId(null);
      // Also after a failure: it may have gone through all the same.
      notifyManisChanged(wearStats);
    }
  }

  function showMonth(next: string) {
    goTo({ month: next, day: null });
  }

  /** A new mani on `date`, with the polish the log is limited to already picked. */
  function logOn(date?: string) {
    setForm({ mode: "create", date, shadeIds: shadeFilter ? [shadeFilter] : undefined });
  }

  function handleSelectDay(day: CalendarDay) {
    if (selectedDate === day.date) {
      goTo({ day: null });
      return;
    }
    // An empty day has nothing to show, so it goes straight to the form; not while its manis are unknown.
    if (calendar.data && day.manicures.length === 0) {
      if (selectedDate) goTo({ day: null });
      logOn(day.date);
      return;
    }
    goTo({ day: day.date });
    // On a phone the day's manis are below the screen; from `lg` they are beside the calendar.
    if (!window.matchMedia("(min-width: 64rem)").matches) {
      historyHeading.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }

  const linkedPolish = logShadeId && owned ? owned.find((polish) => polish.id === logShadeId) : undefined;
  const linkOpen = logShadeId !== null && logShadeId !== closedLogId;
  const linkBlocked =
    form.mode === "closed" && linkOpen && owned !== null && !(linkedPolish && canLogPolish(linkedPolish));
  // Opened once and then a form like any other: it must not close when the polish leaves the collection.
  if (form.mode === "closed" && linkOpen && linkedPolish && !linkBlocked) {
    setForm({ mode: "create", shadeIds: [linkedPolish.id] });
  }

  function closeForm() {
    setForm({ mode: "closed" });
    if (logShadeId) dropLink();
  }

  function dropLink() {
    setClosedLogId(logShadeId);
    backSteps.whenClosed(() => replaceAddress(here));
  }

  const weeks = useMemo(() => buildCalendarMonth(calendar.data ?? [], month, todayIso), [calendar.data, month, todayIso]);
  const monthCount = (calendar.data ?? []).filter((manicure) => monthOf(manicure.wornOn) === month).length;

  const filterPolish = shadeFilter
    ? (owned?.find((polish) => polish.id === shadeFilter) ??
      [...(history.data?.manicures ?? []), ...(calendar.data ?? [])]
        .flatMap((manicure) => manicure.polishes)
        .find((polish) => polish.shadeId === shadeFilter))
    : undefined;
  const filterName = filterPolish ? `${filterPolish.brand} ${filterPolish.name}` : "this polish";

  const logFailed = !calendar.data && !history.data && calendar.error && history.error;
  const refreshError = (calendar.data && calendar.error) || (history.data && history.error) || null;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className="heading-page">Mani Log</h1>
          <Button onClick={() => logOn()}>
            <CalendarHeart aria-hidden="true" />
            Log a mani
          </Button>
        </div>
        <p className="mt-1 text-muted-foreground">What you wore, and when.</p>
      </div>

      {linkBlocked && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <p className="min-w-40 flex-1">
            Only polishes you own can be logged as worn, and that one isn&apos;t in your collection.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href={detailHref(logShadeId!, here)}>See the polish</Link>
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={dropLink} aria-label="Dismiss">
            <X />
          </Button>
        </div>
      )}
      {linkOpen && !owned && collection.error && (
        <RetryNotice
          message={`Your collection didn't load, so the polish can't be picked yet. ${collection.error}`}
          onRetry={collection.refresh}
          busy={collection.busy}
        />
      )}

      {shadeFilter && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <p>
            Only manis with <span className="font-medium">{filterName}</span>
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href={manisHref({ shade: null, month, day: selectedDate }, todayIso)}>
              <X aria-hidden="true" />
              Show all manis
            </Link>
          </Button>
        </div>
      )}

      {refreshError && (
        <RetryNotice
          message={`This may be out of date: it couldn't be refreshed. ${refreshError}`}
          onRetry={refreshLog}
          busy={calendar.busy || history.busy}
        />
      )}

      {logFailed && (calendar.busy || history.busy) ? (
        <BrandSpinner label="Loading your mani log…" />
      ) : logFailed ? (
        <ErrorState title="Your mani log didn't load" message={logFailed} onRetry={refreshLog} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start xl:grid-cols-[26rem_minmax(0,1fr)]">
          {/* Below 360 px it takes the whole width of the screen: seven days of 44 px need 314. */}
          <Card className="py-4 max-[359px]:-mx-4 max-[359px]:rounded-none max-[359px]:border-x-0 lg:sticky lg:top-6">
            <CardContent className="space-y-3 px-1 max-[359px]:px-0.5 sm:px-4">
              <ManiCalendar
                month={month}
                currentMonth={monthOf(todayIso)}
                onMonthChange={showMonth}
                weeks={weeks}
                loaded={calendar.data !== null}
                selectedDate={selectedDate}
                onSelectDay={handleSelectDay}
              />
              {calendar.error && !calendar.data ? (
                <RetryNotice
                  className="mx-2 sm:mx-0"
                  message={`${formatMonth(month)} didn't load. ${calendar.error}`}
                  onRetry={calendar.refresh}
                  busy={calendar.busy}
                />
              ) : (
                <div className="flex flex-wrap items-center gap-2 px-2 text-sm text-muted-foreground sm:px-0">
                  <p className="min-w-40 flex-1" role="status">
                    {!calendar.data
                      ? `Loading ${formatMonth(month)}…`
                      : `${monthCount === 0 ? "No manis" : `${monthCount} ${monthCount === 1 ? "mani" : "manis"}`}${
                          shadeFilter ? ` with ${filterName}` : ""
                        } in ${formatMonth(month)}. Tap a day to see its mani, or to log one.`}
                  </p>
                  {month !== monthOf(todayIso) && (
                    <Button variant="outline" size="sm" onClick={() => showMonth(monthOf(todayIso))}>
                      Back to this month
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <section className="min-w-0 space-y-3" aria-labelledby="mani-history-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="mani-history-heading"
                ref={historyHeading}
                tabIndex={-1}
                className="heading-section outline-none"
              >
                {selectedDate ? formatDateInWords(selectedDate) : "History"}
              </h2>
              {selectedDate && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => logOn(selectedDate)}>
                    <CalendarHeart aria-hidden="true" />
                    Log another
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => goTo({ day: null })}>
                    Show all
                  </Button>
                </div>
              )}
            </div>
            {selectedDate ? renderDay(selectedDate) : renderHistory()}
          </section>
        </div>
      )}

      <ManiLogForm
        open={form.mode !== "closed"}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
        todayIso={todayIso}
        collection={owned ?? []}
        collectionLoading={collection.busy && !owned}
        collectionError={collection.error}
        onRetryCollection={collection.refresh}
        manicure={form.mode === "edit" ? form.manicure : null}
        initialDate={form.mode === "create" ? form.date : undefined}
        initialShadeIds={form.mode === "create" ? form.shadeIds : undefined}
        onSaved={handleSaved}
        onUnconfirmed={() => {
          refreshLog();
          refreshCollection();
        }}
      />
      <ConfirmDialog
        question={
          askDelete && {
            title: `Delete ${maniOf(askDelete.manicure.wornOn, todayIso)}?`,
            text: `${
              askDelete.manicure.photoImageId
                ? "Its photo is deleted too, and neither can be brought back."
                : askDelete.isUnsure
                  ? "We couldn't check whether it can be brought back, so you won't be able to undo this."
                  : "It can't be brought back as it was."
            } Its polishes will count one wear less.`,
            confirm: "Delete",
            cancel: "Keep it",
          }
        }
        onConfirm={() => askDelete && void handleDelete(askDelete.manicure, null)}
        onCancel={() => setAskDelete(null)}
      />
    </div>
  );

  function renderManicures(manicures: Manicure[]) {
    return (
      <ul role="list" className="divide-y divide-border/60 rounded-2xl border bg-card">
        {manicures.map((manicure) => (
          <ManicureRow
            key={manicure.id}
            manicure={manicure}
            todayIso={todayIso}
            returnTo={here}
            deleting={deletingId === manicure.id}
            onEdit={() => setForm({ mode: "edit", manicure })}
            onDelete={() => void requestDelete(manicure)}
            onPhotoExpired={refreshLog}
          />
        ))}
      </ul>
    );
  }

  function renderDay(date: string) {
    if (!calendar.data) {
      // The calendar above says why, and has the retry.
      return calendar.error ? null : <BrandSpinner label="Loading this day…" />;
    }
    const manicures = calendar.data.filter((manicure) => manicure.wornOn === date);
    if (manicures.length > 0) return renderManicures(manicures);
    return (
      <EmptyState
        icon={CalendarHeart}
        title={shadeFilter ? `No mani with ${filterName} on this day` : "No mani on this day"}
        description="Log what you wore, or go back to the full log."
        actionLabel="Log a mani on this day"
        onAction={() => logOn(date)}
        secondaryAction={{ label: "Show all", onClick: () => goTo({ day: null }) }}
      />
    );
  }

  function renderHistory() {
    const { data, error, busy, refresh } = history;
    if (!data) {
      return error ? (
        <RetryNotice message={`Your history didn't load. ${error}`} onRetry={refresh} busy={busy} />
      ) : (
        <BrandSpinner label="Loading your mani log…" />
      );
    }
    if (data.manicures.length === 0) return renderEmptyHistory();
    const older = data.total - data.manicures.length;
    return (
      <>
        {byMonth(data.manicures).map(({ month: shownMonth, manicures }) => (
          <div key={shownMonth} className="space-y-2">
            <h3 className="text-sm font-semibold text-muted-foreground">{formatMonth(shownMonth)}</h3>
            {renderManicures(manicures)}
          </div>
        ))}
        {older > 0 && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={() => void loadMore(data)} disabled={loadingMore || busy}>
              {loadingMore ? "Loading…" : `Show more (${older} older)`}
            </Button>
          </div>
        )}
      </>
    );
  }

  function renderEmptyHistory() {
    if (shadeFilter) {
      const canLog = owned?.some((polish) => polish.id === shadeFilter && canLogPolish(polish)) ?? false;
      return (
        <EmptyState
          icon={CalendarHeart}
          title={`No manis with ${filterName} yet`}
          description={
            canLog
              ? "Log one with it, or go back to the full log."
              : "Your other manis are in the full log."
          }
          actionLabel={canLog ? "Log a mani with it" : undefined}
          onAction={canLog ? () => logOn() : undefined}
          secondaryAction={{ label: "Show all manis", href: manisHref({ shade: null, month, day: null }, todayIso) }}
        />
      );
    }
    if (owned && pickablePolishes(owned).length === 0) {
      return (
        <EmptyState
          icon={Droplets}
          title="Your log starts with polishes you own"
          description="Add a few to your collection, then log what you wear to see wear counts and what's still untried."
          actionLabel="Find your polishes"
          actionHref={CATALOG_SEARCH_HREF}
          onAction={() => trackOnboardingStepClicked({ step: "search", surface: "manis_empty", ownedCount: 0 })}
        />
      );
    }
    return (
      <EmptyState
        icon={CalendarHeart}
        title="No manis yet"
        description="Logging a mani marks its polishes as tried and keeps count of how often and when you wore them."
        actionLabel="Log a mani"
        onAction={() => logOn()}
      />
    );
  }
}

/** One mani: its photo at the left, then each polish worn with its painted tip. */
function ManicureRow({
  manicure,
  todayIso,
  returnTo,
  deleting,
  onEdit,
  onDelete,
  onPhotoExpired,
}: {
  manicure: Manicure;
  todayIso: string;
  /** Where a polish's page leads back to. */
  returnTo: string;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onPhotoExpired: () => void;
}) {
  const colorsOf = useTwoColors();
  const date = formatDateInWords(manicure.wornOn);
  // "Today" and "Yesterday" do not say which day that is.
  const isRecent = manicure.wornOn >= addDays(todayIso, -1);
  return (
    <li className="flex gap-3 py-3 pl-4 pr-2 sm:gap-4 sm:pl-5 sm:pr-3">
      {manicure.photoUrl && <ManiPhoto src={manicure.photoUrl} wornOn={manicure.wornOn} onExpired={onPhotoExpired} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">{formatWornOn(manicure.wornOn, todayIso)}</p>
            {isRecent && <p className="text-sm text-muted-foreground">{date}</p>}
          </div>
          <div className="flex text-muted-foreground">
            <Button size="icon-sm" variant="ghost" onClick={onEdit} aria-label={`Edit the mani from ${date}`}>
              <Pencil />
            </Button>
            <Button size="icon-sm" variant="ghost" onClick={onDelete} disabled={deleting} aria-label={`Delete the mani from ${date}`}>
              <Trash2 />
            </Button>
          </div>
        </div>
        <ul role="list" className="flex flex-wrap gap-x-6 gap-y-1">
          {manicure.polishes.map((polish) => (
            <li key={`${polish.shadeId}-${polish.role}`} className="min-w-0 max-sm:w-full">
              <Link
                href={detailHref(polish.shadeId, returnTo)}
                className="group flex min-h-12 min-w-0 items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PolishTip hex={manicurePolishHex(polish)} estimated={isEstimatedDisplayHex(polish)} colors={colorsOf(polish)} />
                <span className="min-w-0 pr-2">
                  <span className="block break-words text-sm leading-tight text-muted-foreground">
                    {polish.brand}
                    {/* Said only where it tells something: most polishes are the color of the mani. */}
                    {polish.role !== "color" && ` · ${MANICURE_ROLE_LABELS[polish.role]}`}
                  </span>{" "}
                  <span className="block break-words font-semibold leading-snug underline decoration-foreground/30 underline-offset-4 group-hover:decoration-foreground">
                    {polish.name}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {manicure.look && (
          <p className="mt-1 text-sm">
            Look: <span className="font-medium">{manicure.look.name}</span>
          </p>
        )}
        {manicure.notes && <p className="mt-1 whitespace-pre-line pr-2 text-sm text-muted-foreground">{manicure.notes}</p>}
      </div>
    </li>
  );
}
