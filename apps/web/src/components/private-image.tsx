"use client";

import { useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { isPrivateImageUrl, usePrivateImage } from "@/lib/private-image";

interface PrivateImageProps {
  src: string;
  alt: string;
  className?: string;
  /**
   * Rendered when a private image is denied (401/403) or fails to load, instead of the default:
   * a "Photo didn't load" note with a Retry button.
   */
  fallback?: ReactNode;
  /** Fetch with the admin token (admin-uploaded media, e.g. Bottle Eval frames); default false. */
  admin?: boolean;
  /**
   * Called when Retry is tapped on a refused photo (401/403): private links live about an hour, so the
   * caller should fetch a new one and pass it as `src`.
   */
  onExpired?: () => void;
}

/**
 * Renders an image that may be an owner-scoped private id (`/api/images/v3.*`).
 * Public URLs render as a plain `<img>`; private ones are fetched with the
 * bearer token and shown through an object URL. See `usePrivateImage`.
 */
export function PrivateImage({ src, alt, className, fallback, admin = false, onExpired }: PrivateImageProps) {
  const isPrivate = isPrivateImageUrl(src);
  const { status, objectUrl, retry } = usePrivateImage(isPrivate ? src : null, { admin });
  /** The object URL whose bytes the browser could not show. */
  const [unreadableUrl, setUnreadableUrl] = useState<string | null>(null);

  if (!isPrivate) {
    // Plain <img>, matching the app's `unoptimized` image usage.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} className={className} />;
  }

  if (status === "ready" && objectUrl && objectUrl !== unreadableUrl) {
    return (
      // Object URLs cannot go through next/image optimization.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={objectUrl} alt={alt} className={className} onError={() => setUnreadableUrl(objectUrl)} />
    );
  }

  if (status !== "loading") {
    if (fallback !== undefined) {
      return <>{fallback}</>;
    }
    return (
      <PhotoRetryButton
        label={`${alt}: photo didn't load. Retry`}
        onRetry={() => {
          if (status === "denied") onExpired?.();
          retry();
        }}
        className={className}
      />
    );
  }

  return <div aria-busy="true" className={cn("animate-pulse bg-muted", className)} />;
}

/** What stands in for a photo that failed to load: the whole tile asks for it again. */
export function PhotoRetryButton({
  label,
  onRetry,
  className,
}: {
  /** Accessible name; says which photo. */
  label: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onRetry}
      aria-label={label}
      className={cn(
        "flex flex-col items-center justify-center gap-1 bg-muted p-1 text-center text-[11px] leading-tight text-foreground outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <span>Photo didn&apos;t load</span>
      <span className="inline-flex items-center gap-1 font-semibold">
        <RefreshCw className="size-3" aria-hidden="true" />
        Retry
      </span>
    </button>
  );
}
