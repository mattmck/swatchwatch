"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ACCOUNT_DELETE_IDENTITY_NOTE } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DeleteAccountDialog } from "@/components/delete-account-dialog";
import { useAuth, useDevAuth } from "@/hooks/use-auth";
import { clearLocalAccountData } from "@/lib/account-deletion";
import { deleteAccount } from "@/lib/api";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";

/**
 * `/account` (#539): the signed-in user's name and email, and "Delete account". Not linked from
 * the navigation yet (the account menu is a later task); reached by URL.
 */
export default function AccountPage() {
  return IS_DEV_BYPASS ? <DevAccountPage /> : <B2CAccountPage />;
}

function DevAccountPage() {
  const { user } = useDevAuth();
  const router = useRouter();
  // No sign-in session to end under dev bypass: go straight to the landing page.
  return <AccountView name={user?.name ?? "Dev"} email={user?.email} isAdmin={false} onSignOut={() => router.replace("/")} />;
}

function B2CAccountPage() {
  const { user, isAdmin, logout } = useAuth();
  return <AccountView name={user?.name ?? ""} email={user?.email} isAdmin={isAdmin} onSignOut={logout} />;
}

function AccountView({
  name,
  email,
  isAdmin,
  onSignOut,
}: {
  name: string;
  email?: string;
  isAdmin: boolean;
  /** Ends the session and returns to the landing page. */
  onSignOut: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);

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
          <CardDescription>Your name and email come from your sign-in.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-[6rem_1fr]">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="min-w-0 break-words font-medium">{name || "Not provided"}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="min-w-0 break-words font-medium">{email || "Not provided"}</dd>
          </dl>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Permanently deletes your collection, wishlist, mani log, photos, saved looks and shared links. It
            cannot be undone.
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
          // otherwise land in the new, empty account the next time the app is used).
          clearLocalAccountData(safeLocalStorage());
          onSignOut();
        }}
      />
    </div>
  );
}
