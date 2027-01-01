"use client";

import type { PublicWishlistItem, PublicWishlistResponse } from "swatchwatch-shared";
import { EmptyState } from "@/components/empty-state";
import { FinishBadges } from "@/components/finish-badges";
import { PolishSwatch } from "@/components/polish-tip";
import { PublicSharePage } from "@/components/public-share-page";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { usePublicShare } from "@/hooks/use-public-share";
import { getPublicWishlist } from "@/lib/api";
import { sharedPolish } from "@/lib/shared-polish";
import { publicWishlistCount, publicWishlistTitle, sharedColorWords } from "@/lib/wishlist-share";

export function PublicWishlistClient() {
  const { view, retry } = usePublicShare("wishlist", getPublicWishlist);
  return (
    <PublicSharePage thing="wishlist" view={view} onRetry={retry}>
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
        <ul role="list" className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-5">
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
    <li className="min-w-0">
      <div className="flex items-end gap-2">
        {/* Its color is in the words below, for everyone. */}
        <PolishSwatch polish={sharedPolish(item)} decorative size="fill" className="max-w-28 shrink" />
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
      <p className="mt-3 break-words font-semibold leading-tight">{item.name}</p>
      <p className="mt-0.5 break-words text-sm text-muted-foreground">{item.brand}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">{sharedColorWords(item)}</p>
      <FinishBadges polish={{ finishes: item.finishes }} max={2} className="mt-2" />
    </li>
  );
}
