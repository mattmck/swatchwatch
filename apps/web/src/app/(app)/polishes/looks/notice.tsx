import { Info, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A short message in the page, with what to do about it as buttons below. */
export function Notice({ children, actions, alert = false }: { children: React.ReactNode; actions?: React.ReactNode; alert?: boolean }) {
  return (
    <div role={alert ? "alert" : undefined} className="flex items-start gap-2 rounded-lg border border-brand-purple/20 bg-brand-purple/5 px-3 py-2 text-sm">
      <Info className="mt-0.5 size-4 shrink-0 text-brand-purple" aria-hidden />
      <div className="min-w-0 space-y-2">
        <p>{children}</p>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function TryAgainButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" size="sm" variant="outline" onClick={onClick}>
      <RefreshCw className="size-3.5" aria-hidden />
      Try again
    </Button>
  );
}
