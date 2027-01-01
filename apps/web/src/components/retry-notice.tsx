import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface RetryNoticeProps {
  message: string;
  onRetry: () => void;
  /** The retry is running. */
  busy: boolean;
  /** Another notice on the page says the same: this one is not announced as well. */
  quiet?: boolean;
  className?: string;
}

/** One line for a part of a page that failed to load, with the way to try again (whole page: `ErrorState`). */
export function RetryNotice({ message, onRetry, busy, quiet = false, className }: RetryNoticeProps) {
  return (
    <div
      role={quiet ? undefined : "alert"}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-sm",
        className
      )}
    >
      <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
      <p className="min-w-40 flex-1">{message}</p>
      {/* Not `disabled` while it runs: a disabled button loses the keyboard focus. */}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (!busy) onRetry();
        }}
        aria-disabled={busy}
      >
        <RefreshCw aria-hidden="true" className={cn("size-3.5", busy && "animate-spin")} />
        {busy ? "Trying…" : "Try again"}
      </Button>
    </div>
  );
}
