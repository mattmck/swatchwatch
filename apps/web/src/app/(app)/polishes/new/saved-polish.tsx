"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { PolishCreateResponse } from "swatchwatch-shared";
import { resolveDisplayHex } from "swatchwatch-shared";
import { ColorDot } from "@/components/color-dot";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { detailHref, returnToLabel } from "@/lib/detail-href";
import { savedMessage, savedOf } from "@/lib/manual-add-form";

interface SavedPolishProps {
  polish: PolishCreateResponse;
  /** The brand and name were typed, not chosen from the catalog. */
  typedByHand: boolean;
  listHref: string;
  onAddAnother: () => void;
}

/** After a save: which polish it became (the catalog's or a private one), and the ways on. */
export function SavedPolish({ polish, typedByHand, listHref, onAddAnother }: SavedPolishProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hex = resolveDisplayHex(polish);
  const { title, text } = savedMessage(polish, savedOf(polish), { typedByHand });

  // The form that had the focus is gone; the heading also reads the news to a screen reader.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="saved-polish">
      <h1 ref={headingRef} tabIndex={-1} aria-describedby="saved-polish-text" className="heading-page outline-none">
        {title}
      </h1>
      <Card>
        <CardContent className="space-y-5">
          <div className="flex items-start gap-3">
            {hex && <ColorDot hex={hex} size="lg" className="shrink-0" />}
            <p id="saved-polish-text" className="min-w-0 break-words">
              {text}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="brand">
              <Link href={detailHref(polish.id, listHref)}>View polish</Link>
            </Button>
            <Button type="button" variant="outline" onClick={onAddAnother}>
              Add another
            </Button>
            <Button asChild variant="ghost">
              <Link href={listHref}>Back to {returnToLabel(listHref)}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
