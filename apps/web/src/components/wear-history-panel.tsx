"use client";

import { useCallback } from "react";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import Link from "next/link";
import { CalendarHeart } from "lucide-react";
import { WEAR_HISTORY_PREVIEW_COUNT, buildWearHistory, isEstimatedDisplayHex, wearHistoryTitle } from "swatchwatch-shared";
import { listManicures } from "@/lib/api";
import { MANICURE_ROLE_LABELS, formatWornOn, manicurePolishHex, toLocalIsoDate } from "@/lib/mani-log";
import { ManiPhoto } from "@/components/mani-photo";
import { RetryNotice } from "@/components/retry-notice";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useRefreshable } from "@/hooks/use-refreshable";

interface WearHistoryPanelProps {
  shadeId: string;
  /** Changes whenever the wear stats do, so a one-tap log or undo refreshes the list. */
  wearCount: number;
  /** The polish can be worn: offer the mani form with it. "Log today's mani" is at the top of the page. */
  canLog?: boolean;
}

const LINK_CLASS =
  "inline-flex items-center gap-1 rounded-md text-sm text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

/** "Worn N times" on the polish detail page: the newest manis this shade appears in (read only). */
export function WearHistoryPanel({ shadeId, wearCount, canLog = false }: WearHistoryPanelProps) {
  const colorsOf = useTwoColors();
  const load = useCallback(() => listManicures({ shadeId, pageSize: WEAR_HISTORY_PREVIEW_COUNT }), [shadeId]);
  const { data, error, busy, refresh } = useRefreshable(load, "Please try again.", wearCount);

  const todayIso = toLocalIsoDate(new Date());
  const entries = data ? buildWearHistory(data.manicures, shadeId) : [];

  return (
    <Card data-testid="wear-history">
      <CardHeader>
        <CardTitle>{data ? wearHistoryTitle(data.total) : "Wear history"}</CardTitle>
        {data && (
          <CardDescription>
            {data.total === 0
              ? "No mani in your log has this polish yet."
              : "The manis this polish was part of, newest first."}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {!data && !error && (
          <div role="status" className="space-y-2">
            <span className="sr-only">Loading the wear history…</span>
            <div className="h-14 animate-pulse rounded-lg bg-muted" />
            <div className="h-14 animate-pulse rounded-lg bg-muted" />
          </div>
        )}
        {error && (
          <RetryNotice
            message={
              data ? `This may be out of date: it couldn't be refreshed. ${error}` : `The wear history didn't load. ${error}`
            }
            onRetry={refresh}
            busy={busy}
          />
        )}
        {entries.length > 0 && (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <li key={entry.manicureId} className="flex items-start gap-3 rounded-lg border p-2">
                {entry.photoUrl && <ManiPhoto src={entry.photoUrl} wornOn={entry.wornOn} onExpired={refresh} />}
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="font-medium">
                    {formatWornOn(entry.wornOn, todayIso)}
                    {entry.role && (
                      <span className="font-normal text-muted-foreground"> · {MANICURE_ROLE_LABELS[entry.role]}</span>
                    )}
                  </p>
                  {entry.others.length > 0 && (
                    <ul className="space-y-1" aria-label="Other polishes in this mani">
                      {entry.others.map((other) => (
                        <li key={`${other.shadeId}-${other.role}`} className="flex items-start gap-1.5">
                          <PolishTip hex={manicurePolishHex(other)} estimated={isEstimatedDisplayHex(other)} size="xs" className="mt-0.5" colors={colorsOf(other)} />
                          <span className="min-w-0 break-words">
                            {other.brand} {other.name}
                            <span className="text-muted-foreground"> · {MANICURE_ROLE_LABELS[other.role]}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(canLog || (data && data.total > 0)) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {data && data.total > 0 && (
              <Link href={`/manis?shade=${shadeId}`} className={LINK_CLASS}>
                <CalendarHeart className="size-4" aria-hidden="true" />
                {data.total > entries.length ? `Show all ${data.total}` : "Open in mani log"}
              </Link>
            )}
            {canLog && (
              <Link href={`/manis?log=${shadeId}`} className={LINK_CLASS}>
                Log another day, or with more polishes
              </Link>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
