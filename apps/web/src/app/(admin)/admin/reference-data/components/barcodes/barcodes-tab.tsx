"use client";

import { useRef, useState } from "react";
import type { BarcodeLookupItem } from "swatchwatch-shared";
import { lookupBarcode } from "@/lib/api";
import { bringIntoView } from "@/lib/bring-into-view";
import { loadErrorMessage } from "@/lib/offline";
import { CodeLookup, type LookupState } from "./code-lookup";
import { CoverageSection } from "./coverage-section";
import { LearnedSection } from "./learned-section";

/** Admin Barcodes tab (#1023): what a scan can find, one code's answer and its correction, and codes people agree on. */
export function BarcodesTab() {
  const [state, setState] = useState<LookupState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** Goes up with every decision, so the lists below load again. */
  const [version, setVersion] = useState(0);
  const latest = useRef(0);
  const topRef = useRef<HTMLDivElement>(null);

  async function lookup(code: string) {
    const request = ++latest.current;
    setMessage(null);
    setState({ code, codes: null, error: null, loading: true });
    try {
      const { codes } = await lookupBarcode(code);
      if (request === latest.current) setState({ code, codes, error: null, loading: false });
    } catch (error: unknown) {
      if (request !== latest.current) return;
      setState({ code, codes: null, error: loadErrorMessage(error, "The code could not be looked up. Try again."), loading: false });
    }
  }

  function corrected(codes: BarcodeLookupItem[], done: string) {
    latest.current += 1;
    setState((current) => ({ code: current?.code ?? codes[0]?.gtin ?? "", codes, error: null, loading: false }));
    setMessage(done);
    setVersion((value) => value + 1);
  }

  return (
    <section aria-labelledby="barcodes-heading" className="space-y-8">
      <div ref={topRef}>
        <h2 id="barcodes-heading" className="text-lg font-semibold">
          Barcodes
        </h2>
        <p className="text-sm text-muted-foreground">Which polishes a scan can find, and what to do when it finds the wrong one.</p>
      </div>
      <CodeLookup state={state} message={message} onLookup={(code) => void lookup(code)} onCorrected={corrected} />
      <LearnedSection
        version={version}
        onDecided={() => {
          setVersion((value) => value + 1);
          // The code shown above may be the one that was shared.
          if (state?.codes) void lookup(state.code);
        }}
        onOpenCode={(gtin) => {
          void lookup(gtin);
          bringIntoView(topRef.current);
        }}
      />
      <CoverageSection version={version} />
    </section>
  );
}
