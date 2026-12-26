import type { Metadata } from "next";
import { Suspense } from "react";
import { BrandSpinner } from "@/components/brand-spinner";
import { PublicWishlistClient } from "./public-wishlist-client";

/**
 * Public, read-only shared wishlist (#268): `/w/?token=…`.
 *
 * The app is a static export, so the token is a query parameter instead of a `/w/[token]`
 * segment (same pattern as `/polishes/detail?id=`). No auth, no app shell. Never indexed, and the
 * token is kept out of `Referer` headers.
 */
export const metadata: Metadata = {
  title: "Wishlist",
  description: "A shared SwatchWatch wishlist.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  referrer: "no-referrer",
  // The same card for every link: no address, because it holds the token, and nothing of the owner's.
  openGraph: {
    title: "A shared nail polish wishlist",
    description: "Open the link to see the polishes on it.",
    siteName: "SwatchWatch",
    type: "website",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "SwatchWatch" }],
  },
  twitter: { card: "summary_large_image" },
};

export default function SharedWishlistPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading wishlist…" className="min-h-[320px]" />}>
      <PublicWishlistClient />
    </Suspense>
  );
}
