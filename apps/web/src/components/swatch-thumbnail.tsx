"use client";

import { useState, type ImgHTMLAttributes } from "react";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { buildSwatchThumbnailSources } from "@/lib/image-url";

type SwatchThumbnailProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "width" | "height"> & {
  /** Proxied (`/api/images/...`) or external image URL. */
  src: string;
  /** Rendered size in CSS pixels; picks the pre-generated 1x/2x thumbnails. */
  displaySize: number;
  alt: string;
  /** The polish's color: fills the place of a picture that cannot be loaded, instead of an icon. */
  fallbackHex?: string | null;
};

/**
 * Square catalog-image thumbnail: a plain lazy `<img>` with a 1x/2x `srcSet` of the image proxy's
 * pre-generated variants (`buildSwatchThumbnailSources`). Plain `<img>` because the static export
 * has no image optimizer and `next/image` does not accept a custom `srcSet`. A picture that cannot be
 * loaded becomes a quiet placeholder of the same size, not the browser's broken-image icon.
 */
export function SwatchThumbnail({ src, displaySize, alt, loading = "lazy", decoding = "async", onError, className, fallbackHex, ...rest }: SwatchThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sources = buildSwatchThumbnailSources(src, displaySize);
  if (failedSrc === src && fallbackHex) {
    return (
      <span
        role="img"
        aria-label={`${alt} (picture not available)`}
        className={cn(className, "block")}
        style={{ backgroundColor: fallbackHex }}
      />
    );
  }
  if (failedSrc === src) {
    return (
      <span
        role="img"
        aria-label={`${alt} (picture not available)`}
        className={cn(className, "flex items-center justify-center bg-muted text-muted-foreground")}
      >
        <ImageOff className="size-1/3 max-h-8 min-h-3 min-w-3 max-w-8 opacity-60" aria-hidden="true" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- proxied thumbnails, no optimizer in static export
    <img
      {...rest}
      className={className}
      onError={(event) => {
        setFailedSrc(src);
        onError?.(event);
      }}
      src={sources.src}
      srcSet={sources.srcSet}
      width={sources.width}
      height={sources.height}
      alt={alt}
      loading={loading}
      decoding={decoding}
    />
  );
}
