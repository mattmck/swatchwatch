"use client";

import Link from "next/link";
import { classifyHexToGapCell, gapCellKey } from "swatchwatch-shared";
import { NavIcon } from "@/components/nav-icon";
import { useUserFeatures } from "@/lib/use-user-features";

const LINK_CLASS =
  "inline-flex min-h-9 items-center gap-1.5 rounded-sm text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

/** From a color to the pages that do more with it, while their features are on. */
export function ColorIdeaLinks({ hex }: { hex: string | null }) {
  const { looks, gapMap } = useUserFeatures();
  const cell = hex ? classifyHexToGapCell(hex) : null;
  if (!cell || !(looks || gapMap)) return null;
  return (
    <div className="flex flex-wrap gap-x-4">
      {gapMap && (
        <Link href={`/polishes/gaps?${new URLSearchParams({ cell: gapCellKey(cell) })}`} className={LINK_CLASS}>
          <NavIcon id="gaps" className="size-4" />
          This color on your Gap Map
        </Link>
      )}
      {/* Looks cannot start from a color yet: this says only what it does. */}
      {looks && (
        <Link href="/polishes/looks" className={LINK_CLASS}>
          <NavIcon id="looks" className="size-4" />
          Looks from your polishes
        </Link>
      )}
    </div>
  );
}
