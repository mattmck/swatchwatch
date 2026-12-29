"use client";

import { useId } from "react";
import type { EmailPreferences } from "swatchwatch-shared";
import { Checkbox } from "@/components/ui/checkbox";

/** Stored as two choices so that they can be asked apart later; today one box sets both (#1081). */
export function bothChoices(on: boolean): EmailPreferences {
  return { welcome: on, newsletter: on };
}

/** Where emails go, and the ones that always come. Changed words need a new `EMAIL_WORDING_VERSION`. */
export function ImportantEmails({ address }: { address: string }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Emails go to <span className="font-medium break-words text-foreground">{address}</span>
      </p>
      <div>
        <p className="font-medium">Important emails</p>
        <p className="text-muted-foreground">About your account, security, or changes to the service. Always on.</p>
      </div>
    </div>
  );
}

/** The question about email, on every screen that asks it before the app opens. */
export function EmailChoice({
  address,
  checked,
  saving,
  onCheckedChange,
}: {
  address: string;
  checked: boolean;
  /** What was sent is on its way: the tick stays as it is. */
  saving: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1 text-sm">
      <ImportantEmails address={address} />
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 pt-2 font-medium">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(next) => {
            if (!saving) onCheckedChange(next === true);
          }}
          aria-disabled={saving}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-describedby={`${id}-about`}
        />
        Send me tips and news
      </label>
      <p id={`${id}-about`} className="-mt-1.5 pl-8 text-muted-foreground">
        A welcome email, then occasional updates. Unsubscribe any time.
      </p>
    </div>
  );
}
