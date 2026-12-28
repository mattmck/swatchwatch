"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Camera, ImageOff, Lock, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ColorSource, NailPhoto, knownColors } from "swatchwatch-shared";
import { ApiError, deleteNailPhoto, getNailPhoto, uploadNailPhoto } from "@/lib/api";
import { describeNailPhotoError, prepareNailPhotoUpload } from "@/lib/nail-photo";
import { PhotoPickerButtons } from "@/components/photo-picker-buttons";
import { PrivateImage } from "@/components/private-image";
import { useConfirm } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface NailPhotoPanelProps {
  /** The caller's inventory row for this polish. */
  inventoryItemId: string;
  /** "Brand Name", used for alt text. */
  polishLabel: string;
  /** The colors known of it, shown beside the photo (`knownColors`). */
  colors: ReturnType<typeof knownColors>;
}

const COLOR_TILE_LABELS: Record<ColorSource, string> = {
  brand: "Brand's color",
  you: "Color you picked",
  user: "Picked by a user",
  photo: "Measured from a photo",
  name: "Guessed from the name",
};

type LoadState = "loading" | "ready" | "error";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return describeNailPhotoError(error.status, error.message);
  return error instanceof Error ? error.message : describeNailPhotoError(undefined);
}

function SwatchTile({ hex, label }: { hex?: string; label: string }) {
  return (
    <figure className="flex flex-col items-center gap-1.5">
      <div
        className="size-24 rounded-xl border shadow-sm sm:size-28"
        style={{ backgroundColor: hex || undefined }}
        role="img"
        aria-label={hex ? `${label}: ${hex}` : label}
      >
        {!hex && (
          <div className="flex size-full items-center justify-center rounded-xl bg-muted text-xs text-muted-foreground">
            —
          </div>
        )}
      </div>
      <figcaption className="text-center text-[11px] leading-tight text-muted-foreground">
        {label}
        {hex && <span className="block font-mono">{hex}</span>}
      </figcaption>
    </figure>
  );
}

/**
 * The caller's private on-nail photo for one inventory item (#270), shown
 * beside the colors known of the polish and where each comes from. Upload (file or camera), replace and
 * delete. The photo is an owner-scoped `v3` image URL rendered with
 * `PrivateImage`, which sends the bearer token; the server strips EXIF/GPS.
 */
export function NailPhotoPanel({ inventoryItemId, polishLabel, colors }: NailPhotoPanelProps) {
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<NailPhoto | null>(null);
  const [busy, setBusy] = useState<"uploading" | "deleting" | null>(null);
  const [imageAttempt, setImageAttempt] = useState(0);

  const fetchPhoto = useCallback(
    (isCancelled: () => boolean = () => false) =>
      getNailPhoto(inventoryItemId).then(
        (response) => {
          if (isCancelled()) return;
          setPhoto(response.photo);
          setLoadState("ready");
        },
        (error: unknown) => {
          if (isCancelled()) return;
          setLoadError(errorMessage(error));
          setLoadState("error");
        }
      ),
    [inventoryItemId]
  );

  // Initial load; the parent keys this component by inventory item, so state starts as "loading".
  useEffect(() => {
    let cancelled = false;
    void fetchPhoto(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [fetchPhoto]);

  const reload = () => {
    setLoadState("loading");
    setLoadError(null);
    void fetchPhoto();
  };

  async function handleFile(file: File) {
    if (busy) return;
    setBusy("uploading");
    try {
      const image = await prepareNailPhotoUpload(file);
      const response = await uploadNailPhoto(inventoryItemId, image);
      setPhoto(response.photo);
      setImageAttempt((n) => n + 1);
      setLoadState("ready");
      toast.success(photo ? "Nail photo replaced" : "Nail photo added", {
        description: "Only you can see it. Location and camera details were removed.",
      });
    } catch (error) {
      toast.error("Upload failed", { description: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    if (!photo || busy) return;
    const confirmed = await confirm({
      title: "Delete your nail photo?",
      description: "The photo is removed from this polish. This cannot be undone.",
      confirmLabel: "Delete photo",
      destructive: true,
    });
    if (!confirmed) return;
    setBusy("deleting");
    try {
      await deleteNailPhoto(inventoryItemId);
      setPhoto(null);
      toast.success("Nail photo deleted");
    } catch (error) {
      toast.error("Delete failed", { description: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  const retryImage = () => {
    // Fetch fresh metadata (a new signed URL if the old one expired) and remount the image.
    setImageAttempt((n) => n + 1);
    reload();
  };

  const imageFallback = (
    <div className="flex size-full flex-col items-center justify-center gap-2 rounded-xl bg-muted p-2 text-center text-xs text-muted-foreground">
      <ImageOff className="size-5" aria-hidden="true" />
      <span>Couldn&apos;t load your photo.</span>
      <Button type="button" variant="ghost" size="xs" className="pointer-coarse:min-h-11" onClick={retryImage}>
        <RefreshCw aria-hidden="true" />
        Retry
      </Button>
    </div>
  );

  let photoTile: ReactNode;
  if (loadState === "loading") {
    photoTile = <div aria-busy="true" className="size-full animate-pulse rounded-xl bg-muted" />;
  } else if (loadState === "error") {
    photoTile = (
      <div className="flex size-full flex-col items-center justify-center gap-2 rounded-xl bg-muted p-2 text-center text-xs text-muted-foreground">
        <ImageOff className="size-5" aria-hidden="true" />
        <span>{loadError}</span>
        <Button type="button" variant="ghost" size="xs" className="pointer-coarse:min-h-11" onClick={reload}>
          <RefreshCw aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  } else if (photo?.imageUrl) {
    photoTile = (
      <PrivateImage
        key={`${photo.imageUrl}#${imageAttempt}`}
        src={photo.imageUrl}
        alt={`${polishLabel} on the nail`}
        className="size-full rounded-xl object-cover"
        fallback={imageFallback}
      />
    );
  } else if (photo) {
    // Stored but the server could not sign a URL for it.
    photoTile = imageFallback;
  } else {
    photoTile = (
      <div className="flex size-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-input p-2 text-center text-xs text-muted-foreground">
        <Camera className="size-5" aria-hidden="true" />
        <span>No nail photo yet</span>
      </div>
    );
  }

  const disabled = busy !== null || loadState !== "ready";

  return (
    <Card className="relative overflow-hidden">
      {confirmDialog}
      <CardHeader>
        <CardTitle>On the nail</CardTitle>
        <CardDescription className="flex items-center gap-1.5">
          <Lock className="size-3.5" aria-hidden="true" />
          Your own photo of it, private to you.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start gap-4">
          <figure className="flex flex-col items-center gap-1.5">
            <div className="size-36 overflow-hidden rounded-xl border shadow-sm sm:size-40">{photoTile}</div>
            <figcaption className="text-[11px] text-muted-foreground">Your nail photo</figcaption>
          </figure>
          {colors.map(({ hex, source }) => (
            <SwatchTile key={source} hex={hex} label={COLOR_TILE_LABELS[source]} />
          ))}
          {colors.length === 0 && <SwatchTile label="Color not known yet" />}
        </div>

        <PhotoPickerButtons
          onFile={(file) => void handleFile(file)}
          disabled={disabled}
          chooseLabel={busy === "uploading" ? "Uploading…" : photo ? "Replace photo" : "Choose photo"}
        >
          {photo && (
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={handleDelete}>
              <Trash2 aria-hidden="true" />
              {busy === "deleting" ? "Deleting…" : "Delete photo"}
            </Button>
          )}
        </PhotoPickerButtons>
        <p className="text-xs text-muted-foreground">
          Location and camera details are removed before the photo is stored.
        </p>
      </CardContent>
    </Card>
  );
}
