"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DISPLAY_NAME_MAX_LENGTH, normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { saveDisplayName } from "@/lib/account-api";

/** Why `normalizeDisplayName` refused what was typed, as something to do about it (#934). */
function refusedNameMessage(typed: string): string {
  const name = typed.trim();
  if (!name) return "Enter your name.";
  if (/^\S+@\S+$/.test(name)) return "Enter a name, not an email address.";
  if (!/[\p{L}\p{N}]/u.test(name)) return "That can't be used as a name. Use at least one letter or number.";
  return "That can't be used as a name. Try another one.";
}

const NOT_SAVED = "We couldn't save your name. Your connection may be down. Wait a moment, then try again.";

/** The one field that sets the account's name: when it is started, on the first-run screen and on `/account`. */
export function NameForm({
  initialName = "",
  submitLabel,
  savingLabel = "Saving…",
  save = saveDisplayName,
  failedMessage = NOT_SAVED,
  onChange,
  onSaved,
  children,
}: {
  initialName?: string;
  submitLabel: string;
  savingLabel?: string;
  /** What submitting does with the name. Default: stores it on the account. */
  save?: (name: string) => Promise<AccountProfile>;
  /** Shown when the server could not be reached or failed. */
  failedMessage?: string;
  /** Each change to the field, before anything is saved. */
  onChange?: (name: string) => void;
  onSaved: (profile: AccountProfile) => void;
  /** More to fill in, between the field and the button. */
  children?: ReactNode;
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
    if (!tidied) return fail(refusedNameMessage(name));
    setError(null);
    setSaving(true);
    try {
      const profile = await save(tidied);
      setName(tidied);
      onSaved(profile);
    } catch (error) {
      // A refusal carries the server's own reason; anything else is a failed connection or server.
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
      fail(refused ? error.message : failedMessage);
    } finally {
      setSaving(false);
    }
  };

  const button = (
    <Button type="submit" disabled={saving}>
      {saving ? savingLabel : submitLabel}
    </Button>
  );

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
          onChange={(event) => {
            setName(event.target.value);
            onChange?.(event.target.value);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {!children && button}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {children && (
        <div className="flex flex-col gap-5 pt-3">
          {children}
          {button}
        </div>
      )}
    </form>
  );
}
