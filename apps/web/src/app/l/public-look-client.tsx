"use client";

import { wantedShade, type PublicLookResponse } from "swatchwatch-shared";
import { FinishBadges } from "@/components/finish-badges";
import { PolishSwatch } from "@/components/polish-tip";
import { PublicSharePage } from "@/components/public-share-page";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { usePublicShare } from "@/hooks/use-public-share";
import { getPublicLook } from "@/lib/api";
import {
  publicLookDescription,
  publicLookDetailSteps,
  publicLookName,
  publicLookOwnerLine,
  publicLookVibeLine,
} from "@/lib/look-share";
import { applicationOrder, finishNotes } from "@/lib/looks-detail";
import { sharedPolish } from "@/lib/shared-polish";
import { sharedColorWords } from "@/lib/wishlist-share";

export function PublicLookClient() {
  const { view, retry } = usePublicShare("look", getPublicLook);
  return (
    <PublicSharePage thing="look" view={view} onRetry={retry}>
      {(look) => <SharedLook look={look} />}
    </PublicSharePage>
  );
}

function SharedLook({ look }: { look: PublicLookResponse }) {
  const description = publicLookDescription(look.templateId, look.steps);
  const detailSteps = publicLookDetailSteps(look);
  const order = applicationOrder({ steps: detailSteps });
  const notes = finishNotes({ steps: detailSteps });

  return (
    <article className="space-y-10">
      <div className="space-y-2">
        <p className="break-words text-sm text-muted-foreground">{publicLookOwnerLine(look.displayName)}</p>
        <h1 className="heading-page">{publicLookName(look.templateId, look.steps)}</h1>
        <p className="text-sm text-muted-foreground">{publicLookVibeLine(look.vibe)}</p>
        {description && <p className="max-w-prose">{description}</p>}
      </div>

      <section aria-labelledby="shared-look-polishes" className="space-y-3">
        <h2 id="shared-look-polishes" className="heading-section">Polishes</h2>
        {/* role: Safari's screen reader drops the list when the bullets are styled away. */}
        <ul role="list" className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 sm:gap-x-6">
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
                <p className="break-words font-semibold leading-tight">
                  {isPolish ? step.name : `Any ${wantedShade(detailSteps[index])}`}
                </p>
                {isPolish && (
                  <>
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">{step.brand}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{sharedColorWords(step)}</p>
                  </>
                )}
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
