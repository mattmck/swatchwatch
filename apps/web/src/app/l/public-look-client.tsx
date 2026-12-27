"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { PublicLookResponse } from "swatchwatch-shared";
import { BrandSpinner } from "@/components/brand-spinner";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { ErrorState } from "@/components/error-state";
import { FinishBadges } from "@/components/finish-badges";
import { PolishSwatch, SwatchWords } from "@/components/polish-tip";
import { SharePageFooter } from "@/components/share-page-footer";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { sharedPolish } from "@/lib/shared-polish";
import { ApiError, getPublicLook } from "@/lib/api";
import {
  publicLookDescription,
  publicLookDetailSteps,
  publicLookName,
  publicLookOwnerLine,
  publicLookVibeLine,
  publicLookView,
  readShareToken,
} from "@/lib/look-share";
import { applicationOrder, finishNotes } from "@/lib/looks-detail";

type LoadResult = { ok: true; look: PublicLookResponse } | { ok: false; status?: number };

export function PublicLookClient() {
  const searchParams = useSearchParams();
  const token = readShareToken(searchParams);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ token: string; value: LoadResult } | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getPublicLook(token)
      .then((look) => {
        if (!cancelled) setResult({ token, value: { ok: true, look } });
      })
      .catch((error) => {
        if (!cancelled) setResult({ token, value: { ok: false, status: error instanceof ApiError ? error.status : undefined } });
      });
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  const retry = () => {
    setResult(null);
    setAttempt((count) => count + 1);
  };

  const view = publicLookView(token, result?.token === token ? result.value : undefined);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <SwatchWatchIcon name="monogram" size={24} title="SwatchWatch" />
            SwatchWatch
          </Link>
          <span className="text-xs text-muted-foreground">Shared look · read-only</span>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-8 pb-14">
        {view.kind === "loading" ? (
          <BrandSpinner label="Loading look…" className="min-h-[320px]" />
        ) : view.kind === "unavailable" ? (
          <ErrorState
            title={view.title}
            message={view.message}
            onRetry={view.reason === "error" || view.reason === "rate-limited" ? retry : undefined}
          />
        ) : (
          <SharedLook look={view.look} />
        )}
      </main>
      {view.kind !== "loading" && <SharePageFooter />}
    </div>
  );
}

function SharedLook({ look }: { look: PublicLookResponse }) {
  const description = publicLookDescription(look.templateId);
  const detailSteps = publicLookDetailSteps(look);
  const order = applicationOrder({ steps: detailSteps });
  const notes = finishNotes({ steps: detailSteps });

  return (
    <article className="space-y-10">
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{publicLookOwnerLine(look.displayName)}</p>
        <h1 className="heading-page">{publicLookName(look.templateId)}</h1>
        <p className="text-sm text-muted-foreground">{publicLookVibeLine(look.vibe)}</p>
        {description && <p className="max-w-prose">{description}</p>}
      </div>

      <section aria-labelledby="shared-look-polishes" className="space-y-3">
        <h2 id="shared-look-polishes" className="heading-section">Polishes</h2>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 sm:gap-x-6">
          {look.steps.map((step, index) => {
            const isPolish = Boolean(step.brand && step.name);
            return (
              <li key={`${step.role}-${index}`} className="min-w-0">
                <div className="flex items-end gap-2">
                  {isPolish ? (
                    <PolishSwatch polish={sharedPolish(step)} decorative size="fill" className="max-w-36 shrink" />
                  ) : (
                    // The nail tip is for polishes; a color of its own is a dot.
                    <span
                      aria-hidden
                      className="aspect-square w-full max-w-36 rounded-full border"
                      style={{ backgroundColor: step.hex }}
                    />
                  )}
                  {step.imageUrl && (
                    <SwatchThumbnail
                      src={step.imageUrl}
                      displaySize={48}
                      alt=""
                      hideWhenMissing
                      referrerPolicy="no-referrer"
                      className="size-12 shrink-0 rounded-lg object-cover"
                    />
                  )}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{detailSteps[index].label}</p>
                <p className="font-semibold leading-tight">
                  {isPolish ? step.name : "Any shade close to this color"}
                  <SwatchWords polish={sharedPolish(step)} />
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">{isPolish ? step.brand : step.hex}</p>
                {step.finishes.length > 0 && <FinishBadges polish={{ finishes: step.finishes }} max={2} className="mt-2" />}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="shared-look-order" className="space-y-3">
        <h2 id="shared-look-order" className="heading-section">How to apply</h2>
        <ol className="max-w-prose list-decimal space-y-2 pl-5">
          {order.map((step, index) => (
            <li key={`${step.kind}-${index}`}>
              <span className="font-medium">{step.title}:</span> {step.text}
            </li>
          ))}
        </ol>
        {notes.length > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {notes.map((note) => (
              <li key={note.finish}>
                <span className="font-medium capitalize text-foreground">{note.finish}:</span> {note.note}
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
