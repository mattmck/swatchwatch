"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { EMAIL_WORDING_VERSION, normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { AuthLoading } from "@/components/auth-loading";
import { bothChoices, EmailChoice } from "@/components/email-choice";
import { NameForm } from "@/components/name-form";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth } from "@/hooks/use-auth";
import { safeSessionStorage } from "@/lib/add-guard";
import { getAccountProfile, saveAccount, saveDisplayName, startAccount } from "@/lib/account-api";
import { clearLocalAccountData } from "@/lib/account-deletion";
import {
  checkAccount,
  emailChoiceIsDue,
  markAccountReady,
  markEmailChoiceDue,
  onNoAccount,
  readAccountReady,
  readEmailChoiceDue,
  type AccountGate as Gate,
} from "@/lib/account-gate";
import { accountProfileStore } from "@/lib/account-profile-store";
import { isAuthOffline } from "@/lib/auth-token";
import { configuredContactEmail } from "@/lib/legal";
import {
  clearNameDraft,
  readNameDraft,
  readWantsEmailDraft,
  writeNameDraft,
  writeWantsEmailDraft,
} from "@/lib/name-draft";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

/**
 * Between signing in and the app (#701): an account that cannot be used says why, and one without
 * a name is asked for it on a screen with no way past. An account that has been through before
 * sees the app straight away while it is checked again. A sign-in without an account (new, or
 * deleted here or on another device) is asked whether to start one; nothing else creates it. An
 * open page comes back here as soon as any API call answers that the account is gone.
 *
 * While site email is on, an account that was never asked about it is asked here too (#1081), on the
 * same screen as the name. Someone already using the app is not interrupted: it is noted, and their
 * next visit waits for the check instead of opening the app first.
 */
export function AccountGate({
  accountId,
  tokenName,
  children,
}: {
  accountId: string;
  tokenName: string | undefined;
  children: ReactNode;
}) {
  const [readyBefore] = useState(() => readAccountReady(safeLocalStorage(), accountId));
  const [opensAtOnce] = useState(() => readyBefore && !readEmailChoiceDue(safeLocalStorage(), accountId));
  const [gate, setGate] = useState<Gate | null>(opensAtOnce ? { state: "ready", profile: null } : null);
  const [attempt, setAttempt] = useState(0);
  // This page has shown the app, so an account that is missing now was deleted.
  const usedHere = useRef(readyBefore);
  // The app has been on screen since this page was loaded.
  const appShown = useRef(opensAtOnce);
  // Kept here, so that a changed tick outlives a failed save and a second check.
  const [wantsEmail, setWantsEmail] = useState(() => readWantsEmailDraft(safeSessionStorage(), accountId));
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { logout, user } = useAuth();

  const apply = useCallback(
    (next: Gate) => {
      setGate(next);
      if (next.state === "ready") {
        usedHere.current = true;
        appShown.current = true;
      }
      // A look still waiting to upload must not land in the next account.
      if ((next.state === "no-account" || next.state === "not-invited") && next.deleted) clearLocalAccountData(safeLocalStorage());
      if (next.state === "ready" && next.profile) {
        accountProfileStore.set(next.profile);
        if (next.profile.displayName) markAccountReady(safeLocalStorage(), accountId, true);
      }
      if ((next.state === "ready" || next.state === "needs-setup") && next.profile) {
        markEmailChoiceDue(safeLocalStorage(), accountId, emailChoiceIsDue(next.profile));
      }
      // An account that has a name to show, stored or from the sign-in, is as usable as before.
      const stillUsable =
        next.state === "ready" ||
        next.state === "unreachable" ||
        (next.state === "needs-setup" && next.name !== "");
      if (!stillUsable) {
        markAccountReady(safeLocalStorage(), accountId, false);
      }
    },
    [accountId],
  );

  useEffect(() => {
    let cancelled = false;
    // Only this visit waits. The answer sets it again while the question is still open.
    if (!opensAtOnce) markEmailChoiceDue(safeLocalStorage(), accountId, false);
    // Startup has just waited for the sign-in host in vain: say so now, not after the same wait again.
    const load =
      attempt === 0 && !opensAtOnce && isAuthOffline()
        ? () => Promise.reject(new TypeError("Failed to fetch"))
        : getAccountProfile;
    checkAccount({
      load,
      save: saveDisplayName,
      tokenName,
      readyBefore: usedHere.current,
      askEmailNow: !appShown.current,
    }).then((next) => {
      if (!cancelled) apply(next);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, apply, attempt, opensAtOnce, tokenName]);

  const open = gate?.state === "ready" || gate?.state === "needs-setup";
  useEffect(() => {
    // Checked again, not believed: a late answer can be from before the account was started.
    if (open) return onNoAccount(() => setAttempt((n) => n + 1));
  }, [open]);

  if (!gate) return <AuthLoading />;
  if (gate.state === "ready") return <>{children}</>;

  const retry = () => {
    setGate(null);
    setAttempt((n) => n + 1);
  };
  const signOut = (
    <Button variant="outline" size="lg" onClick={logout}>
      Sign out
    </Button>
  );
  const contact = configuredContactEmail();
  const emailChoice = (address: string | null) =>
    address && (
      <EmailChoice
        address={address}
        checked={wantsEmail}
        saving={saving}
        onCheckedChange={(wants) => {
          setWantsEmail(wants);
          writeWantsEmailDraft(safeSessionStorage(), accountId, wants);
        }}
      />
    );
  const whileSaving = async (request: Promise<AccountProfile>) => {
    setSaving(true);
    try {
      return await request;
    } finally {
      setSaving(false);
    }
  };
  /** What goes with the name: nothing when email was not asked about. */
  const chosen = (address: string | null) =>
    address ? { emailPreferences: bothChoices(wantsEmail), emailWordingVersion: EMAIL_WORDING_VERSION } : {};

  if (gate.state === "no-account") {
    const { deleted, emailChoiceFor } = gate;
    const onStarted = (profile: AccountProfile) => {
      clearNameDraft(safeSessionStorage());
      // The page still holds the deleted account's screens and ids: start again without them.
      if (deleted) window.location.assign(postSignInStartPage());
      else apply({ state: "ready", profile });
    };
    return (
      <Screen
        title={deleted ? "Your account was deleted" : "Set up your account"}
        body={
          deleted
            ? "Everything in it is gone. You can start a new, empty account with the same sign-in."
            : "There is no SwatchWatch account for this sign-in. Enter your name to start one. You can change it later."
        }
      >
        <NameForm
          initialName={readNameDraft(safeSessionStorage(), accountId) || (normalizeDisplayName(tokenName) ?? "")}
          submitLabel={deleted ? "Start a new account" : "Start my account"}
          savingLabel="Starting…"
          failedMessage="We couldn't start your account. Your connection may be down. Wait a moment, then try again."
          save={(displayName) => whileSaving(startAccount({ displayName, ...chosen(emailChoiceFor) }))}
          onChange={(name) => writeNameDraft(safeSessionStorage(), accountId, name)}
          onSaved={onStarted}
        >
          {emailChoice(emailChoiceFor)}
        </NameForm>
        <Button variant="link" onClick={logout}>
          Sign out
        </Button>
      </Screen>
    );
  }
  if (gate.state === "needs-setup") {
    const { name, email, profile } = gate;
    const save = async (displayName: string) => {
      try {
        return await whileSaving(
          saveAccount({
            displayName,
            ...chosen(email),
            ...(email ? { emailChoiceSource: "first_sign_in" as const } : {}),
          }),
        );
      } catch (error) {
        setSaveFailed(true);
        throw error;
      }
    };
    return (
      <Screen
        title={profile.displayName ? "Your emails" : "What should we call you?"}
        body={
          profile.displayName
            ? "Check your name and choose which emails you get. You can change both later."
            : "Your name is shown on your account. You can change it later."
        }
      >
        <NameForm
          initialName={readNameDraft(safeSessionStorage(), accountId) || name}
          submitLabel="Continue"
          save={save}
          failedMessage={
            email ? "We couldn't save this. Your connection may be down. Wait a moment, then try again." : undefined
          }
          onChange={(typed) => writeNameDraft(safeSessionStorage(), accountId, typed)}
          onSaved={(saved) => {
            clearNameDraft(safeSessionStorage());
            apply({ state: "ready", profile: saved });
          }}
        >
          {emailChoice(email)}
        </NameForm>
        {saveFailed && name && (
          <Button variant="outline" onClick={() => apply({ state: "ready", profile })}>
            Not now
          </Button>
        )}
        <Button variant="link" onClick={logout}>
          Sign out
        </Button>
      </Screen>
    );
  }
  if (gate.state === "not-invited") {
    return (
      <Screen
        title={gate.deleted ? "Your account was deleted" : "SwatchWatch is in an invited beta"}
        body={
          gate.deleted
            ? "Everything in it is gone. To start a new one, ask the person who invited you for a new invitation."
            : `${user?.email ?? "The address you signed in with"} is not on the invite list.`
        }
      >
        {!gate.deleted && (
          <p className="mb-3 text-balance text-muted-foreground">
            If you were invited, sign out, then use the email address your invitation was sent to.
          </p>
        )}
        {contact && (
          <p className="text-sm">
            <a className="underline underline-offset-4" href={`mailto:${contact}`}>
              {contact}
            </a>
          </p>
        )}
        <Button size="lg" onClick={logout}>
          Sign out
        </Button>
        <Button variant="link" onClick={retry}>
          Check again
        </Button>
      </Screen>
    );
  }
  if (gate.state === "suspended") {
    return (
      <Screen title="This account is suspended" body="You can't use SwatchWatch with it for now. Contact the person who invited you.">
        {contact && (
          <p className="text-sm">
            <a className="underline underline-offset-4" href={`mailto:${contact}`}>
              {contact}
            </a>
          </p>
        )}
        {signOut}
      </Screen>
    );
  }
  return (
    <Screen
      title={gate.state === "rejected" ? "We couldn't open your account" : "We couldn't reach SwatchWatch"}
      body={
        gate.state === "rejected"
          ? "Your sign-in wasn't accepted. Sign out, then sign in again. If it keeps happening, contact the person who invited you."
          : "Your connection may be down, or our server may still be starting. Wait a moment, then try again."
      }
    >
      <Button size="lg" onClick={retry}>
        Try again
      </Button>
      {signOut}
    </Screen>
  );
}

function Screen({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-md flex-col items-stretch gap-3 text-center">
        <h1 className="heading-page text-balance">{title}</h1>
        <p className="mb-3 text-balance text-muted-foreground">{body}</p>
        {children}
      </div>
    </main>
  );
}
