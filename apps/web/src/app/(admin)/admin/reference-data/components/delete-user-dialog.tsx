"use client";

import { useId, useState } from "react";
import { ACCOUNT_DELETE_CONFIRMATION, isDeleteConfirmationTyped, type AdminUserListItem } from "swatchwatch-shared";
import { deleteAdminUser } from "@/lib/api";
import {
  adminDeleteErrorMessage,
  deleteAccountSummary,
  isAlreadyDeleted,
  needsStaleAdminRoleWord,
} from "@/lib/admin-user-delete";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface DeleteUserDialogProps {
  /** The account to delete; null keeps the dialog closed. */
  user: AdminUserListItem | null;
  /** When the account was last seen, already formatted. */
  lastSeen: string;
  onClose: () => void;
  /** The account is gone: the API deleted it now, or had no such account any more. */
  onDeleted: (user: AdminUserListItem) => void;
}

/**
 * The confirmation in front of `DELETE /api/users-admin/{id}` (#1214): an admin deletes another
 * person's account and data. It shows who the account belongs to and how much goes with it, says
 * that it cannot be undone, and sends nothing until the confirmation word is typed. An account whose
 * stored role is still `admin` also needs the admin's word that the role is out of date. The dialog
 * cannot be closed while the request is in flight.
 */
export function DeleteUserDialog({ user, lastSeen, onClose, onDeleted }: DeleteUserDialogProps) {
  const [typed, setTyped] = useState("");
  const [roleIsStale, setRoleIsStale] = useState(false);
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();
  const staleId = useId();
  const errorId = useId();

  const needsRoleWord = user !== null && needsStaleAdminRoleWord(user);
  const canDelete = user !== null && isDeleteConfirmationTyped(typed) && (!needsRoleWord || roleIsStale) && !deleting;
  const summary = user ? deleteAccountSummary(user) : null;

  function close() {
    if (deleting) return;
    setTyped("");
    setRoleIsStale(false);
    setNote("");
    setError(null);
    onClose();
  }

  async function submit() {
    if (!user || !canDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAdminUser(user.userId, { staleAdminRole: needsRoleWord && roleIsStale, note: note.trim() });
    } catch (err) {
      if (!isAlreadyDeleted(err)) {
        setError(adminDeleteErrorMessage(err));
        setDeleting(false);
        return;
      }
    }
    setDeleting(false);
    setTyped("");
    setRoleIsStale(false);
    setNote("");
    onDeleted(user);
  }

  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => !open && close()}
      onBack={() => {
        close();
        return !deleting;
      }}
    >
      {user && summary && (
        <DialogContent className="sm:max-w-md" showCloseButton={!deleting} data-testid="delete-user-dialog">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>Delete this account?</DialogTitle>
              <DialogDescription>
                This permanently deletes the account and everything in it. It cannot be undone.
              </DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border p-3 text-sm">
              <dt className="text-muted-foreground">Name</dt>
              <dd className="break-words font-medium">{summary.name}</dd>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{summary.email}</dd>
              <dt className="text-muted-foreground">User</dt>
              <dd className="break-all">
                {summary.id}{" "}
                {user.role === "admin" && <Badge variant="outline">admin</Badge>}{" "}
                {user.state === "suspended" && <Badge variant="destructive">Suspended</Badge>}
              </dd>
              <dt className="text-muted-foreground">Collection</dt>
              <dd>{summary.collection}</dd>
              <dt className="text-muted-foreground">Last seen</dt>
              <dd>{lastSeen}</dd>
            </dl>

            <p className="text-sm text-muted-foreground">
              Their collection and wishlist, mani log, photos, saved looks and share links go with the account. Their
              sign-in is not deleted here: that is done in the Entra admin center. Someone who can still sign in can
              start a new, empty account while their address is on the invite list.
            </p>

            {needsRoleWord && (
              <div className="flex items-start gap-3 rounded-md border p-3 text-sm">
                <Checkbox
                  id={staleId}
                  className="mt-0.5"
                  checked={roleIsStale}
                  disabled={deleting}
                  onCheckedChange={(checked) => setRoleIsStale(checked === true)}
                />
                <label htmlFor={staleId}>
                  This account’s Entra user is deleted, or no longer has the admin role.
                  <span className="mt-1 block text-muted-foreground">
                    The role shown here is the one from their last sign-in. SwatchWatch can’t ask Entra, so check there
                    first.
                  </span>
                </label>
              </div>
            )}

            <div className="space-y-2">
              <label htmlFor={noteId} className="text-sm font-medium">
                Audit note (optional)
              </label>
              <Input
                id={noteId}
                value={note}
                maxLength={500}
                placeholder="Why? Kept in the audit log, so leave names out."
                disabled={deleting}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor={inputId} className="text-sm font-medium">
                Type {ACCOUNT_DELETE_CONFIRMATION} to confirm
              </label>
              <Input
                id={inputId}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                disabled={deleting}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              />
            </div>

            {error && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={deleting}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={!canDelete}>
                {deleting ? "Deleting…" : "Delete account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
