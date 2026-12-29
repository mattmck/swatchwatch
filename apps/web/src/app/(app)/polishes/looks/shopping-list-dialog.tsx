"use client";

import { Check, Copy, Heart } from "lucide-react";
import { PolishSwatch, PolishTip } from "@/components/polish-tip";
import { BuyFromBrandLink } from "@/components/buy-from-brand-link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Look } from "@/lib/looks";
import type { Polish } from "swatchwatch-shared";
import { formatPurchasePrice, POLISH_STATUS_LABELS } from "@/lib/inventory-status";
import { shoppingItemPriceFields, shoppingItemsForLook, shoppingSubtotals, type ShoppingItem } from "@/lib/looks-detail";
import { cn } from "@/lib/utils";
import { FindShadeLink, PolishLink } from "./look-card";

export interface ShoppingListProps {
  /** `returnTo` for polish detail and color search links (this page with its vibe, seed and swaps). */
  returnTo: string;
  /** Polishes as a write or its answer last showed them: a look's own rows are from when it was loaded. */
  changed: ReadonlyMap<string, Polish>;
  /** True while a shade's add-guard check or save is in flight. */
  isPending: (shadeId: string) => boolean;
  onWishlist: (item: ShoppingItem) => void;
}

/** The polish of an item as it is now, as far as this page knows: what its button shows, and what a write starts from. */
export function shoppingRow({ polish }: ShoppingItem, changed: ReadonlyMap<string, Polish>): Polish | null {
  return polish && { ...polish, ...changed.get(polish.id) };
}

/**
 * The polishes of a look the user doesn't own, each with the brand's "Buy from brand" link and list
 * price and a one-tap ♡ wishlist (through the add guard, page side), then a subtotal per currency
 * (never summed across currencies).
 */
export function ShoppingItems({
  items,
  returnTo,
  changed,
  isPending,
  onWishlist,
}: ShoppingListProps & { items: readonly ShoppingItem[] }) {
  const { subtotals, unpricedCount } = shoppingSubtotals(items);
  return (
    <>
      <ul className="divide-y divide-border">
        {items.map((item) => {
          const status = shoppingRow(item, changed)?.status;
          const onList = status === "wishlist";
          // Added somewhere else since: an owned polish is never moved to the wishlist from here.
          const isOwned = status === "owned";
          const label = onList ? "On wishlist" : isOwned ? POLISH_STATUS_LABELS.owned : "Wishlist";
          const idle = !onList && !isOwned && !(item.shadeId !== null && isPending(item.shadeId));
          return (
            <li key={`${item.role}-${item.label}`} className="space-y-1.5 py-3">
              <div className="flex items-center gap-3">
                {item.polish ? <PolishSwatch polish={item.polish} /> : <PolishTip hex={item.hex} />}
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  {item.polish ? (
                    <PolishLink polish={item.polish} returnTo={returnTo} />
                  ) : (
                    <FindShadeLink step={item} returnTo={returnTo} />
                  )}
                </div>
                {item.canWishlist && (
                  // Not `disabled`: that would drop the keyboard focus right after the tap.
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-disabled={!idle}
                    aria-label={`${label}: ${item.polish?.name}`}
                    className={cn(!idle && !onList && !isOwned && "opacity-60")}
                    onClick={() => idle && onWishlist(item)}
                  >
                    {onList || isOwned ? <Check className="size-4" aria-hidden /> : <Heart className="size-4" aria-hidden />}
                    {label}
                  </Button>
                )}
              </div>
              {item.polish && item.buyUrl && (
                <div className="pl-11">
                  <BuyFromBrandLink
                    url={item.buyUrl}
                    brand={item.polish.brand}
                    name={item.polish.name}
                    price={shoppingItemPriceFields(item)}
                    variant="button"
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {subtotals.length > 0 && (
        <div className="space-y-1 border-t border-border pt-3 text-sm" data-testid="shopping-subtotals">
          {subtotals.map((group) => (
            <div key={group.currency} className="flex items-baseline justify-between gap-3">
              <span className="text-muted-foreground">
                Subtotal{subtotals.length > 1 ? ` (${group.currency})` : ""} · {group.count} item{group.count === 1 ? "" : "s"}
              </span>
              <span className="font-medium tabular-nums">{formatPurchasePrice(group.total, group.currency)}</span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Brand list prices before shipping and tax
            {unpricedCount > 0 ? `; ${unpricedCount} item${unpricedCount === 1 ? " has" : "s have"} no price` : ""}.
            {subtotals.length > 1 ? " Currencies are not added together." : ""}
          </p>
        </div>
      )}
    </>
  );
}

interface ShoppingListDialogProps extends ShoppingListProps {
  look: Look | null;
  onOpenChange: (open: boolean) => void;
  onCopy: (look: Look) => void;
}

/** "What to add": the shopping list of a recommended look, with a copyable text version. */
export function ShoppingListDialog({ look, onOpenChange, onCopy, ...list }: ShoppingListDialogProps) {
  const items = look ? shoppingItemsForLook(look) : [];
  return (
    <Dialog open={look !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{look ? `Finish ${look.name}` : "Shopping list"}</DialogTitle>
          <DialogDescription>
            {items.length === 0
              ? "You own everything in this look."
              : `${items.length} polish${items.length === 1 ? "" : "es"} to add. Put ${items.length === 1 ? "it" : "them"} on your wishlist, or buy from the brand.`}
          </DialogDescription>
        </DialogHeader>
        <ShoppingItems items={items} {...list} />
        {look && items.length > 0 && (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onCopy(look)}>
              <Copy className="size-4" aria-hidden />
              Copy list
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
