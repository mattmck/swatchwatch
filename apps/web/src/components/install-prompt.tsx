"use client";

import { Share, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useInstallPrompt } from "@/hooks/use-install-prompt";

/**
 * Mobile-web "add to home screen" banner for the PWA manifest, on `/dashboard` and `/rapid-add`. Uses the deferred
 * `beforeinstallprompt` on Chromium and a Share → Add to Home Screen hint on iOS; hidden
 * on desktop, once installed, and for two weeks after "Not now".
 */
export function InstallPrompt() {
  const { surface, visible, promptInstall, dismiss } = useInstallPrompt();
  if (!visible) return null;

  // Two lines of text at 375 px: on the dashboard it sits above the getting-started checklist.
  return (
    <aside
      aria-label="Install SwatchWatch"
      className="flex items-center gap-2 rounded-xl border border-brand-purple/30 bg-brand-pink-light/15 py-2 pl-3 pr-2 text-sm"
    >
      <Smartphone className="size-5 shrink-0 text-brand-purple" aria-hidden />
      {surface === "native-prompt" ? (
        <>
          <p className="min-w-0 flex-1 font-medium">Keep SwatchWatch on your home screen</p>
          <Button type="button" size="sm" variant="brand" onClick={() => void promptInstall()}>
            Install app
          </Button>
        </>
      ) : (
        <p className="min-w-0 flex-1">
          Open SwatchWatch like an app: tap{" "}
          <Share className="inline size-4 align-text-bottom" aria-label="Share" /> then{" "}
          <span className="font-medium">Add to Home Screen</span>.
        </p>
      )}
      <Button type="button" size="icon-sm" variant="ghost" onClick={dismiss} aria-label="Not now">
        <X aria-hidden />
      </Button>
    </aside>
  );
}
