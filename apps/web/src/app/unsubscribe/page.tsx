import type { Metadata } from "next";
import { Suspense } from "react";
import { BrandSpinner } from "@/components/brand-spinner";
import { UnsubscribeClient } from "./unsubscribe-client";

/**
 * The unsubscribe link of an optional email (#1081): `/unsubscribe/?token=…`.
 *
 * Public like `/w/`: a static export, so the token is a query parameter. No auth, no app shell.
 * Never indexed, and the token is kept out of `Referer` headers.
 */
export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  referrer: "no-referrer",
};

export default function UnsubscribePage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading…" className="min-h-[320px]" />}>
      <UnsubscribeClient />
    </Suspense>
  );
}
