"use client";

import { AlertCircle, CheckCircle2, ImageIcon, Loader2, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { photoLabel } from "@/lib/bottle-rapid-add";
import type { CaptureFrameEntry } from "@/lib/rapid-add-flow";
import { cn } from "@/lib/utils";

export interface FrameStripProps {
  frames: readonly CaptureFrameEntry[];
  onRetry: (localId: string) => void;
  onRemove: (localId: string) => void;
  /** Also offer Remove on uploaded frames (Bottle Eval); off by default, so Rapid Add only removes failed ones. */
  allowRemoveUploaded?: boolean;
  /** Frames whose removal is in flight: their Remove button is disabled. */
  removingLocalIds?: ReadonlySet<string>;
}

/** Thumbnails of this scan's frames with per-frame upload state and retry. */
export function FrameStrip({ frames, onRetry, onRemove, allowRemoveUploaded = false, removingLocalIds }: FrameStripProps) {
  if (frames.length === 0) return null;
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Photos taken">
      {frames.map((frame) => (
        <li
          key={frame.localId}
          className={cn(
            "relative overflow-hidden rounded-lg border",
            frame.status === "failed" ? "border-destructive" : "border-border/60",
          )}
        >
          {frame.dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local data URL preview
            <img src={frame.dataUrl} alt={`${photoLabel(frame)} photo`} className="aspect-square w-full object-cover" />
          ) : (
            // A photo from before a reload: it is on the server, not here.
            <div role="img" aria-label={`${photoLabel(frame)} photo`} className="flex aspect-square w-full items-center justify-center bg-muted">
              <ImageIcon className="size-6 text-muted-foreground" aria-hidden />
            </div>
          )}
          <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">
            {photoLabel(frame)}
          </span>
          <span className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5">
            {frame.status === "uploading" && (
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Uploading" />
            )}
            {frame.status === "uploaded" && (
              <CheckCircle2 className="size-4 text-primary" aria-label="Uploaded" />
            )}
            {frame.status === "failed" && <AlertCircle className="size-4 text-destructive" aria-label="Upload failed" />}
          </span>
          {frame.status === "failed" && (
            <div className="absolute inset-x-0 bottom-0 flex gap-1 bg-background/95 p-1">
              {!frame.retake && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="flex-1"
                  onClick={() => onRetry(frame.localId)}
                  title={frame.error}
                >
                  <RotateCw aria-hidden /> Retry
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="pointer-coarse:w-9"
                onClick={() => onRemove(frame.localId)}
                aria-label="Remove photo"
              >
                <X aria-hidden />
              </Button>
            </div>
          )}
          {allowRemoveUploaded && frame.status === "uploaded" && (
            <Button
              type="button"
              size="icon-xs"
              variant="secondary"
              className="absolute bottom-1 right-1"
              onClick={() => onRemove(frame.localId)}
              disabled={removingLocalIds?.has(frame.localId) ?? false}
              aria-label="Remove photo"
            >
              {removingLocalIds?.has(frame.localId) ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
