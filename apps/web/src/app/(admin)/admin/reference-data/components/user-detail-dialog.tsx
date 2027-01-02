"use client";

import { useEffect, useState } from "react";
import type {
  AdminAuditEvent,
  AdminUserDetailResponse,
  AdminUserListItem,
  AdminUserUpdateRequest,
} from "swatchwatch-shared";
import { toast } from "sonner";
import { deleteBlockedReason } from "@/lib/admin-user-delete";
import { getAdminUser, updateAdminUser } from "@/lib/api";
import { configuredEntraTenantId, entraUserAdminUrl, passwordResetInstructions } from "@/lib/entra-admin-links";
import { useConfirm } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DeleteUserDialog } from "./delete-user-dialog";

/** Editable fields of the detail form. */
export interface UserEditForm {
  handle: string;
  suspended: boolean;
  suspendedReason: string;
  note: string;
}

export function toUserEditForm(detail: AdminUserDetailResponse): UserEditForm {
  return {
    handle: detail.user.handle ?? "",
    suspended: detail.user.state === "suspended",
    suspendedReason: detail.suspendedReason ?? "",
    note: "",
  };
}

/**
 * Build the `PATCH /api/users-admin/{id}` body from the form, sending only changed fields.
 *
 * @param detail The loaded user (the "before" state).
 * @param form Current form values.
 * @returns The request body, or `null` when nothing changed.
 */
export function buildUserUpdateRequest(
  detail: AdminUserDetailResponse,
  form: UserEditForm
): AdminUserUpdateRequest | null {
  const before = toUserEditForm(detail);
  const request: AdminUserUpdateRequest = {};
  const handle = form.handle.trim();
  const reason = form.suspendedReason.trim();

  if (handle && handle !== before.handle) request.handle = handle;
  if (form.suspended !== before.suspended) {
    request.suspended = form.suspended;
    if (form.suspended && reason) request.suspendedReason = reason;
  } else if (form.suspended && reason !== before.suspendedReason) {
    request.suspendedReason = reason || null;
  }

  if (Object.keys(request).length === 0) return null;
  if (form.note.trim()) request.note = form.note.trim();
  return request;
}

const ACTION_LABELS: Record<AdminAuditEvent["action"], string> = {
  "user.update": "Updated",
  "user.suspend": "Suspended",
  "user.unsuspend": "Reactivated",
  "user.merge": "Merged account into this one",
  // The account is gone once this is written (#1214), so its own history never shows it.
  "user.delete": "Deleted the account",
  // Shade actions (#321) have no target user, so they never appear in a user's history.
  "shade.vendor_hex_promote": "Promoted a hex label to a vendor hex",
  "shade.vendor_hex_demote": "Undid a vendor hex promotion",
  "shade.catalog_merge": "Merged a catalog shade",
  "shade.catalog_delete": "Deleted a catalog shade",
  "shade.catalog_correct": "Catalog shade corrected",
  // Source and brand actions have no target user either.
  "data_source.permission": "Recorded a source permission",
  "data_source.enable": "Turned a source on",
  "data_source.disable": "Turned a source off",
  "data_source.images": "Changed a source's image permission",
  "brand.create": "Added a brand",
  "brand.profile_update": "Updated a brand profile",
  // Neither have feature switches (#969).
  "feature_flag.update": "Changed a feature switch",
  // Nor barcode corrections (#1023).
  "barcode.move": "Pointed a barcode at another polish",
  "barcode.retire": "Retired a barcode",
  "barcode.promote": "Shared a barcode that users learned",
  "barcode.dismiss": "Dismissed a barcode that users learned",
  "setting.override": "Changed a setting",
  "setting.reset": "Reset a setting to its deployed value",
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

/**
 * One-line summary of an audit event's changes, e.g. `handle: old → new`.
 *
 * @param event Audit row from the detail response.
 */
export function describeAuditChanges(event: AdminAuditEvent): string {
  if (event.action === "user.merge") {
    const source = event.changes.sourceUserId;
    const email = event.changes.sourceEmail;
    return `from user #${formatValue(source)}${email ? ` (${String(email)})` : ""}`;
  }
  return Object.entries(event.changes)
    .map(([field, change]) => {
      if (change && typeof change === "object" && "from" in change && "to" in change) {
        const { from, to } = change as { from: unknown; to: unknown };
        return `${field}: ${formatValue(from)} → ${formatValue(to)}`;
      }
      return `${field}: ${formatValue(change)}`;
    })
    .join("; ");
}

function describeAccount(user: AdminUserDetailResponse["user"]): string {
  return [user.displayName ?? "No name yet", user.email ?? "no verified email"].join(" · ");
}

export function formatDateTime(value: string | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/**
 * Admin detail panel for one user (issue #45): state, auth linkage, edit form (handle,
 * suspend / reactivate with reason, audit note), linked identities and audit history.
 * Role is read-only (assigned in Entra). Password reset hands off to the sign-in provider: copyable
 * instructions for the user, plus an Entra admin center link per linked identity. "Delete account"
 * (#1214) opens `DeleteUserDialog`; it is not offered for your own account or an active admin's.
 */
export function UserDetailDialog({
  userId,
  currentUserId,
  onClose,
  onUpdated,
  onDeleted,
}: {
  userId: number | null;
  currentUserId: number | null;
  onClose: () => void;
  onUpdated: () => void;
  /** The account was deleted: the parent closes this panel and reloads its list. */
  onDeleted: (user: AdminUserListItem) => void;
}) {
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [form, setForm] = useState<UserEditForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const entraTenantId = configuredEntraTenantId();
  const { confirm, dialog: confirmDialog } = useConfirm();

  async function copyResetInstructions() {
    try {
      await navigator.clipboard.writeText(passwordResetInstructions());
      toast.success("Reset instructions copied");
    } catch {
      toast.error("Couldn't copy. Try again, or tell the user to choose “Forgot password?” on the sign-in page.");
    }
  }

  useEffect(() => {
    // The parent keys this component by user id, so state starts empty for every user.
    if (userId === null) return;
    let active = true;
    getAdminUser(userId)
      .then((response) => {
        if (!active) return;
        setDetail(response);
        setForm(toUserEditForm(response));
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : "Failed to load user");
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const isSelf = detail !== null && currentUserId !== null && detail.user.userId === currentUserId;
  const pendingRequest = detail && form ? buildUserUpdateRequest(detail, form) : null;
  const deleteBlocked = detail ? deleteBlockedReason(detail.user, currentUserId) : null;

  async function handleSave() {
    if (!detail || !form || !pendingRequest) return;
    if (pendingRequest.suspended === true) {
      const label = detail.user.email ?? detail.user.handle ?? `#${detail.user.userId}`;
      const confirmed = await confirm({
        title: `Suspend ${label}?`,
        description: "They are blocked from the app until you reactivate them. Their collection and photos stay.",
        confirmLabel: "Suspend",
        destructive: true,
      });
      if (!confirmed) return;
    }
    try {
      setSaving(true);
      setSaveError(null);
      setSaveMessage(null);
      const response = await updateAdminUser(detail.user.userId, pendingRequest);
      setDetail(response);
      setForm(toUserEditForm(response));
      setSaveMessage("Saved.");
      onUpdated();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={userId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {confirmDialog}
        <DeleteUserDialog
          user={deleteOpen && detail ? detail.user : null}
          lastSeen={formatDateTime(detail?.user.lastSeenAt)}
          onClose={() => setDeleteOpen(false)}
          onDeleted={(user) => {
            setDeleteOpen(false);
            onDeleted(user);
          }}
        />
        <DialogHeader>
          <DialogTitle>User #{userId}</DialogTitle>
          <DialogDescription>
            {detail ? describeAccount(detail.user) : "Loading…"}
          </DialogDescription>
        </DialogHeader>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}

        {detail && form && (
          <div className="space-y-5 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">State</dt>
              <dd>
                {detail.user.state === "suspended" ? (
                  <span>
                    <Badge variant="destructive">Suspended</Badge>{" "}
                    {formatDateTime(detail.user.suspendedAt)}
                    {detail.suspendedByUserId ? ` by #${detail.suspendedByUserId}` : ""}
                    {detail.suspendedReason ? ` — ${detail.suspendedReason}` : ""}
                  </span>
                ) : (
                  <Badge variant="secondary">Active</Badge>
                )}
              </dd>
              <dt className="text-muted-foreground">Role</dt>
              <dd>
                <Badge variant="outline">{detail.user.role}</Badge>{" "}
                <span className="text-xs text-muted-foreground">Assigned in Entra (app role “admin”), synced on sign-in</span>
              </dd>
              <dt className="text-muted-foreground">Auth</dt>
              <dd>
                {detail.user.externalId ? "Subject linked" : "No subject"} · {detail.identities.length} linked{" "}
                {detail.identities.length === 1 ? "identity" : "identities"}
              </dd>
              <dt className="text-muted-foreground">First sign-in</dt>
              <dd>{formatDateTime(detail.user.createdAt)}</dd>
              <dt className="text-muted-foreground">Last seen</dt>
              <dd>{formatDateTime(detail.user.lastSeenAt)}</dd>
              <dt className="text-muted-foreground">Activity</dt>
              <dd>
                {detail.user.inventoryCount} inventory · {detail.user.submissionCount} submissions ·{" "}
                {detail.user.captureSessionCount} captures
              </dd>
            </dl>

            <section className="space-y-3 rounded-md border p-3">
              <h4 className="font-medium">Edit</h4>
              <label className="block space-y-1">
                <span className="text-muted-foreground">Handle</span>
                <Input
                  value={form.handle}
                  maxLength={64}
                  onChange={(event) => setForm({ ...form, handle: event.target.value })}
                />
              </label>
              <div className="flex items-center gap-3">
                <Switch
                  id="user-suspended"
                  checked={form.suspended}
                  disabled={isSelf}
                  onCheckedChange={(checked) => setForm({ ...form, suspended: checked })}
                />
                <label htmlFor="user-suspended">Suspended</label>
                {isSelf && <span className="text-xs text-muted-foreground">You can’t suspend your own account.</span>}
              </div>
              {form.suspended && (
                <label className="block space-y-1">
                  <span className="text-muted-foreground">Suspension reason (optional)</span>
                  <Input
                    value={form.suspendedReason}
                    maxLength={500}
                    onChange={(event) => setForm({ ...form, suspendedReason: event.target.value })}
                  />
                </label>
              )}
              <label className="block space-y-1">
                <span className="text-muted-foreground">Audit note (optional)</span>
                <Input
                  value={form.note}
                  maxLength={500}
                  placeholder="Why this change? Stored in the audit log."
                  onChange={(event) => setForm({ ...form, note: event.target.value })}
                />
              </label>
              {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
              {saveMessage && <p role="status" className="text-muted-foreground">{saveMessage}</p>}
            </section>

            <section className="space-y-2">
              <h4 className="font-medium">Password</h4>
              <p className="text-xs text-muted-foreground">
                SwatchWatch doesn’t store passwords. People reset their own with “Forgot password?” on the Microsoft
                sign-in page (Microsoft emails a code). To lock someone out, use Suspend.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void copyResetInstructions()}>
                Copy reset instructions for the user
              </Button>
              <p className="text-xs text-muted-foreground">
                To reset it yourself, open the account in the Entra admin center and choose Reset password: Entra creates
                a temporary password for you to pass on, and records the reset in its own audit log (not the SwatchWatch
                history below).
              </p>
            </section>

            <section className="space-y-2">
              <h4 className="font-medium">Linked identities</h4>
              {detail.identities.length === 0 ? (
                <p className="text-muted-foreground">None.</p>
              ) : (
                <ul className="space-y-1">
                  {detail.identities.map((identity) => (
                    <li key={identity.externalId} className="rounded border px-2 py-1">
                      <div className="break-all font-mono text-xs">{identity.externalId}</div>
                      <div className="text-xs text-muted-foreground">
                        {identity.email ?? "no email"} · linked {formatDateTime(identity.createdAt)} · last seen{" "}
                        {formatDateTime(identity.lastSeenAt)}
                      </div>
                      {(() => {
                        const adminUrl = entraUserAdminUrl(entraTenantId, identity.externalId);
                        return adminUrl ? (
                          <a
                            href={adminUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs underline underline-offset-2"
                          >
                            Open in Entra admin center
                          </a>
                        ) : null;
                      })()}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h4 className="font-medium">Audit history</h4>
              {detail.auditEvents.length === 0 ? (
                <p className="text-muted-foreground">No admin actions recorded.</p>
              ) : (
                <ul className="space-y-1">
                  {detail.auditEvents.map((event) => (
                    <li key={event.auditEventId} className="rounded border px-2 py-1">
                      <div>
                        <span className="font-medium">{ACTION_LABELS[event.action] ?? event.action}</span>{" "}
                        <span className="text-muted-foreground">
                          by {event.actorLabel ?? `#${event.actorUserId}`} · {formatDateTime(event.createdAt)}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground">{describeAuditChanges(event)}</div>
                      {event.note && <div className="text-xs">Note: {event.note}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2 rounded-md border border-destructive/40 p-3">
              <h4 className="font-medium">Delete account</h4>
              <p className="text-xs text-muted-foreground">
                Permanently deletes this person’s account and everything in it: collection, wishlist, mani log, photos,
                saved looks and share links. For someone who can’t delete it themselves, for example because their
                sign-in was deleted in Entra. It cannot be undone. To lock someone out and keep their data, use Suspend.
              </p>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deleteBlocked !== null}
                aria-describedby={deleteBlocked ? "user-delete-blocked" : undefined}
                onClick={() => setDeleteOpen(true)}
              >
                Delete account…
              </Button>
              {deleteBlocked && (
                <p id="user-delete-blocked" className="text-xs text-muted-foreground">
                  {deleteBlocked}
                </p>
              )}
            </section>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => void handleSave()} disabled={!pendingRequest || saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
