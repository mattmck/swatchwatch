"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { AuthLoading } from "@/components/auth-loading";
import { NameForm } from "@/components/name-form";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth } from "@/hooks/use-auth";
import { safeSessionStorage } from "@/lib/add-guard";
import { getAccountProfile, saveDisplayName, startAccount } from "@/lib/account-api";
import { clearLocalAccountData } from "@/lib/account-deletion";
import { checkAccount, markAccountReady, onNoAccount, readAccountReady, type AccountGate as Gate } from "@/lib/account-gate";
import { accountProfileStore } from "@/lib/account-profile-store";
import { isAuthOffline } from "@/lib/auth-token";
import { configuredContactEmail } from "@/lib/legal";
import { clearNameDraft, readNameDraft, writeNameDraft } from "@/lib/name-draft";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

/**
 * Between signing in and the app (#701): an account that cannot be used says why, and one without
 * a name is asked for it on a screen with no way past. An account that has been through before
 * sees the app straight away while it is checked again. A sign-in without an account (new, or
 * deleted here or on another device) is asked whether to start one; nothing else creates it. An
 * open page comes back here as soon as any API call answers that the account is gone.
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
  const [gate, setGate] = useState<Gate | null>(readyBefore ? { state: "ready", profile: null } : null);
  const [attempt, setAttempt] = useState(0);
  // This page has shown the app, so an account that is missing now was deleted.
  const usedHere = useRef(readyBefore);
  const { logout } = useAuth();

  const apply = useCallback(
    (next: Gate) => {
      setGate(next);
      if (next.state === "ready") usedHere.current = true;
      // A look still waiting to upload must not land in the next account.
      if (next.state === "no-account" && next.deleted) clearLocalAccountData(safeLocalStorage());
      if (next.state === "ready" && next.profile) {
        accountProfileStore.set(next.profile);
        if (next.profile.displayName) markAccountReady(safeLocalStorage(), accountId, true);
      } else if (next.state !== "ready" && next.state !== "unreachable") {
        markAccountReady(safeLocalStorage(), accountId, false);
      }
    },
    [accountId],
  );

  useEffect(() => {
    let cancelled = false;
    // Startup has just waited for the sign-in host in vain: say so now, not after the same wait again.
    const load =
      attempt === 0 && !readyBefore && isAuthOffline()
        ? () => Promise.reject(new TypeError("Failed to fetch"))
        : getAccountProfile;
    checkAccount({ load, save: saveDisplayName, tokenName, readyBefore: usedHere.current }).then((next) => {
      if (!cancelled) apply(next);
    });
    return () => {
      cancelled = true;
    };
  }, [apply, attempt, readyBefore, tokenName]);

  const open = gate?.state === "ready" || gate?.state === "needs-name";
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

  if (gate.state === "no-account") {
    const { deleted } = gate;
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
          save={startAccount}
          onChange={(name) => writeNameDraft(safeSessionStorage(), accountId, name)}
          onSaved={onStarted}
        />
        <Button variant="link" onClick={logout}>
          Sign out
        </Button>
      </Screen>
    );
  }
  if (gate.state === "needs-name") {
    return (
      <Screen title="What should we call you?" body="Your name is shown on your account. You can change it later.">
        <NameForm
          initialName={readNameDraft(safeSessionStorage(), accountId)}
          submitLabel="Continue"
          onChange={(name) => writeNameDraft(safeSessionStorage(), accountId, name)}
          onSaved={(profile) => {
            clearNameDraft(safeSessionStorage());
            apply({ state: "ready", profile });
          }}
        />
        <Button variant="link" onClick={logout}>
          Sign out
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
