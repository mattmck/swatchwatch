import Link from "next/link";
import { hasNoColor, type ColorPolish } from "@/lib/no-color";
import { cn } from "@/lib/utils";

/**
 * "No color yet. Add one": for a polish without any color, wherever its empty tip is shown (#1041).
 * Nothing for a polish that has one. Only the user's own private polish can be given a color; the
 * catalog's says that there is none.
 */
export function NoColorNote({
  polish,
  returnTo,
  className,
}: {
  polish: ColorPolish & { id: string; ownSubmitted?: boolean };
  returnTo?: string;
  className?: string;
}) {
  if (!hasNoColor(polish)) return null;
  return (
    <p className={cn("text-sm text-muted-foreground", className)} data-testid="no-color">
      No color yet.
      {polish.ownSubmitted && (
        <>
          {" "}
          <Link
            href={addColorHref(polish.id, returnTo)}
            aria-label="Add one: a color for this polish"
            className="relative font-medium text-foreground underline underline-offset-4 outline-none after:absolute after:-inset-x-2 after:-inset-y-3 focus-visible:ring-2 focus-visible:ring-ring"
          >
            Add one
          </Link>
        </>
      )}
    </p>
  );
}

/** The edit form, at its swatches. */
export function addColorHref(id: string, returnTo?: string): string {
  const query = new URLSearchParams({ id, ...(returnTo ? { returnTo } : {}) });
  return `/polishes/new?${query}#swatch`;
}
