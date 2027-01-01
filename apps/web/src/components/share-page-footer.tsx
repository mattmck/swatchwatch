import Link from "next/link";
import { CatalogChart } from "@/components/catalog-chart";
import { Button } from "@/components/ui/button";

/** What SwatchWatch is, for someone who opened a share link without an account. Stands outside `<main>`. */
export function SharePageFooter() {
  return (
    <aside aria-label="About SwatchWatch" className="border-t">
      <div className="mx-auto max-w-5xl px-4 pt-10 pb-[calc(2.5rem+var(--safe-bottom))] sm:pt-14 sm:pb-[calc(3.5rem+var(--safe-bottom))]">
        <div className="gap-10 sm:flex sm:items-end sm:justify-between">
          <div>
            <h2 className="heading-page">Know every polish you own</h2>
            <p className="mt-3 max-w-prose text-muted-foreground">
              SwatchWatch keeps track of your nail polish, so you know what you have before you buy. It is an invited
              beta: to try it, you need an invitation.
            </p>
          </div>
          <Button asChild size="lg" className="mt-5 max-sm:w-full sm:mt-0">
            <Link href="/">See what it does</Link>
          </Button>
        </div>
        <CatalogChart className="mt-8" />
      </div>
    </aside>
  );
}
