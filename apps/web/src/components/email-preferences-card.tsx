"use client";

import { useId, useState } from "react";
import { EMAIL_WORDING_VERSION, type AccountProfile, type EmailPreferences } from "swatchwatch-shared";
import { bothChoices, ImportantEmails } from "@/components/email-choice";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { saveAccount } from "@/lib/account-api";

/**
 * Did the API store it? With email switched off since the page loaded, the answer leaves the choices
 * out: a no was still applied, a yes was not.
 */
function wasStored(asked: EmailPreferences, answered: EmailPreferences | null | undefined): boolean {
  if (answered === undefined) return !asked.welcome && !asked.newsletter;
  return answered?.welcome === asked.welcome && answered.newsletter === asked.newsletter;
}

/** "Emails" on `/account` (#1081): one switch for both optional kinds, on while either is, so it can always turn both off. */
export function EmailPreferencesCard({
  address,
  preferences,
  onSaved,
}: {
  address: string;
  /** Null: no choice was made yet, which sends nothing. */
  preferences: EmailPreferences | null;
  onSaved: (profile: AccountProfile) => void;
}) {
  const id = useId();
  const [on, setOn] = useState(Boolean(preferences?.welcome || preferences?.newsletter));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const change = async (next: boolean) => {
    if (saving) return;
    setOn(next);
    setSaving(true);
    setFailed(false);
    try {
      const asked = bothChoices(next);
      const saved = await saveAccount({
        emailPreferences: asked,
        emailChoiceSource: "account_page",
        emailWordingVersion: EMAIL_WORDING_VERSION,
      });
      if (!wasStored(asked, saved.emailPreferences)) throw new Error("The choice was not stored");
      onSaved(saved);
    } catch {
      setOn(!next);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Emails</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <ImportantEmails address={address} />
        <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium">
          Tips and news
          {/* Not `disabled`, which would drop the keyboard focus at every change. */}
          <Switch
            id={id}
            checked={on}
            onCheckedChange={change}
            aria-disabled={saving}
            aria-describedby={failed ? `${id}-error` : undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          />
        </label>
        {failed && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            We couldn&apos;t save your choice. Your connection may be down. Wait a moment, then try again.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
