import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AlertTriangle, RefreshCw } from "lucide-react";

type ErrorStateProps = {
  title?: string;
  message: string;
  onRetry?: () => void;
  /** Another way on, e.g. back to the list, for a problem that trying again cannot solve. */
  action?: ReactNode;
  className?: string;
};

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div role="alert" className={cn("flex min-h-[360px] items-center justify-center px-4", className)}>
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-destructive/35 bg-card p-6 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive/12 text-destructive">
          <AlertTriangle className="size-5" aria-hidden="true" />
        </div>
        <div className="mt-4">
          <p className="font-semibold text-destructive">{title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{message}</p>
        </div>
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-4 gap-1.5" onClick={onRetry}>
            <RefreshCw className="size-3.5" />
            Try again
          </Button>
        )}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}
