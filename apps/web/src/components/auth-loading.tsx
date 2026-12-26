"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** After this long, offer a reload instead of spinning for ever. */
const STALLED_AFTER_MS = 10_000;

/** Shown while sign-in starts up, so a slow or stuck start is never a blank page. */
export function AuthLoading({ label = "Loading SwatchWatch…", canReload = true }: { label?: string; canReload?: boolean }) {
  const [stalled, setStalled] = useState(false);

  // The usual reason for a wait is a server that is starting, which a reload does not speed up.
  // Every wait behind this screen ends by itself, so the reload is only a last resort.
  useEffect(() => {
    if (!canReload) return;
    const timer = window.setTimeout(() => setStalled(true), STALLED_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [canReload]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none" />
      <p role="status" className="max-w-sm text-muted-foreground">
        {stalled
          ? "Still loading. The first start can take up to half a minute. If nothing changes after that, reload."
          : label}
      </p>
      {stalled && (
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload
        </Button>
      )}
    </div>
  );
}
