"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { AlertCircle, CircleCheck, History, Loader2 } from "lucide-react";
import { PolishTip } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import type { SavedNotice } from "@/lib/bottle-rapid-add";
import { detailHref } from "@/lib/detail-href";
import { cn } from "@/lib/utils";
import type { scanBadge } from "@/lib/rapid-add-flow";

/** What went wrong with the scan, with "Try again" when trying again can help. */
export function ScanError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function SavedPolish({ notice }: { notice: SavedNotice }) {
  const content = (
    <>
      <PolishTip hex={notice.hex} finishes={notice.finishes} />
      <span className="min-w-0">
        <span className="block text-muted-foreground">{notice.text}:</span>{" "}
        <span className={cn("line-clamp-2 font-semibold", notice.shadeId && "underline decoration-foreground/30 underline-offset-4")}>
          {notice.display}
        </span>
      </span>
    </>
  );
  const className = "flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md";
  return notice.shadeId ? (
    <Link href={detailHref(notice.shadeId)} className={cn(className, "outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

/** What the last save did. The live region is always there, so what appears in it is announced. */
export function SavedNoticeLine({ notice, onUndo }: { notice: SavedNotice | null; onUndo?: () => void }) {
  return (
    <div role="status" className="space-y-1 empty:hidden">
      {notice && (
        <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
          {/* The polish itself is the way to its page, as in the lists. */}
          <SavedPolish notice={notice} />
          {notice.captureId && onUndo && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-mr-2 shrink-0 px-2 underline underline-offset-4 hover:bg-foreground/5"
              onClick={onUndo}
              disabled={notice.undoing}
            >
              {notice.undoing ? "Undoing…" : notice.failure ? "Try again" : "Undo"}
            </Button>
          )}
        </div>
      )}
      {notice?.failure && <p className="px-3 text-sm text-destructive">{notice.failure}</p>}
    </div>
  );
}

/** What became of the scan that was open when the page went away. */
export function ResumeNote({ text, onStartOver }: { text: string; onStartOver?: () => void }) {
  return (
    <div role="status" className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
      <History className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      {onStartOver && (
        <Button type="button" variant="ghost" size="sm" className="-mr-2 shrink-0 px-2 underline underline-offset-4 hover:bg-foreground/5" onClick={onStartOver}>
          Start over
        </Button>
      )}
    </div>
  );
}

/** A save that failed after the user went on to the next bottle (#789). */
export function LateFailureLine({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // The user can be anywhere on the page by now (#865).
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  return (
    // The margin keeps it clear of the page's sticky header.
    <p ref={ref} role="alert" className="flex scroll-my-20 items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
    </p>
  );
}

/** A shelf quick action that failed. */
export function ShelfError({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
    </p>
  );
}

/** The barcode read for this scan, and whether the server is still checking it. */
export function ScannedBarcodeLine({ badge }: { badge: NonNullable<ReturnType<typeof scanBadge>> }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm"
    >
      <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden />
      <span>
        Scanned <span className="font-semibold tabular-nums">{badge.gtin}</span>
      </span>
      {badge.checking && (
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Checking…
        </span>
      )}
    </p>
  );
}
