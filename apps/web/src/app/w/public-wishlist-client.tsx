"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { PublicWishlistResponse } from "swatchwatch-shared";
import { BrandSpinner } from "@/components/brand-spinner";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { ErrorState } from "@/components/error-state";
import { EmptyState } from "@/components/empty-state";
import { FinishBadges } from "@/components/finish-badges";
import { PolishTip } from "@/components/polish-tip";
import { SharePageFooter } from "@/components/share-page-footer";
import { colorWord } from "@/lib/catalog-chart";
import { ApiError, getPublicWishlist } from "@/lib/api";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { publicWishlistErrorMessage, publicWishlistTitle, readShareToken } from "@/lib/wishlist-share";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; status?: number }
  | { kind: "ready"; data: PublicWishlistResponse };

export function PublicWishlistClient() {
  const searchParams = useSearchParams();
  const token = readShareToken(searchParams);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getPublicWishlist(token)
      .then((data) => {
        if (!cancelled) setState({ kind: "ready", data });
      })
      .catch((error) => {
        if (!cancelled) setState({ kind: "error", status: error instanceof ApiError ? error.status : undefined });
      });
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  const retry = () => {
    setState({ kind: "loading" });
    setAttempt((count) => count + 1);
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <SwatchWatchIcon name="monogram" size={24} title="SwatchWatch" />
            SwatchWatch
          </Link>
          <span className="text-xs text-muted-foreground">Shared wishlist · read-only</span>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-8 pb-14">
        {!token ? (
          <ErrorState title="Wishlist unavailable" message={publicWishlistErrorMessage(404)} />
        ) : state.kind === "loading" ? (
          <BrandSpinner label="Loading wishlist…" className="min-h-[320px]" />
        ) : state.kind === "error" ? (
          <ErrorState
            title="Wishlist unavailable"
            message={publicWishlistErrorMessage(state.status)}
            onRetry={state.status === 404 ? undefined : retry}
          />
        ) : (
          <WishlistGrid data={state.data} />
        )}
      </main>
      {(!token || state.kind !== "loading") && <SharePageFooter />}
    </div>
  );
}

function WishlistGrid({ data }: { data: PublicWishlistResponse }) {
  const title = publicWishlistTitle(data.displayName);
  return (
    <section className="space-y-6">
      <div>
        <h1 className="heading-page">{title}</h1>
        <p className="text-muted-foreground">
          {data.items.length} {data.items.length === 1 ? "polish" : "polishes"}
        </p>
      </div>

      {data.items.length === 0 ? (
        <EmptyState title="Nothing here yet" description="This wishlist is empty right now. Check back later." />
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-5">
          {data.items.map((item, index) => (
            <li key={`${item.brand}|${item.name}|${index}`} className="min-w-0">
              <div className="flex items-end gap-2">
                <PolishTip hex={item.hex} finishes={item.finishes} size="fill" className="max-w-28 shrink" />
                {item.imageUrl && (
                  <SwatchThumbnail
                    src={item.imageUrl}
                    displaySize={56}
                    alt=""
                    hideWhenMissing
                    referrerPolicy="no-referrer"
                    className="size-14 shrink-0 rounded-lg object-cover"
                  />
                )}
              </div>
              <p className="mt-3 font-semibold leading-tight">
                {item.name}
                <span className="sr-only">, {item.hex ? colorWord(item.hex) : "color not known"}</span>
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">{item.brand}</p>
              <FinishBadges polish={{ finishes: item.finishes }} max={2} className="mt-2" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
