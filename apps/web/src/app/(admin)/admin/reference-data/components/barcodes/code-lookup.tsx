"use client";

import { useState, type FormEvent } from "react";
import type { BarcodeLookupItem, LearnedBarcodeCount, SharedBarcode } from "swatchwatch-shared";
import { BARCODE_INPUT_MAX_LENGTH } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { retireBarcode } from "@/lib/api";
import { peopleText, polishText, printedCode, sharedSourceText } from "@/lib/admin-barcodes";
import { DecisionDialog } from "./decision-dialog";
import { MoveDialog } from "./move-dialog";

export interface LookupState {
  code: string;
  codes: BarcodeLookupItem[] | null;
  error: string | null;
  loading: boolean;
}

/** Counts per polish, never people. */
export function LearnedLines({ learned }: { learned: LearnedBarcodeCount[] }) {
  return (
    <ul className="space-y-0.5">
      {learned.map(({ shade, userCount }) => (
        <li key={shade?.shadeId ?? "private"}>
          {peopleText(userCount)}: {shade ? polishText(shade) : userCount === 1 ? "a private polish" : "private polishes"}
          {shade && !shade.active && " (not in the catalog any more)"}
        </li>
      ))}
    </ul>
  );
}

/** Find one code, see what it answers, and correct it (#1023). */
export function CodeLookup({
  state,
  message,
  onLookup,
  onCorrected,
}: {
  state: LookupState | null;
  /** What the last correction did. */
  message: string | null;
  onLookup: (code: string) => void;
  onCorrected: (codes: BarcodeLookupItem[], message: string) => void;
}) {
  const [typed, setTyped] = useState("");
  // A code opened from a list below shows in the field too.
  const [shownCode, setShownCode] = useState(state?.code);
  if (state && state.code !== shownCode) {
    setShownCode(state.code);
    setTyped(state.code);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed.trim()) onLookup(typed.trim());
  }

  return (
    <section aria-labelledby="barcode-lookup-heading" className="space-y-3">
      <div>
        <h3 id="barcode-lookup-heading" className="scroll-mt-20 font-semibold">
          Find a code
        </h3>
        <p className="text-sm text-muted-foreground">The digits under the barcode, with or without leading zeros.</p>
      </div>
      <form onSubmit={submit} className="flex max-w-md gap-2">
        <Input
          type="search"
          inputMode="numeric"
          autoComplete="off"
          className="min-w-0 flex-1"
          aria-labelledby="barcode-lookup-heading"
          placeholder="094100007243"
          maxLength={BARCODE_INPUT_MAX_LENGTH}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button type="submit" disabled={!typed.trim() || state?.loading}>
          {state?.loading ? "Finding…" : "Find"}
        </Button>
      </form>
      <p role="status" className={message ? "text-sm font-medium" : "sr-only"}>
        {message ?? (state?.loading ? "Finding the code…" : state?.codes ? `Shown: ${state.codes.map((item) => item.gtin).join(", ")}` : "")}
      </p>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state?.codes?.map((item) => (
        <CodeCard key={item.gtin} item={item} onLookup={onLookup} onCorrected={onCorrected} />
      ))}
    </section>
  );
}

function CodeCard({
  item,
  onLookup,
  onCorrected,
}: {
  item: BarcodeLookupItem;
  onLookup: (code: string) => void;
  onCorrected: (codes: BarcodeLookupItem[], message: string) => void;
}) {
  const [open, setOpen] = useState<"move" | "retire" | null>(null);
  const { shared, learned } = item;
  const printed = printedCode(item.gtin);

  function close(outcome: "done" | "cancelled" | "failed") {
    setOpen(null);
    // The code may no longer be what is on screen.
    if (outcome === "failed") onLookup(item.gtin);
  }

  return (
    <article aria-label={`Code ${item.gtin}`} className="space-y-3 rounded-xl border border-border p-4 text-sm">
      <div>
        <p className="break-all text-base font-semibold tabular-nums">{item.gtin}</p>
        {printed && <p className="text-muted-foreground">Printed as {printed}</p>}
        {!item.checkDigitValid && (
          <p className="mt-1">Its last digit does not fit the others, so it may be a misread or a misprint.</p>
        )}
      </div>

      {shared ? (
        <div className="space-y-2">
          <SharedText shared={shared} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen("move")}>
              {shared.retired ? "Put back in service" : "Point at another polish"}
            </Button>
            {!shared.retired && (
              <Button type="button" variant="outline" onClick={() => setOpen("retire")}>
                Retire
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p>Not shared, so there is nothing to correct. It answers only people who learned it.</p>
      )}

      <div>
        <p className="font-medium">Learned by</p>
        {learned.length === 0 ? <p className="text-muted-foreground">Nobody.</p> : <LearnedLines learned={learned} />}
      </div>

      {open === "move" && shared && <MoveDialog code={item} shared={shared} onMoved={onCorrected} onClose={close} />}
      {open === "retire" && shared && (
        <DecisionDialog
          title="Retire this code"
          description={`Everyone who scans ${item.gtin} gets ${shared.shade ? polishText(shared.shade) : "a store product without a polish"} now. Retired, it answers nobody, except people who learned it themselves.`}
          confirmLabel="Retire"
          destructive
          onConfirm={async () => {
            const { codes } = await retireBarcode({
              gtin: item.gtin,
              expectedShadeId: shared.shade?.shadeId ?? null,
              expectedRetired: false,
            });
            onCorrected(codes, `${item.gtin} is retired.`);
          }}
          onClose={close}
        >
          <p className="text-sm text-muted-foreground">
            Nobody&apos;s collection changes. A store&apos;s next update cannot bring it back; you can.
          </p>
        </DecisionDialog>
      )}
    </article>
  );
}

function SharedText({ shared }: { shared: SharedBarcode }) {
  const polish = shared.shade ? <strong>{polishText(shared.shade)}</strong> : null;
  return (
    <div>
      {shared.retired ? (
        <p>Retired: a scan finds nothing{polish && <>. It was on {polish}</>}.</p>
      ) : polish ? (
        <p>Everyone who scans it gets {polish}.</p>
      ) : (
        <p>It belongs to a store product that has no polish.</p>
      )}
      {shared.shade && !shared.shade.active && <p>That polish is not in the catalog any more.</p>}
      <p className="text-muted-foreground">{sharedSourceText(shared)}</p>
    </div>
  );
}
