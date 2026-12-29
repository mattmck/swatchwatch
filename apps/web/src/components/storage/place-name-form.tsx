"use client";

import { useId, useState, type FormEvent } from "react";
import { parseStoragePlaceName, placeNameCount } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadErrorMessage } from "@/lib/offline";
import { cn } from "@/lib/utils";

/**
 * The name of a new or renamed place, with what is wrong with it said under the field. `onSubmit` gets the name as
 * it will be stored; what it rejects with is shown here, and the text stays.
 */
export function PlaceNameForm({
  initial = "",
  submitLabel,
  savingLabel = "Saving…",
  onSubmit,
  onCancel,
  onSaving,
}: {
  initial?: string;
  submitLabel: string;
  savingLabel?: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel?: () => void;
  /** For what it is in, which must not close meanwhile: nobody would hear that it failed. */
  onSaving?: (saving: boolean) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const count = placeNameCount(value);

  async function submit(event: FormEvent) {
    event.preventDefault();
    // It may be inside another form's page, which must not be sent too.
    event.stopPropagation();
    if (saving) return;
    const parsed = parseStoragePlaceName(value);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setSaving(true);
    onSaving?.(true);
    setError(null);
    try {
      await onSubmit(parsed.name);
      onSaving?.(false);
    } catch (failure) {
      onSaving?.(false);
      setError(loadErrorMessage(failure, "That could not be saved. Try again."));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-2" noValidate>
      <label htmlFor={id} className="text-sm font-medium">
        Name
      </label>
      <Input
        id={id}
        value={value}
        autoFocus
        autoComplete="off"
        enterKeyHint="done"
        placeholder="Bin 1, top drawer, in my bag…"
        aria-invalid={error !== null || count?.over === true}
        aria-describedby={error ? `${id}-error` : count ? `${id}-count` : undefined}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
      />
      {/* The error says the same limit. Always there, so that going over it is heard. */}
      <p id={`${id}-count`} aria-live={count?.over ? "polite" : "off"} className={cn("text-xs tabular-nums empty:hidden", count?.over ? "text-destructive" : "text-muted-foreground")}>
        {!error && count?.text}
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={saving}>
          {saving ? savingLabel : submitLabel}
        </Button>
      </div>
    </form>
  );
}
