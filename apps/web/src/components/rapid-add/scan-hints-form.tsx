"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ScanHints } from "@/hooks/rapid-add/use-bottle-scan";
import type { buildFinishOptions } from "@/lib/finish-options";
import { HINT_MAX_CHARS } from "@/lib/rapid-add-flow";

export interface ScanHintsFormProps {
  hints: ScanHints;
  finishOptions: ReturnType<typeof buildFinishOptions>;
  /** The scan has started: hints were sent with it, so they cannot change now. */
  locked: boolean;
  onChange: (change: Partial<ScanHints>) => void;
}

/** "Know the name? Add hints": brand, shade, finish and collection, sent when a scan starts. */
export function ScanHintsForm({ hints, finishOptions, locked, onChange }: ScanHintsFormProps) {
  return (
    <details className="group rounded-2xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold pointer-coarse:-my-2.5 pointer-coarse:py-2.5">Know the name? Add hints</summary>
      <div className="mt-3 space-y-3">
        <p className="text-sm text-muted-foreground">
          {locked
            ? "Hints were sent when this scan started, so they can't be changed during it."
            : "Brand and shade help when the label is hard to read. With hints alone, Find match works without a photo."}
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Input
            aria-label="Brand hint"
            value={hints.brand}
            disabled={locked}
            maxLength={HINT_MAX_CHARS}
            onChange={(e) => onChange({ brand: e.target.value })}
            placeholder="Brand (e.g. OPI)"
          />
          <Input
            aria-label="Shade hint"
            value={hints.shadeName}
            disabled={locked}
            maxLength={HINT_MAX_CHARS}
            onChange={(e) => onChange({ shadeName: e.target.value })}
            placeholder="Shade (e.g. Big Apple Red)"
          />
          <Select value={hints.finish} onValueChange={(finish) => onChange({ finish })} disabled={locked}>
            <SelectTrigger aria-label="Finish hint">
              <SelectValue placeholder="Optional finish hint" />
            </SelectTrigger>
            <SelectContent>
              {finishOptions.map((finish) => (
                <SelectItem key={finish.value} value={finish.value}>
                  {finish.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label="Collection hint"
            value={hints.collection}
            disabled={locked}
            maxLength={HINT_MAX_CHARS}
            onChange={(e) => onChange({ collection: e.target.value })}
            placeholder="Collection (optional)"
          />
        </div>
      </div>
    </details>
  );
}
