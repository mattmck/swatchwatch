"use client";

import { useEffect, useRef, useState } from "react";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { formatDateInWords } from "@/lib/mani-log";
import { squareImageUrl, usePrivateImage } from "@/lib/private-image";
import { PhotoRetryButton, PrivateImage } from "@/components/private-image";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Side of the picture a tile asks for: 80 CSS px on a screen with three pixels to one. */
const TILE_IMAGE_PX = 240;
/** Start loading a little before the tile scrolls into view. */
const LAZY_MARGIN = "200px";

/** True from the moment the element first comes near the screen. */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: LAZY_MARGIN }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}

interface ManiPhotoProps {
  /** Owner-scoped `v3` URL (`Manicure.photoUrl`). */
  src: string;
  /** `YYYY-MM-DD`; names the photo. */
  wornOn: string;
  /** Called on a retry of a refused photo: its link has expired, so the caller should fetch a new one. */
  onExpired?: () => void;
}

/**
 * A mani's photo as an 80 px tile: a small copy, fetched once the tile comes near the screen.
 * Tapping it opens the full photo; one that fails says so and retries on a tap.
 */
export function ManiPhoto({ src, wornOn, onExpired }: ManiPhotoProps) {
  const { ref, seen } = useSeen<HTMLDivElement>();
  const { status, objectUrl, retry } = usePrivateImage(seen ? squareImageUrl(src, TILE_IMAGE_PX) : null);
  const [unreadableUrl, setUnreadableUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useBackToClose(open, () => {
    setOpen(false);
    return true;
  });
  const name = `mani from ${formatDateInWords(wornOn)}`;
  const failed = status === "denied" || status === "error" || (status === "ready" && objectUrl === unreadableUrl);

  return (
    <div ref={ref} className="size-20 shrink-0 overflow-hidden rounded-lg border">
      {failed ? (
        <PhotoRetryButton
          label={`Photo of the ${name} didn't load. Retry`}
          onRetry={() => {
            if (status === "denied") onExpired?.();
            retry();
          }}
          className="size-full"
        />
      ) : status === "ready" && objectUrl ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Open the photo of the ${name}`}
          className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {/* An object URL cannot go through next/image; the button names it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={objectUrl} alt="" className="size-full object-cover" onError={() => setUnreadableUrl(objectUrl)} />
        </button>
      ) : (
        <div aria-busy="true" className="size-full animate-pulse bg-muted" />
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="pr-10 leading-snug">{`M${name.slice(1)}`}</DialogTitle>
            <DialogDescription>Only you can see this photo.</DialogDescription>
          </DialogHeader>
          <PrivateImage
            src={src}
            alt={`M${name.slice(1)}`}
            className="min-h-64 max-h-[70dvh] w-full rounded-lg object-contain"
            onExpired={onExpired}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
