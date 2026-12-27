"use client";

import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarHeart, Droplets, Pencil, Trash2, X } from "lucide-react";
import type { Manicure, Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { ApiError, deleteManicure, listAllPolishes, listManicures } from "@/lib/api";
import {
  MANICURE_ROLE_LABELS,
  addDays,
  allPages,
  buildCalendarMonth,
  calendarMonthRange,
  canLogPolish,
  formatDateInWords,
  formatMonth,
  formatWornOn,
  maniErrorMessage,
  manicurePolishHex,
  monthOf,
  pickablePolishes,
  withSavedManicure,
  type CalendarDay,
} from "@/lib/mani-log";
import { BrandSpinner } from "@/components/brand-spinner";
import { ColorDot } from "@/components/color-dot";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { detailHref } from "@/lib/detail-href";
import { manisHref, parseManisView } from "@/lib/manis-url";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { CATALOG_SEARCH_HREF } from "@/lib/onboarding";
import { ManiCalendar } from "@/components/mani-calendar";
import { ManiLogForm } from "@/components/mani-log-form";
import { ManiPhoto } from "@/components/mani-photo";
import { RetryNotice } from "@/components/retry-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useRefreshable } from "@/hooks/use-refreshable";
import { useTodayIso } from "@/hooks/use-today-iso";

const HISTORY_PAGE_SIZE = 20;
/** The API's page limit; one page holds any ordinary month. */
const MAX_PAGE_SIZE = 200;

type FormState =
  | { mode: "closed" }
  | { mode: "create"; date?: string; shadeIds?: string[] }
  | { mode: "edit"; manicure: Manicure };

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
  const router = useRouter();
  const searchParams = useSearchParams();
  const logShadeId = searchParams.get("log");
  const todayIso = useTodayIso();
  const address = parseManisView(searchParams, todayIso);
  const shadeFilter = address.shade;

  const [place, setPlace] = useState({ month: address.month, day: address.day });
  // The router changes the address a moment after a tap, so the place is state of its own. It follows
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
    router.replace(manisHref({ shade: shadeFilter, ...target }, todayIso), { scroll: false });
  }

  const [form, setForm] = useState<FormState>({ mode: "closed" });
  /** The `?log=` whose form was closed; it stays in the address until the router has caught up. */
  const [closedLogId, setClosedLogId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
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

  function refreshLog() {
    calendar.refresh();
    history.refresh();
  }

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
  function handleSaved(saved: Manicure) {
    const { from, to } = calendarMonthRange(month);
    calendar.update((rows) => withSavedManicure(rows, saved, (m) => matchesFilter(m) && m.wornOn >= from && m.wornOn <= to));
    // An edited mani was counted already; it can only have left the filter.
    const added = Number(matchesFilter(saved)) - (activeForm.mode === "edit" ? 1 : 0);
    history.update((rows) => {
      const oldest = rows.manicures.at(-1);
      // Older than everything on screen while there are more pages: it belongs on one of those.
      const beyond = rows.manicures.length < rows.total && oldest !== undefined && saved.wornOn < oldest.wornOn;
      const manicures = withSavedManicure(rows.manicures, saved, (m) => matchesFilter(m) && !beyond);
      return { ...rows, manicures, total: rows.total + added };
    });
    refreshLog();
  }

  async function handleDelete(manicure: Manicure) {
    if (!confirm(`Delete the mani from ${formatWornOn(manicure.wornOn, todayIso)}? Wear counts will be updated.`)) {
      return;
    }
    setDeletingId(manicure.id);
    try {
      await deleteManicure(manicure.id).catch((err: unknown) => {
        // Already gone, e.g. by an earlier try whose answer was lost.
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      });
      calendar.update((rows) => rows.filter((m) => m.id !== manicure.id));
      history.update((rows) => ({
        ...rows,
        manicures: rows.manicures.filter((m) => m.id !== manicure.id),
        total: Math.max(0, rows.total - 1),
      }));
      toast.success("Mani deleted");
      // The button that had the focus is gone.
      historyHeading.current?.focus({ preventScroll: true });
      refreshLog();
    } catch (err: unknown) {
      const refused = err instanceof ApiError && err.status < 500;
      toast.error(refused ? "The mani wasn't deleted" : "The delete may not have worked", {
        description: maniErrorMessage(err, "Please try again."),
      });
      // It may have gone through all the same.
      refreshLog();
    } finally {
      setDeletingId(null);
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
    // On a phone the day's manis are below the screen.
    historyHeading.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  const linkedPolish = logShadeId && owned ? owned.find((polish) => polish.id === logShadeId) : undefined;
  const linkOpen = logShadeId !== null && logShadeId !== closedLogId;
  const linkBlocked = linkOpen && owned !== null && !(linkedPolish && canLogPolish(linkedPolish));
  const activeForm: FormState =
    form.mode === "closed" && linkOpen && linkedPolish && !linkBlocked
      ? { mode: "create", shadeIds: [linkedPolish.id] }
      : form;

  function closeForm() {
    setForm({ mode: "closed" });
    if (logShadeId) dropLink();
  }

  function dropLink() {
    setClosedLogId(logShadeId);
    router.replace(here, { scroll: false });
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-page">Mani Log</h1>
          <p className="text-muted-foreground">
            What you wore and when. Logging a mani marks its polishes as tried and updates how often and how
            recently you wore them.
          </p>
        </div>
        <Button onClick={() => logOn()} className="bg-gradient-brand text-white">
          <CalendarHeart className="size-4" />
          Log a mani
        </Button>
      </div>

      {linkBlocked && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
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
        <>
          <Card>
            <CardContent className="space-y-3 px-1 sm:px-6">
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

          <section className="space-y-3" aria-labelledby="mani-history-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="mani-history-heading"
                ref={historyHeading}
                tabIndex={-1}
                className="text-lg font-semibold outline-none"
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
        </>
      )}

      <ManiLogForm
        open={activeForm.mode !== "closed"}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
        todayIso={todayIso}
        collection={owned ?? []}
        collectionLoading={collection.busy && !owned}
        collectionError={collection.error}
        onRetryCollection={collection.refresh}
        manicure={activeForm.mode === "edit" ? activeForm.manicure : null}
        initialDate={activeForm.mode === "create" ? activeForm.date : undefined}
        initialShadeIds={activeForm.mode === "create" ? activeForm.shadeIds : undefined}
        onSaved={handleSaved}
        onUnconfirmed={refreshLog}
      />
    </div>
  );

  function renderManicures(manicures: Manicure[]) {
    return (
      <ul className="space-y-3">
        {manicures.map((manicure) => (
          <li key={manicure.id}>
            <ManicureCard
              manicure={manicure}
              todayIso={todayIso}
              returnTo={here}
              deleting={deletingId === manicure.id}
              onEdit={() => setForm({ mode: "edit", manicure })}
              onDelete={() => void handleDelete(manicure)}
              onPhotoExpired={refreshLog}
            />
          </li>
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
        {renderManicures(data.manicures)}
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
        description="Log what you're wearing to start tracking wear counts and untried polishes."
        actionLabel="Log a mani"
        onAction={() => logOn()}
      />
    );
  }
}

function ManicureCard({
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
  const date = formatDateInWords(manicure.wornOn);
  const isRecent = manicure.wornOn >= addDays(todayIso, -1);
  return (
    <Card className="relative overflow-hidden">
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-pink-soft via-brand-lilac to-brand-purple"
      />
      <CardContent className="flex gap-3 px-4 sm:gap-4 sm:px-6">
        {manicure.photoUrl && (
          <ManiPhoto src={manicure.photoUrl} wornOn={manicure.wornOn} onExpired={onPhotoExpired} />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{isRecent ? formatWornOn(manicure.wornOn, todayIso) : date}</p>
              {isRecent && <p className="text-xs text-muted-foreground">{date}</p>}
            </div>
            <div className="flex gap-1">
              <Button size="icon-sm" variant="ghost" onClick={onEdit} aria-label={`Edit the mani from ${date}`}>
                <Pencil className="size-4" />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={onDelete}
                disabled={deleting}
                aria-label={`Delete the mani from ${date}`}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {manicure.polishes.map((polish) => (
              <li key={`${polish.shadeId}-${polish.role}`} className="min-w-0">
                <Badge
                  asChild
                  variant="outline"
                  className="max-w-full gap-1.5 whitespace-normal py-1 text-left hover:underline pointer-coarse:min-h-11"
                >
                  <Link href={detailHref(polish.shadeId, returnTo)}>
                    <ColorDot hex={manicurePolishHex(polish)} size="sm" className="shrink-0" />
                    <span className="min-w-0 break-words">
                      {polish.brand} {polish.name}
                      <span className="text-muted-foreground"> · {MANICURE_ROLE_LABELS[polish.role]}</span>
                    </span>
                  </Link>
                </Badge>
              </li>
            ))}
          </ul>
          {manicure.look && (
            <p className="text-sm">
              Look: <span className="font-medium">{manicure.look.name}</span>
            </p>
          )}
          {manicure.notes && <p className="whitespace-pre-line text-sm text-muted-foreground">{manicure.notes}</p>}
        </div>
      </CardContent>
    </Card>
  );
}
