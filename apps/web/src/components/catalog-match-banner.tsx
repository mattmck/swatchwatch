"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CatalogMatchOffer, Polish } from "swatchwatch-shared";
import { describeHexColor, resolveDisplayHex, resolveShownOwnFinishes } from "swatchwatch-shared";
import { toast } from "sonner";
import { PolishSwatch, PolishTip } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import { useReferenceData } from "@/hooks/use-reference-data";
import { ApiError, answerCatalogMatch, getCatalogMatch } from "@/lib/api";
import { currentCacheContext, removePolishDetail } from "@/lib/api-cache";
import { catalogMatchChanges } from "@/lib/catalog-match";
import { detailHref } from "@/lib/detail-href";
import { resolveFinishLabel } from "@/lib/finish-options";
import { loadErrorMessage } from "@/lib/offline";

/**
 * On the page of a private polish the user holds: the catalog has the same brand and name now. "Use
 * it" moves only this user's polish; "No thanks" is remembered by the API. Shows nothing while
 * there is nothing to ask, a failed check included: the page works without it. Mount it with the
 * polish's id as `key`.
 */
export function CatalogMatchBanner({ polish, listHref }: { polish: Polish; listHref: string }) {
  const router = useRouter();
  const { finishTypes } = useReferenceData();
  const [offer, setOffer] = useState<CatalogMatchOffer | null>(null);
  const [answering, setAnswering] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onPage = useRef(false);

  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    getCatalogMatch(polish.id, request.signal)
      .then((response) => {
        if (!request.signal.aborted) setOffer(response.offer);
      })
      .catch(() => {});
    return () => request.abort();
  }, [polish.id]);

  if (!offer) return null;

  async function answer(choice: "accept" | "decline") {
    if (!offer) return;
    setAnswering(choice);
    setError(null);
    try {
      await answerCatalogMatch(polish.id, { answer: choice, catalogShadeId: offer.shadeId });
      if (choice === "decline") {
        setOffer(null);
        toast("Keeping your own polish", { description: "You will not be asked again." });
        return;
      }
      const cache = currentCacheContext();
      if (cache) removePolishDetail(cache, polish.id);
      toast.success("Your polish is the catalog’s now", { description: `${offer.brand} ${offer.name}` });
      // The old page is gone when nobody else has the private polish, so Back must not lead there.
      // Not when the user has gone elsewhere meanwhile.
      if (onPage.current) router.replace(detailHref(offer.shadeId, listHref));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "This polish is no longer on your list."
          : loadErrorMessage(err, "That did not work. Nothing was changed. Try again.")
      );
      setAnswering(null);
      headingRef.current?.focus();
    }
  }

  const myHex = resolveDisplayHex(polish);
  const labels = (finishes: readonly string[]) => finishes.map((finish) => resolveFinishLabel(finish, finishTypes));
  const changes = catalogMatchChanges(
    { ...polish, displayHex: myHex ?? null, finishes: labels(resolveShownOwnFinishes(polish)) },
    { ...offer, finishes: labels(resolveShownOwnFinishes(offer)) }
  );

  return (
    <section
      aria-labelledby="catalog-match-title"
      data-testid="catalog-match"
      className="space-y-3 rounded-xl border border-brand-lilac/60 bg-muted/40 p-4"
    >
      <h2 id="catalog-match-title" ref={headingRef} tabIndex={-1} className="font-semibold outline-none">
        This polish is in the catalog now. Use it?
      </h2>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="flex min-w-0 items-center gap-2">
          {myHex && <PolishSwatch polish={polish} size="sm" decorative />}
          <span className="min-w-0 break-words">
            Yours: {`${polish.brand} ${polish.name}`}
            {myHex && `, ${describeHexColor(myHex)}`}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-2">
          {offer.displayHex && <PolishTip hex={offer.displayHex} finishes={offer.finishes} size="sm" />}
          <span className="min-w-0 break-words">
            Catalog: {`${offer.brand} ${offer.name}`}
            {offer.displayHex && `, ${describeHexColor(offer.displayHex)}`}
          </span>
        </span>
      </div>
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          Your bottles, status, rating, notes, tags, price, photo and manis stay as they are. The name, color, finish and
          pictures become the catalog’s. This cannot be undone.
        </p>
        {changes.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {changes.map((change) => (
              <li key={change} className="break-words">
                {change}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={answering !== null} onClick={() => void answer("accept")}>
          {answering === "accept" ? "Moving…" : "Use the catalog’s polish"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={answering !== null} onClick={() => void answer("decline")}>
          {answering === "decline" ? "Saving…" : "No thanks"}
        </Button>
      </div>
    </section>
  );
}
