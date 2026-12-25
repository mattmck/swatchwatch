"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { DISPLAY_NAME_MAX_LENGTH, normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { saveDisplayName } from "@/lib/account-api";

const INVALID = `Enter your name, up to ${DISPLAY_NAME_MAX_LENGTH} characters.`;
const NOT_SAVED = "We couldn't save your name. Check your connection, then try again.";

/** The one field that sets the account's name: on the first-run screen and on `/account`. */
export function NameForm({
  initialName = "",
  submitLabel,
  onSaved,
}: {
  initialName?: string;
  submitLabel: string;
  onSaved: (profile: AccountProfile) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (message: string) => {
    setError(message);
    input.current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const tidied = normalizeDisplayName(name);
    if (!tidied) return fail(INVALID);
    setError(null);
    setSaving(true);
    try {
      const profile = await saveDisplayName(tidied);
      setName(tidied);
      onSaved(profile);
    } catch (error) {
      // A refusal carries the server's own reason; anything else is a failed connection or server.
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
      fail(refused ? error.message : NOT_SAVED);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-2 text-left">
      <label htmlFor={id} className="text-sm font-medium">
        Your name
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          ref={input}
          id={id}
          name="name"
          autoComplete="name"
          spellCheck={false}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <Button type="submit" variant="brand" disabled={saving}>
          {saving ? "Saving…" : submitLabel}
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
