"use client";

import { useState, type ReactNode } from "react";
import { WISHLIST_SHARE_DISPLAY_NAME_MAX_LENGTH, SHARE_OFF_CODE } from "swatchwatch-shared";
import { ChevronDown, Copy, ExternalLink, Link2, Loader2, RefreshCw, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { buildShareUrl, canUseShareSheet, shareOrCopy, type ShareOutcome } from "@/lib/share-url";

/** What the panel needs of a `WishlistShareStatus` or a `LookShareStatus`. */
interface ShareLink {
  enabled: boolean;
  path: string | null;
  displayName: string | null;
}

type Ask = "replace" | "off";
type Busy = "create" | "rename" | Ask;

interface Question {
  text: string;
  confirm: string;
  cancel: string;
}

interface ShareLinkPanelProps {
  link: ShareLink;
  /** Heading of the message in the phone's share sheet. */
  shareTitle: string;
  offQuestion: Question;
  /** Each resolves with the link as it is now, or rejects. No name to `onCreate`: a live link keeps its own. */
  onCreate: (displayName: string | undefined) => Promise<ShareLink>;
  onRename: (displayName: string | null) => Promise<ShareLink>;
  onTurnOff: () => Promise<ShareLink>;
  /** Omitted where a link cannot be replaced in one step (a look: turn it off and share again). */
  replace?: { question: Question; run: () => Promise<ShareLink> };
  /** The link as it is on the server (null when sharing is not available), read each time it is given away. */
  onCheck?: () => Promise<ShareLink | null>;
  /** The link shown here may no longer be the real one: stop showing it and load it again. */
  onStale: () => void;
}

/** What a visitor sees and does not, folded away once there is a link: then the link and its buttons come first. */
export function SharePrivacyNote({ children }: { children: ReactNode }) {
  return (
    <details className="group rounded-lg border px-3 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        What people can see
        <ChevronDown aria-hidden className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <p className="pb-3 text-muted-foreground">{children}</p>
    </details>
  );
}

/** How long "Link copied" waits to hear that the link still works; a later no is still said. */
const CHECK_WAIT_MS = 1500;

const FAILED: Record<Busy, string> = {
  create: "Couldn't create the link. Try again.",
  rename: "Couldn't save the name. Try again.",
  replace: "Couldn't confirm that the link was replaced. Checking it now.",
  off: "Couldn't confirm that the link is off. Checking it now.",
};

/** What `autoFocus` does for a button; React ignores it on a link. One function, so React calls it once. */
function focus(element: HTMLElement | null) {
  element?.focus();
}

/**
 * The owner's controls for one public link, in the wishlist's share dialog and in the look share dialog:
 * display name, create, see the public page, share or copy, replace, turn off. Replacing and turning off
 * ask first and say what happens to the link people already have. A link that was turned off or replaced
 * somewhere else is not called copied (#1017).
 */
export function ShareLinkPanel({
  link,
  shareTitle,
  offQuestion,
  onCreate,
  onRename,
  onTurnOff,
  replace,
  onCheck,
  onStale,
}: ShareLinkPanelProps) {
  const [displayName, setDisplayName] = useState(link.displayName ?? "");
  const [busy, setBusy] = useState<Busy | null>(null);
  const [asking, setAsking] = useState<Ask | null>(null);
  // The control that takes the focus when the one that was tapped goes away.
  const [focusNext, setFocusNext] = useState<Ask | "page" | "create" | null>(null);

  const name = displayName.trim() || null;
  const url = link.enabled && link.path ? buildShareUrl(window.location.origin, link.path) : null;
  const question = asking === "off" ? offQuestion : asking === "replace" ? replace?.question : undefined;

  function ask(next: Ask) {
    setFocusNext(null);
    setAsking(next);
  }

  async function run(kind: Busy, action: () => Promise<ShareLink>, success: string): Promise<void> {
    setBusy(kind);
    try {
      const next = await action();
      if (kind === "create" || kind === "rename") setDisplayName(next.displayName ?? "");
      setAsking(null);
      setFocusNext(kind === "off" ? "create" : kind === "rename" ? null : "page");
      toast.success(success);
    } catch (error) {
      if (error instanceof ApiError && (error.body as { code?: string } | undefined)?.code === SHARE_OFF_CODE) {
        setAsking(null);
        toast.error("Sharing was already turned off", { description: "Nothing was changed. The old link doesn't work." });
        onStale();
        return;
      }
      const refused = error instanceof ApiError && error.status < 500;
      // The API's own words only for a request it refused, e.g. a name it does not take.
      toast.error(refused && error.message ? error.message : FAILED[kind]);
      // With no clear answer it may have worked: don't offer the old link as if it were live.
      if (!refused && (kind === "replace" || kind === "off")) onStale();
    } finally {
      setBusy(null);
    }
  }

  /**
   * Copy the link or open the share sheet at once, which a browser allows only right after a tap, and
   * ask meanwhile whether the link still works. One message, and it is the true one.
   */
  async function giveAway(send: () => Promise<ShareOutcome>) {
    /** True or false once it is known; null when it could not be checked. */
    const works: Promise<boolean | null> = onCheck
      ? onCheck().then(
          (now) => Boolean(now?.enabled) && now?.path === link.path,
          () => null
        )
      : Promise.resolve(null);
    const warn = () => {
      toast.error("That link no longer works", {
        description: "It was turned off or replaced somewhere else. Don't send it; here is how sharing is now.",
      });
      onStale();
    };
    const outcome = await send();
    const late = Symbol("late");
    const known = await Promise.race([works, new Promise<symbol>((resolve) => setTimeout(resolve, CHECK_WAIT_MS, late))]);
    if (known === false) return warn();
    if (outcome === "copied") toast.success("Link copied", { description: "Anyone who has it can open the page." });
    if (outcome === "failed") toast.error("Couldn't copy the link", { description: "Select it and copy it yourself." });
    if (known === late && (await works) === false) warn();
  }
  const icon = (kind: Busy, Icon: typeof Copy) =>
    busy === kind ? <Loader2 className="animate-spin" aria-hidden /> : <Icon aria-hidden />;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (!link.enabled) void run("create", () => onCreate(name ?? undefined), "Your link is ready");
          else if (name !== link.displayName) void run("rename", () => onRename(name), "Name saved");
        }}
      >
        <label htmlFor="share-display-name" className="text-sm font-medium">
          Display name <span className="font-normal text-muted-foreground">(optional, shown on the page)</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="share-display-name"
            value={displayName}
            maxLength={WISHLIST_SHARE_DISPLAY_NAME_MAX_LENGTH}
            placeholder="e.g. Sam"
            onChange={(event) => setDisplayName(event.target.value)}
            className="min-w-40 max-w-xs flex-1 pointer-coarse:min-h-11"
            disabled={busy !== null}
          />
          {link.enabled ? (
            <Button key="save" type="submit" variant="outline" disabled={name === link.displayName || busy !== null}>
              {busy === "rename" && <Loader2 className="animate-spin" aria-hidden />}
              Save name
            </Button>
          ) : (
            <Button key="create" type="submit" disabled={busy !== null} autoFocus={focusNext === "create"}>
              {icon("create", Link2)}
              Create share link
            </Button>
          )}
        </div>
      </form>

      {link.enabled && (
        <>
          {url ? (
            <div className="flex flex-col gap-2">
              <Input
                readOnly
                value={url}
                aria-label="Share link"
                className="max-w-md font-mono text-xs pointer-coarse:min-h-11"
                onFocus={(event) => event.currentTarget.select()}
              />
              <div className="flex flex-wrap gap-2">
                {canUseShareSheet() && (
                  <Button
                    type="button"
                    onClick={() => void giveAway(() => shareOrCopy(shareTitle, url))}
                  >
                    <Share2 aria-hidden />
                    Share
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void giveAway(async () => ((await copyText(url)) ? "copied" : "failed"))}
                >
                  <Copy aria-hidden />
                  Copy link
                </Button>
                <Button asChild variant="outline">
                  <a href={url} target="_blank" rel="noopener noreferrer" ref={focusNext === "page" ? focus : undefined}>
                    <ExternalLink aria-hidden />
                    See what others see
                    <span className="sr-only">(opens a new tab)</span>
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Your link still works, but it can no longer be shown here.{" "}
              {replace ? "Replace it" : "Turn it off and share again"} to get one you can copy.
            </p>
          )}

          {question && asking ? (
            <div role="group" aria-label={question.confirm} className="space-y-3 rounded-lg border border-destructive/35 bg-destructive/5 p-3">
              <p id="share-link-question" className="text-sm">
                {question.text}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  autoFocus
                  aria-describedby="share-link-question"
                  disabled={busy !== null}
                  onClick={() => {
                    setFocusNext(asking);
                    setAsking(null);
                  }}
                >
                  {question.cancel}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy !== null}
                  onClick={() => {
                    if (asking === "off") void run("off", onTurnOff, "The link is off");
                    else if (replace) void run("replace", replace.run, "New link ready. The old one no longer works.");
                  }}
                >
                  {busy === asking && <Loader2 className="animate-spin" aria-hidden />}
                  {question.confirm}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {replace && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  autoFocus={focusNext === "replace"}
                  onClick={() => ask("replace")}
                >
                  <RefreshCw aria-hidden />
                  Replace link
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={busy !== null}
                autoFocus={focusNext === "off"}
                onClick={() => ask("off")}
              >
                <Trash2 aria-hidden />
                Turn off link
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
