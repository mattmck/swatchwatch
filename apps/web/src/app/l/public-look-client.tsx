"use client";

import { wantedShade, type PublicLookResponse } from "swatchwatch-shared";
import { FinishBadges } from "@/components/finish-badges";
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
import { sharedColorName } from "@/lib/wishlist-share";
import { LookSwatchStrip } from "../(app)/polishes/looks/look-card";

export function PublicLookClient() {
  const { view, retry } = usePublicShare("look", getPublicLook);
  return (
    <PublicSharePage thing="look" view={view} onRetry={retry} widthClassName="max-w-3xl">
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
    <article className="space-y-8">
      <div className="space-y-2">
        <p className="break-words text-sm text-muted-foreground">{publicLookOwnerLine(look.displayName)}</p>
        <h1 className="heading-page">{publicLookName(look.templateId, look.steps)}</h1>
        <p className="text-sm text-muted-foreground">{publicLookVibeLine(look.vibe)}</p>
        {description && <p>{description}</p>}
      </div>

      <LookSwatchStrip steps={look.steps} className="h-20" />

      <section aria-labelledby="shared-look-polishes" className="space-y-3">
        <h2 id="shared-look-polishes" className="heading-section">Polishes</h2>
        {/* role: Safari's screen reader drops the list when the bullets are styled away. */}
        <ul role="list" className="divide-y divide-border rounded-xl border">
          {look.steps.map((step, index) => (
            <li key={`${step.role}-${index}`} className="flex items-center gap-3 p-3">
              <span
                aria-hidden
                className="size-12 shrink-0 rounded-lg border shadow-inner"
                style={{ backgroundColor: step.hex }}
              />
              {step.imageUrl && (
                <SwatchThumbnail
                  src={step.imageUrl}
                  displaySize={48}
                  alt={`Bottle or swatch of ${step.name}`}
                  referrerPolicy="no-referrer"
                  className="size-12 shrink-0 rounded-lg border object-cover"
                />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  {detailSteps[index].label}
                </p>
                {step.brand && step.name ? (
                  <p className="font-medium leading-tight">
                    {step.name} <span className="font-normal text-muted-foreground">· {step.brand}</span>
                  </p>
                ) : (
                  <p className="font-medium leading-tight">Any {wantedShade({ role: step.role, targetHex: step.hex })}</p>
                )}
                {step.brand && step.name && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-xs text-muted-foreground">{sharedColorName(step.hex)}</span>
                    <FinishBadges polish={{ finishes: step.finishes }} max={2} />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="shared-look-order" className="space-y-3">
        <h2 id="shared-look-order" className="heading-section">How to apply</h2>
        <ol className="list-decimal space-y-2 pl-5">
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
