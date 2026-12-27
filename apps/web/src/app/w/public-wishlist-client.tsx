"use client";

import type { PublicWishlistItem, PublicWishlistResponse } from "swatchwatch-shared";
import { EmptyState } from "@/components/empty-state";
import { FinishBadges } from "@/components/finish-badges";
import { PublicSharePage } from "@/components/public-share-page";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { usePublicShare } from "@/hooks/use-public-share";
import { getPublicWishlist } from "@/lib/api";
import { publicWishlistCount, publicWishlistTitle, sharedColorName } from "@/lib/wishlist-share";

export function PublicWishlistClient() {
  const { view, retry } = usePublicShare("wishlist", getPublicWishlist);
  return (
    <PublicSharePage thing="wishlist" view={view} onRetry={retry} widthClassName="max-w-5xl">
      {(data) => <Wishlist data={data} />}
    </PublicSharePage>
  );
}

function Wishlist({ data }: { data: PublicWishlistResponse }) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="heading-page break-words">{publicWishlistTitle(data.displayName)}</h1>
        {data.items.length > 0 && (
          <p className="text-muted-foreground">{publicWishlistCount(data.items.length, data.totalCount)}</p>
        )}
      </div>

      {data.items.length === 0 ? (
        <EmptyState title="Nothing here yet" description="This wishlist is empty right now. Check back later." />
      ) : (
        // role: Safari's screen reader drops the list when the bullets are styled away.
        <ul role="list" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {data.items.map((item, index) => (
            <WishlistCard key={`${item.brand}|${item.name}|${index}`} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

function WishlistCard({ item }: { item: PublicWishlistItem }) {
  return (
    <li className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="relative aspect-square w-full bg-muted" style={{ backgroundColor: item.hex ?? undefined }}>
        {item.imageUrl && (
          <SwatchThumbnail
            src={item.imageUrl}
            displaySize={56}
            alt={`Bottle or swatch of ${item.name}`}
            referrerPolicy="no-referrer"
            className="absolute bottom-2 right-2 size-14 rounded-lg border-2 border-white/80 object-cover shadow"
          />
        )}
      </div>
      <div className="space-y-1.5 p-3">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{item.brand}</p>
        <p className="break-words font-medium leading-tight">{item.name}</p>
        <p className="text-xs text-muted-foreground">{sharedColorName(item.hex)}</p>
        <FinishBadges polish={{ finishes: item.finishes }} max={2} />
      </div>
    </li>
  );
}
