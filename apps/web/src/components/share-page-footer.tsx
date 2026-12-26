import Link from "next/link";
import { Button } from "@/components/ui/button";

/** What SwatchWatch is, for someone who opened a share link without an account. */
export function SharePageFooter() {
  return (
    <aside aria-label="About SwatchWatch" className="mt-10 rounded-xl border bg-card p-5 text-center">
      <p className="font-medium">What is SwatchWatch?</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        It keeps track of the nail polish you own, so you know what you have before you buy. It is an invited beta: to
        try it, you need an invitation.
      </p>
      <Button asChild variant="outline" className="mt-4">
        <Link href="/">See what it does</Link>
      </Button>
    </aside>
  );
}
