"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { BarcodeCandidate } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { dismissBarcode, listBarcodeCandidates, listBarcodeConflicts, promoteBarcode } from "@/lib/api";
import { formatDecisionDay, peopleText, polishText } from "@/lib/admin-barcodes";
import { LearnedLines } from "./code-lookup";
import { DecisionDialog } from "./decision-dialog";
import { PagedSection, usePagedList } from "./paged-list";

const SETTINGS_LINK = (
  <Link href="/admin?tab=settings" className="font-medium text-foreground underline underline-offset-4">
    Settings tab
  </Link>
);

const listTotal = (data: { total: number }) => data.total;

/**
 * Codes several people taught the app (#1023): those that agree, for the admin to share, and those
 * that stand for two polishes. Counts only; the API never says who.
 */
export function LearnedSection({ version, onDecided, onOpenCode }: { version: number; onDecided: () => void; onOpenCode: (gtin: string) => void }) {
  const candidates = usePagedList(listBarcodeCandidates, listTotal, version);
  const conflicts = usePagedList(listBarcodeConflicts, listTotal, version);
  const [open, setOpen] = useState<{ action: "promote" | "dismiss"; candidate: BarcodeCandidate } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const off = candidates.data?.minUsers === null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const decided = useRef(false);

  // The row that was decided leaves the list with the button that had the focus.
  useEffect(() => {
    if (!decided.current || candidates.loading) return;
    decided.current = false;
    if (!document.activeElement || document.activeElement === document.body) headingRef.current?.focus();
  }, [candidates.loading, candidates.data]);

  return (
    <section aria-labelledby="barcode-learned-heading" className="space-y-3">
      <div>
        <h3 id="barcode-learned-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-20 heading-card outline-none">
          Codes people agree on
        </h3>
        <p className="text-sm text-muted-foreground">
          {off ? (
            <>
              Switched off. A code that one person taught the app stays theirs. With the number of people needed set to 2 or
              more on the {SETTINGS_LINK}, codes that many people taught for the same polish are listed here to be shared.
            </>
          ) : (
            <>
              Taught by {candidates.data ? `at least ${peopleText(candidates.data.minUsers ?? 0)}` : "several people"} for one
              polish, by nobody for another, and not shared yet. Sharing gives everyone the code and its polish, never who
              taught it. Nothing is shared by itself. The number is set on the {SETTINGS_LINK}.
            </>
          )}
        </p>
      </div>
      <p role="status" className={message ? "text-sm font-medium" : "sr-only"}>
        {message}
      </p>
      {!off && (
        <>
          <PagedSection list={candidates} label="learned codes">
            {(data) =>
              data.candidates.length === 0 ? (
                <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">None right now.</p>
              ) : (
                <ul aria-label="Codes people agree on" className="divide-y divide-border/60 rounded-2xl border bg-card">
                  {data.candidates.map((candidate) => (
                    <li key={candidate.gtin} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="break-words font-medium">{polishText(candidate.shade)}</p>
                        <p className="text-muted-foreground">
                          <span className="tabular-nums">{candidate.gtin}</span> · {peopleText(candidate.userCount)}
                        </p>
                        {candidate.retiredAt && <p>An admin retired this code on {formatDecisionDay(candidate.retiredAt)}.</p>}
                        {!candidate.checkDigitValid && <p>Its last digit does not fit the others: maybe a misprint.</p>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`Share ${candidate.gtin} for ${polishText(candidate.shade)}`}
                          onClick={() => setOpen({ action: "promote", candidate })}
                        >
                          Share
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={`Dismiss ${candidate.gtin} for ${polishText(candidate.shade)}`}
                          onClick={() => setOpen({ action: "dismiss", candidate })}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </PagedSection>

          <div className="pt-5">
            <h3 className="heading-card">Codes for two polishes</h3>
            <p className="text-sm text-muted-foreground">
              People taught the same code for different polishes, or for another one than it answers now. If the shared one is
              wrong, open the code and correct it.
            </p>
          </div>
          <PagedSection list={conflicts} label="disagreements">
            {(data) =>
              data.conflicts.length === 0 ? (
                <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">None right now.</p>
              ) : (
                <ul aria-label="Codes for two polishes" className="divide-y divide-border/60 rounded-2xl border bg-card">
                  {data.conflicts.map((conflict) => (
                    <li key={conflict.gtin} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 break-words">
                        <p className="font-medium tabular-nums">{conflict.gtin}</p>
                        <p>{conflict.shared ? `Answers ${polishText(conflict.shared)} for everyone` : "Not shared"}</p>
                        <div className="text-muted-foreground">
                          <LearnedLines learned={conflict.learned} />
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="self-start sm:self-auto"
                        aria-label={`Open code ${conflict.gtin}`}
                        onClick={() => onOpenCode(conflict.gtin)}
                      >
                        Open code
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            }
          </PagedSection>
        </>
      )}

      {open && (
        <DecisionDialog
          title={open.action === "promote" ? "Share this code with everyone" : "Leave this code private"}
          description={
            open.action === "promote"
              ? `Everyone who scans ${open.candidate.gtin} will get ${polishText(open.candidate.shade)}. Only the code and the polish are shared, not who taught it.`
              : `${open.candidate.gtin} stays with the ${peopleText(open.candidate.userCount)} who taught it for ${polishText(open.candidate.shade)}. It is offered again when that number changes.`
          }
          confirmLabel={open.action === "promote" ? "Share" : "Dismiss"}
          onConfirm={async () => {
            const { gtin, shade, userCount } = open.candidate;
            const request = { gtin, shadeId: shade.shadeId, userCount };
            if (open.action === "promote") await promoteBarcode(request);
            else await dismissBarcode(request);
            setMessage(open.action === "promote" ? `${gtin} now answers ${polishText(shade)} for everyone.` : `${gtin} stays private.`);
          }}
          onClose={(outcome) => {
            setOpen(null);
            // A refused decision means the list is out of date.
            if (outcome === "cancelled") return;
            decided.current = true;
            onDecided();
          }}
        />
      )}
    </section>
  );
}
