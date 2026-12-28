import { useRef, useState } from "react";
import Link from "next/link";
import { isEstimatedDisplayHex, type CollectionStatsResponse } from "swatchwatch-shared";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatWornDate, statsDisplayHex } from "@/lib/collection-stats";
import { POLISH_STATUS_LABELS } from "@/lib/inventory-status";
import { StatsPanel } from "./stats-panel";
import { detailHref } from "@/lib/detail-href";

/** The first rows show who leads; the rest is one tap away, so the dashboard of a phone stays short. */
const SHOWN_AT_FIRST = 3;

/** Top 10 polishes by wear count, with their tips and last-worn dates. Shown once there is a mani. */
export function MostWornPanel({ stats }: { stats: CollectionStatsResponse | null }) {
  const colorsOf = useTwoColors();
  const entries = stats?.mostWorn ?? [];
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  return (
    <StatsPanel title="Most worn" description="Your top 10 by manis logged" loading={!stats}>
      {entries.length > 0 && (
        <ol ref={list} className="space-y-1">
          {(all ? entries : entries.slice(0, SHOWN_AT_FIRST)).map((entry, index) => {
            const body = (
              <>
                <span aria-hidden className="w-4 shrink-0 text-right text-sm text-muted-foreground">
                  {index + 1}
                </span>
                <PolishTip hex={statsDisplayHex(entry)} estimated={isEstimatedDisplayHex(entry)} colors={colorsOf({ vendorHex: statsDisplayHex(entry), extraColors: entry.extraColors })} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold leading-snug">{entry.name}</span>
                  <span className="block break-words text-sm text-muted-foreground">
                    {entry.brand} · last worn {formatWornDate(entry.lastWornAt)}
                  </span>
                </span>
                {entry.status !== "owned" && (
                  <Badge variant="outline" className="shrink-0">
                    {POLISH_STATUS_LABELS[entry.status]}
                  </Badge>
                )}
                <span className="shrink-0 text-sm font-medium">
                  {entry.wearCount} {entry.wearCount === 1 ? "wear" : "wears"}
                </span>
              </>
            );
            return (
              <li key={entry.inventoryItemId} tabIndex={-1} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {entry.shadeId ? (
                  <Link
                    href={detailHref(entry.shadeId)}
                    className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-1.5">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {!all && entries.length > SHOWN_AT_FIRST && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3"
          onClick={() => {
            setAll(true);
            // The button goes away: the first new row takes the focus, by its link when it has one.
            requestAnimationFrame(() => {
              const row = list.current?.children[SHOWN_AT_FIRST] as HTMLElement | undefined;
              (row?.querySelector("a") ?? row)?.focus();
            });
          }}
        >
          Show all {entries.length}
        </Button>
      )}
    </StatsPanel>
  );
}
