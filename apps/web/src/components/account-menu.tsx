"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, LogOut, MessageSquare, ShieldCheck, UserX } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  accountInitials,
  allAccountMenuItems,
  availableItems,
  type AccountMenuItem,
  type AccountMenuItemId,
} from "@/lib/account-menu";
import { BUILD_ID } from "@/lib/build-id";
import { configuredFeedbackEmail, feedbackMailto } from "@/lib/feedback";
import { trackFeedbackOpened } from "@/lib/metrics-events";
import { ThemeMenuItems } from "@/components/marketing-theme-toggle";
import { cn } from "@/lib/utils";

const ITEM_ICONS: Record<AccountMenuItemId, LucideIcon> = {
  feedback: MessageSquare,
  privacy: ShieldCheck,
  terms: FileText,
  "delete-account": UserX,
  "sign-out": LogOut,
};

const FEEDBACK_EMAIL = configuredFeedbackEmail();

/**
 * The header's account button and its menu, at every width: the user's name, Send feedback, Sign out
 * and, at the bottom, the build a tester can read out. `onSignOut` is omitted where there is no session to end (dev bypass).
 */
export function AccountMenu({
  name,
  onSignOut,
  className,
}: {
  name: string;
  onSignOut?: () => void;
  className?: string;
}) {
  const pathname = usePathname() ?? "/";
  const initials = accountInitials(name);
  const onAccountPage = pathname.startsWith("/account");
  const items = availableItems(
    allAccountMenuItems({ canSendFeedback: FEEDBACK_EMAIL !== null, canSignOut: onSignOut !== undefined })
  );

  function renderItem(item: AccountMenuItem) {
    const Icon = ITEM_ICONS[item.id];
    const content = (
      <>
        <Icon className="size-4" aria-hidden="true" />
        {item.label}
      </>
    );
    // 44 px rows: this menu is the only way to sign out on a phone.
    const rowClass = "min-h-11 cursor-pointer";

    if (item.href !== undefined) {
      return (
        <DropdownMenuItem key={item.id} className={rowClass} asChild>
          <Link href={item.href}>{content}</Link>
        </DropdownMenuItem>
      );
    }
    if (item.action === "send-feedback") {
      if (!FEEDBACK_EMAIL) return null;
      return (
        <DropdownMenuItem
          key={item.id}
          className={rowClass}
          onSelect={() => trackFeedbackOpened({ page: pathname })}
          asChild
        >
          <a href={feedbackMailto(FEEDBACK_EMAIL, pathname, BUILD_ID)}>{content}</a>
        </DropdownMenuItem>
      );
    }
    return (
      <DropdownMenuItem key={item.id} className={rowClass} onSelect={onSignOut}>
        {content}
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn(
            "size-11 shrink-0 rounded-full p-0",
            onAccountPage && "ring-2 ring-inset ring-ring",
            className
          )}
          aria-current={onAccountPage ? "page" : undefined}
          // The initials are what is on the button, so they are in its name too (voice control).
          aria-label={`Account menu, ${initials}`}
          title="Account menu"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
          >
            {initials}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-60 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="truncate" title={name}>
          {name}
        </DropdownMenuLabel>
        {items.length > 0 && <DropdownMenuSeparator />}
        {items.map(renderItem)}
        {/* The sidebar has its own theme button; phones have no sidebar. */}
        <div className="md:hidden">
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
          <ThemeMenuItems />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Build {BUILD_ID}</DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
