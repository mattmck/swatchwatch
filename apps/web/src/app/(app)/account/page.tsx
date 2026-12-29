"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ACCOUNT_DELETE_IDENTITY_NOTE } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CollectionExportButtons, EXPORT_CONTENTS_NOTE } from "@/components/collection-export-menu";
import { DeleteAccountDialog } from "@/components/delete-account-dialog";
import { NameForm } from "@/components/name-form";
import { useAuth, useDevAuth } from "@/hooks/use-auth";
import { getAccountProfile } from "@/lib/account-api";
import { backSteps } from "@/lib/back-step";
import { clearLocalAccountData } from "@/lib/account-deletion";
import { accountProfileStore } from "@/lib/account-profile-store";
import { deleteAccount } from "@/lib/api";
import { signingOut } from "@/lib/signing-out";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { useUserFeatures } from "@/lib/use-user-features";

const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";

/**
 * `/account` (#539, #701): the signed-in user's name (editable) and email, the export of their
 * polishes, and "Delete account".
 */
export default function AccountPage() {
  return IS_DEV_BYPASS ? <DevAccountPage /> : <B2CAccountPage />;
}

function DevAccountPage() {
  const { user } = useDevAuth();
  const router = useRouter();
  // No sign-in session to end under dev bypass: go straight to the landing page.
  return <AccountView email={user?.email} isAdmin={false} onSignOut={() => router.replace("/")} />;
}

function B2CAccountPage() {
  const { user, isAdmin, logout } = useAuth();
  return <AccountView email={user?.email} isAdmin={isAdmin} onSignOut={logout} />;
}

function AccountView({
  email,
  isAdmin,
  onSignOut,
}: {
  email?: string;
  isAdmin: boolean;
  /** Ends the session and returns to the landing page. */
  onSignOut: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const { storagePlaces } = useUserFeatures();

  if (deleted) {
    return (
      <div className="space-y-2" role="status">
        <h1 className="heading-page">Your account was deleted</h1>
        <p className="text-muted-foreground">Signing you out…</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="heading-page">Account</h1>
        <p className="text-muted-foreground">Your profile and your data.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Your email comes from your sign-in. You can change your name.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ProfileName />
          <dl className="grid gap-1 text-sm">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="min-w-0 break-words font-medium">{email || "Not provided"}</dd>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Export your polishes</CardTitle>
          <CardDescription>{EXPORT_CONTENTS_NOTE}</CardDescription>
        </CardHeader>
        <CardContent>
          <CollectionExportButtons />
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Permanently deletes your collection, wishlist, {storagePlaces && "the places you keep them in, "}mani log, photos,
            saved looks and shared links. It cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{ACCOUNT_DELETE_IDENTITY_NOTE}</p>
          {isAdmin && (
            <p className="text-sm" role="note">
              Admin accounts cannot be deleted here. Remove the admin role first.
            </p>
          )}
          <Button type="button" variant="destructive" disabled={isAdmin} onClick={() => setConfirming(true)}>
            Delete account
          </Button>
        </CardContent>
      </Card>

      <DeleteAccountDialog
        open={confirming}
        onOpenChange={setConfirming}
        onDelete={async () => {
          await deleteAccount();
        }}
        onDeleted={() => {
          setConfirming(false);
          setDeleted(true);
          // Nothing of the deleted account stays in this browser (a look waiting to upload would
          // otherwise land in a new account started with the same sign-in).
          clearLocalAccountData(safeLocalStorage());
          signingOut.start("Your account was deleted. Signing you out…");
          // Not in the same moment as the dialog closes: its step back in the history would call the way to
          // the sign-out page off, and leave the user here with the session still open.
          backSteps.whenClosed(onSignOut);
        }}
      />
    </div>
  );
}

/** The stored name, editable once it has loaded, so an unread name is never overwritten. */
function ProfileName() {
  const [initial, setInitial] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getAccountProfile()
      .then((profile) => {
        if (!cancelled) setInitial(profile.displayName ?? "");
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (failed) {
    const retry = () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    };
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">
          We couldn&apos;t load your name. Check your connection, then try again.
        </p>
        <Button type="button" variant="outline" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }
  if (initial === null) {
    return <p className="text-sm text-muted-foreground">Loading your name…</p>;
  }
  return (
    <NameForm
      initialName={initial}
      submitLabel="Save"
      onSaved={(profile) => {
        accountProfileStore.set(profile);
        toast.success("Name saved");
      }}
    />
  );
}
