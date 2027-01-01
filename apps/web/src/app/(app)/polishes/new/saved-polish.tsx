"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PolishCreateResponse, PolishDupesResponse } from "swatchwatch-shared";
import { NoColorNote } from "@/components/no-color-note";
import { OwnedDupeList } from "@/components/owned-dupe-list";
import { PolishSwatch } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { detailHref, returnToLabel } from "@/lib/detail-href";
import { getPolishDupes } from "@/lib/api";
import { dupeCalloutText } from "@/lib/dupes";
import { savedMessage, savedOf, type SaveAsked } from "@/lib/manual-add-form";
import { hasNoColor } from "@/lib/no-color";

/** Of the similar polishes, how many are named; the polish page has the rest. */
const SIMILAR_SHOWN = 3;

interface SavedPolishProps extends SaveAsked {
  polish: PolishCreateResponse;
  listHref: string;
  onAddAnother: () => void;
}

/**
 * What the user owns like the polish that was saved, asked for that polish: it can be the catalog's, with
 * another color than the one typed, and the API never names a polish as its own dupe. Not for one they had
 * already. Null until the answer, and when it fails: it is a line more, not a condition.
 */
function useOwnedLike(shadeId: string, isNew: boolean): PolishDupesResponse | null {
  const [response, setResponse] = useState<PolishDupesResponse | null>(null);
  useEffect(() => {
    if (!isNew) return;
    let cancelled = false;
    getPolishDupes(shadeId, { limit: SIMILAR_SHOWN })
      .then((answer) => {
        if (!cancelled && answer.dupeCount > 0) setResponse(answer);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shadeId, isNew]);
  return response;
}

/** After a save: which polish it became (the catalog's or a private one), and the ways on. */
export function SavedPolish({ polish, asked, typedByHand, addedBottle, listHref, onAddAnother }: SavedPolishProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const saved = savedOf(polish);
  const { title, text } = savedMessage(polish, saved, { typedByHand, asked, addedBottle });
  const similar = useOwnedLike(polish.id, !saved.alreadyHeld);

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
            <PolishSwatch polish={polish} />
            <div className="min-w-0 space-y-2 break-words">
              <p id="saved-polish-text">{text}</p>
              {hasNoColor(polish) && (
                <div className="space-y-1">
                  <NoColorNote polish={polish} returnTo={listHref} className="text-foreground" />
                  <p className="text-sm text-muted-foreground">Until it has one, color search and the duplicate check leave it out.</p>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="brand">
              {/* In place of this page: Back would show an empty form (#1152). */}
              <Link href={detailHref(polish.id, listHref)} replace>View polish</Link>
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
      {similar && (
        <Card data-testid="similar-owned">
          <CardHeader>
            <CardTitle>{dupeCalloutText(similar)}</CardTitle>
            <CardDescription>Close in color, or the same color in another finish.</CardDescription>
          </CardHeader>
          <CardContent>
            <OwnedDupeList
              target={similar.target}
              dupes={similar.dupes}
              label="Similar polishes you own"
              returnTo={listHref}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
