"use client";

import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { accountInitials } from "@/lib/account-menu";

/**
 * Sidebar footer: who is signed in, and Sign Out. The shell passes the same `onSignOut` to the
 * header's `AccountMenu`; it is omitted where there is no session to end (dev bypass).
 */
export function UserCard({
  name,
  email,
  onSignOut,
}: {
  name: string;
  email?: string;
  onSignOut?: () => void;
}) {
  return (
    <div className="rounded-xl border border-brand-purple/20 bg-card/80 p-3 shadow-[0_10px_24px_rgba(66,16,126,0.1)]">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-brand text-xs font-semibold text-white shadow-glow-brand">
          {accountInitials(name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">
            {name}
          </p>
          {email && email !== name && (
            <p className="truncate text-xs text-muted-foreground">{email}</p>
          )}
        </div>
      </div>
      {onSignOut && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3 w-full justify-start"
          onClick={onSignOut}
        >
          <LogOut className="size-3.5" />
          Sign out
        </Button>
      )}
    </div>
  );
}
