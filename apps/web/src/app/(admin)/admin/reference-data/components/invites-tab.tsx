"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_INVITES_PER_REQUEST,
  parseInviteList,
  type AdminInvitation,
  type AdminInvitationListResponse,
} from "swatchwatch-shared";
import { useConfirm } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { invitePeople, listInvitations, removeInvitation, resendInvitation } from "@/lib/api";
import { describeInviteEmail, describeInviteResult } from "@/lib/invites";
import { formatDateTime } from "./user-detail-dialog";

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

/** Admin → Invites (#1177): put people on the invite list, email them, and see who has joined. */
export function InvitesTab() {
  const { confirm, dialog } = useConfirm();
  const [data, setData] = useState<AdminInvitationListResponse | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const current = ++latestLoad.current;
    try {
      const next = await listInvitations();
      if (current === latestLoad.current) setData(next);
    } catch (failure) {
      if (current === latestLoad.current) setError(messageOf(failure));
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      latestLoad.current = -1;
    };
  }, [load]);

  /** Runs a change, then says what came of it and loads the list again. */
  const run = async (change: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await change());
    } catch (failure) {
      setError(messageOf(failure));
    }
    await load();
    setBusy(false);
  };

  const { emails, invalid } = parseInviteList(text);
  const tooMany = emails.length > MAX_INVITES_PER_REQUEST;
  const emailOn = data?.emailOn ?? true;

  const invite = async () => {
    const agreed = await confirm({
      title: `Invite ${people(emails.length)}?`,
      description: emailOn
        ? "Each one gets an email with a link to set up an account. An email cannot be taken back."
        : "Site email is off, so nobody is emailed. They can start an account if you tell them where.",
      details: (
        <ul className="max-h-60 overflow-y-auto text-sm">
          {emails.map((email) => (
            <li key={email} className="break-all">
              {email}
            </li>
          ))}
        </ul>
      ),
      confirmLabel: emailOn ? "Send invites" : "Add to the list",
    });
    if (!agreed) return;
    await run(async () => {
      const result = await invitePeople(emails);
      setText("");
      return describeInviteResult(result);
    });
  };

  const sendAgain = ({ invitationId, email }: AdminInvitation) =>
    run(async () => {
      const { result } = await resendInvitation(invitationId);
      return result === "queued"
        ? `Another email to ${email} goes out within 5 minutes.`
        : `An email to ${email} is already on its way.`;
    });

  const remove = async ({ invitationId, email, joined }: AdminInvitation) => {
    const agreed = await confirm({
      title: `Remove ${email}?`,
      description: data?.openSignUp
        ? "Sign-up is open to everyone, so they can still start an account."
        : joined
          ? "They keep the account they have. To lock them out, suspend it in User Management. If they delete it, they cannot start a new one."
          : "They will not be able to start an account, also with an invitation they already have.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (agreed) await run(async () => (await removeInvitation(invitationId), `${email} is off the list.`));
  };

  const invitations = data?.invitations ?? [];
  const joined = invitations.filter((invitation) => invitation.joined).length;

  return (
    <div className="space-y-6">
      {dialog}
      {data?.openSignUp && (
        <p role="alert" className="rounded-md border border-destructive p-3 text-sm">
          Sign-up is open to everyone here (OPEN_SIGN_UP_ENABLED), so this list keeps nobody out.
        </p>
      )}
      <section className="space-y-3 rounded-md border p-4">
        <label className="block space-y-1">
          <span className="font-medium">Invite people</span>
          <span className="block text-sm text-muted-foreground">
            Paste email addresses, one per line or separated by commas. Only people on this list can start an account.
          </span>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            readOnly={busy}
            spellCheck={false}
            className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-sm"
          />
        </label>
        {data && !emailOn && (
          <p className="text-sm">Site email is off, so people are added to the list but not emailed. Turn it on in Settings.</p>
        )}
        {invalid.length > 0 && (
          <p role="alert" className="text-sm break-words text-destructive">
            Not an email address: {invalid.join(", ")}. Correct or remove {invalid.length === 1 ? "it" : "them"} first.
          </p>
        )}
        {tooMany && (
          <p role="alert" className="text-sm text-destructive">
            Invite up to {MAX_INVITES_PER_REQUEST} people at a time.
          </p>
        )}
        <Button onClick={invite} disabled={busy || !data || emails.length === 0 || invalid.length > 0 || tooMany}>
          {emails.length === 0 ? "Invite" : `Invite ${people(emails.length)}`}
        </Button>
        <p role="status" className="text-sm empty:hidden">
          {notice}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="outline">
            {invitations.length} invited, {joined} joined
          </Badge>
          <Button variant="outline" onClick={() => void run(async () => "")} disabled={busy}>
            Refresh
          </Button>
        </div>
        <div className="overflow-hidden rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead>Invite email</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="sticky right-0 bg-background">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    {data ? "Nobody is invited yet." : error ? "The list could not be loaded." : "Loading the list…"}
                  </TableCell>
                </TableRow>
              )}
              {invitations.map((invitation) => (
                <TableRow key={invitation.invitationId}>
                  <TableCell className="min-w-40 font-medium whitespace-normal wrap-anywhere">{invitation.email}</TableCell>
                  <TableCell>
                    <Badge variant={invitation.joined ? "secondary" : "outline"}>{invitation.joined ? "Joined" : "Not yet"}</Badge>
                  </TableCell>
                  <TableCell className="min-w-28 whitespace-normal">{describeInviteEmail(invitation, formatDateTime)}</TableCell>
                  <TableCell>{formatDateTime(invitation.invitedAt)}</TableCell>
                  {/* Stays in view when the table is wider than the screen. */}
                  <TableCell className="sticky right-0 bg-background text-right">
                    <div className="flex flex-col items-end gap-1 lg:flex-row lg:justify-end">
                      {!invitation.joined && emailOn && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Email ${invitation.email}`}
                          disabled={busy}
                          onClick={() => void sendAgain(invitation)}
                        >
                          {invitation.emailStatus === "none" ? "Send" : "Send again"}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${invitation.email}`}
                        disabled={busy}
                        onClick={() => void remove(invitation)}
                      >
                        Remove
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
