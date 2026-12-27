"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ImageOff, Loader2, Lock, Plus, Trash2, X } from "lucide-react";
import type {
  Manicure,
  ManicureCreateRequest,
  ManicureLook,
  ManicureMutationResponse,
  ManicurePolishRole,
  Polish,
} from "swatchwatch-shared";
import { MAX_MANICURE_NOTES_LENGTH, MAX_MANICURE_POLISHES, hasPolishOfLook } from "swatchwatch-shared";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ColorDot } from "@/components/color-dot";
import { PhotoPickerButtons } from "@/components/photo-picker-buttons";
import { PrivateImage } from "@/components/private-image";
import { RetryNotice } from "@/components/retry-notice";
import { ApiError, createManicure, deleteManicurePhoto, getManicure, updateManicure, uploadManicurePhoto } from "@/lib/api";
import { trackManiLogged } from "@/lib/metrics-events";
import { describeNailPhotoError, prepareNailPhotoUpload } from "@/lib/nail-photo";
import { CATALOG_SEARCH_HREF } from "@/lib/onboarding";
import {
  MANICURE_ROLE_LABELS,
  MANICURE_ROLE_OPTIONS,
  buildManicureRequest,
  canLogPolish,
  entryFromManicurePolish,
  entryFromPolish,
  filterPickable,
  formatWornOn,
  initialManiPhotoDraft,
  isManiDraftChanged,
  maniErrorMessage,
  maniMatchesRequest,
  maniPhotoSaveAction,
  newClientRequestId,
  pickablePolishes,
  toLocalIsoDate,
  validateManiForm,
  type ManiDraft,
  type ManiFormEntry,
  type ManiFormValues,
  type ManiPhotoDraft,
} from "@/lib/mani-log";

const MAX_PICKER_RESULTS = 8;

/** Photo upload failures in mani-log wording (the nail-photo 403/404 text is about inventory). */
function photoErrorMessage(error: unknown): string {
  if (error instanceof ApiError && [401, 413, 415, 503].includes(error.status)) {
    return describeNailPhotoError(error.status);
  }
  return maniErrorMessage(error, describeNailPhotoError(undefined));
}

interface ManiLogFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Today's local date (`YYYY-MM-DD`). */
  todayIso: string;
  /** The user's polishes (any status); the picker offers those that can be logged. */
  collection: Polish[];
  collectionLoading: boolean;
  /** Why `collection` could not be loaded; the picker then says so instead of finding nothing. */
  collectionError?: string | null;
  onRetryCollection?: () => void;
  /** Edit this manicure; omit to log a new one. */
  manicure?: Manicure | null;
  /** New mani: preset date (defaults to today). */
  initialDate?: string;
  /** New mani: polishes to start with (e.g. from the polish detail page). */
  initialShadeIds?: string[];
  /** New mani: polishes with roles to start with (e.g. "Wear this" on `/polishes/looks`); wins over `initialShadeIds`. */
  initialEntries?: { shadeId: string; role: ManicurePolishRole }[];
  /** New mani: the look it is logged from, kept with it. */
  look?: ManicureLook;
  /**
   * Called once, as the form closes, with the mani as it is saved: also when the user leaves without
   * the photo that would not upload.
   */
  onSaved: (saved: ManicureMutationResponse) => void;
  /** Called as the form closes after a save that got no answer: it may have worked, so look again. */
  onUnconfirmed?: () => void;
}

/** What closing the form has to know about it. */
interface FormState {
  /** A request is running: the form must stay. */
  busy: boolean;
  /** Something in it is not saved. */
  changed: boolean;
  /** The mani as saved by this form, while its photo is not. */
  saved: ManicureMutationResponse | null;
  /** The last save got no answer, so it may have worked. */
  unconfirmed: boolean;
}

const UNTOUCHED: FormState = { busy: false, changed: false, saved: null, unconfirmed: false };

/** True unless the server said no: a lost answer, or a failure that may have come after the write. */
function mayHaveWorked(error: unknown): boolean {
  return !(error instanceof ApiError && error.status < 500);
}

/** The form's content for a mani as it is saved. */
function draftOf(manicure: Manicure): ManiDraft {
  return {
    wornOn: manicure.wornOn,
    notes: manicure.notes ?? "",
    entries: manicure.polishes.map(entryFromManicurePolish),
    photo: initialManiPhotoDraft(manicure),
  };
}

/**
 * "Log a mani" / "Edit mani" dialog (issue #269): date, polishes with roles, notes and an optional
 * private photo (#327). The photo is prepared on pick (HEIC converted, metadata stripped, see
 * `prepareNailPhotoUpload`) and uploaded right after the manicure is saved.
 *
 * Nothing entered is lost (#990): closing a changed form asks first, it cannot close while it saves,
 * and a photo that fails to upload stays in the open form to be tried again.
 */
export function ManiLogForm(props: ManiLogFormProps) {
  const { open, onOpenChange, onSaved, onUnconfirmed } = props;
  const state = useRef<FormState>(UNTOUCHED);
  const [asking, setAsking] = useState<{ title: string; text: string; confirm?: string } | null>(null);

  function close() {
    const { saved, unconfirmed } = state.current;
    state.current = UNTOUCHED;
    setAsking(null);
    if (saved) onSaved(saved);
    else if (unconfirmed) onUnconfirmed?.();
    onOpenChange(false);
  }

  function requestClose() {
    const { busy, changed, saved, unconfirmed } = state.current;
    if (busy) return;
    if (unconfirmed) {
      setAsking({
        title: "Leave without an answer?",
        text: "The last try got no answer, so this may already be in your log. Try again to be sure, or leave and check the log.",
        confirm: "Leave",
      });
    } else if (!changed) {
      close();
    } else if (saved) {
      setAsking({ title: "Leave without saving the rest?", text: "The mani is in your log, but what you changed since, or its photo, isn't saved." });
    } else if (props.manicure) {
      setAsking({ title: "Discard your changes?", text: "The mani stays as it was." });
    } else {
      setAsking({ title: "Discard this mani?", text: "What you entered here will be lost." });
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
        <DialogContent>
          {/* Remount per open so the fields start from the current props. */}
          {open && (
            <ManiLogFormBody
              {...props}
              onStateChange={(next) => {
                state.current = next;
              }}
              onRequestClose={requestClose}
              onDone={(saved) => {
                state.current = { ...UNTOUCHED, saved };
                close();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={asking !== null} onOpenChange={(next) => !next && setAsking(null)}>
        <DialogContent
          className="sm:max-w-sm"
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            // Enter must not discard: by default the first button would have the focus.
            event.preventDefault();
            (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-keep-editing]")?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{asking?.title}</DialogTitle>
            <DialogDescription>{asking?.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="destructive" onClick={close}>
              {asking?.confirm ?? "Discard"}
            </Button>
            <Button type="button" data-keep-editing onClick={() => setAsking(null)}>
              Keep editing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ManiLogFormBody({
  todayIso,
  collection,
  collectionLoading,
  collectionError,
  onRetryCollection,
  manicure,
  initialDate,
  initialShadeIds,
  initialEntries,
  look,
  onStateChange,
  onRequestClose,
  onDone,
}: ManiLogFormProps & {
  onStateChange: (state: FormState) => void;
  onRequestClose: () => void;
  onDone: (saved: ManicureMutationResponse) => void;
}) {
  const editing = Boolean(manicure);
  const wornLook = manicure ? manicure.look : look;
  const pickable = useMemo(() => pickablePolishes(collection), [collection]);
  /** The form as it was opened or last saved. */
  const [start, setStart] = useState<ManiDraft>(() =>
    manicure
      ? draftOf(manicure)
      : { wornOn: initialDate ?? todayIso, notes: "", entries: [], photo: initialManiPhotoDraft() }
  );
  const [wornOn, setWornOn] = useState(start.wornOn);
  const [notes, setNotes] = useState(start.notes);
  const [entries, setEntries] = useState<ManiFormEntry[]>(start.entries);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  /** Set at once: `saving` disables the button only after the next render. */
  const submitting = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<ManiPhotoDraft>(start.photo);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  /** One id for this mani, whatever number of attempts it takes to log it. */
  const [clientRequestId] = useState(newClientRequestId);
  /** The mani once this form has saved it; the form stays open only when the photo then failed. */
  const [saved, setSaved] = useState<ManicureMutationResponse | null>(null);
  const [photoFailure, setPhotoFailure] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Every content sent so far to log this mani; any of them may be the one that got through. */
  const attempted = useRef<string[]>([]);
  /** The content `saved` answers for. The mani itself may differ: it can be edited elsewhere meanwhile. */
  const settled = useRef<string | null>(null);
  /** A photo upload got no answer: the mani may have that photo, though `saved` does not say so. */
  const [uploadUnconfirmed, setUploadUnconfirmed] = useState(false);

  // The polishes to start with, as soon as the collection is there: the form may open before it.
  const [seeded, setSeeded] = useState(Boolean(manicure));
  if (!seeded && !collectionLoading && collection.length > 0) {
    setSeeded(true);
    const wanted: { shadeId: string; role?: ManicurePolishRole }[] =
      initialEntries ?? (initialShadeIds ?? []).map((shadeId) => ({ shadeId }));
    const initial = wanted.flatMap(({ shadeId, role }) => {
      const polish = collection.find((p) => p.id === shadeId);
      return polish && canLogPolish(polish) ? [entryFromPolish(polish, role)] : [];
    });
    if (initial.length > 0) {
      setStart((current) => ({ ...current, entries: initial }));
      setEntries(initial);
    }
  }

  const fieldsChanged = isManiDraftChanged({ wornOn, notes, entries, photo: start.photo }, start);
  const changed = preparingPhoto || isManiDraftChanged({ wornOn, notes, entries, photo }, start);

  useEffect(() => {
    onStateChange({ busy: saving, changed, saved, unconfirmed });
  });

  // Closing the tab or reloading would lose it too; the browser asks in its own words.
  useEffect(() => {
    if (!changed && !saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, saving]);

  const matches = useMemo(() => (search.trim() ? filterPickable(pickable, search) : []), [pickable, search]);
  const results = matches.slice(0, MAX_PICKER_RESULTS);

  const isPicked = (entry: ManiFormEntry) => entries.some((e) => e.shadeId === entry.shadeId && e.role === entry.role);

  function addPolish(polish: Polish) {
    const entry = entryFromPolish(polish);
    if (!isPicked(entry)) setEntries((current) => [...current, entry]);
    setSearch("");
    setError(null);
  }

  function setRole(index: number, role: ManicurePolishRole) {
    setEntries((current) => current.map((entry, i) => (i === index ? { ...entry, role } : entry)));
  }

  function removeEntry(index: number) {
    setEntries((current) => current.filter((_, i) => i !== index));
  }

  async function handlePhotoFile(file: File) {
    if (preparingPhoto || saving) return;
    setPreparingPhoto(true);
    setPhotoError(null);
    try {
      setPhoto({ kind: "pending", dataUrl: await prepareNailPhotoUpload(file) });
      setPhotoFailure(null);
    } catch (err: unknown) {
      setPhotoError(photoErrorMessage(err));
    } finally {
      setPreparingPhoto(false);
    }
  }

  function removePhoto() {
    // Only a photo the mani has, or may have, is there to be deleted; a picked one is just put back.
    const mayBeStored = start.photo.kind === "saved" || uploadUnconfirmed;
    setPhoto({ kind: mayBeStored ? "removed" : "none" });
    setPhotoFailure(null);
  }

  /** Create or update the mani, whichever is still to do. */
  async function saveMani(request: ManicureCreateRequest): Promise<ManicureMutationResponse> {
    const content = JSON.stringify(request);
    if (saved && settled.current === content) return saved;
    const existing = saved ?? manicure;
    if (existing) return updateManicure(existing.id, request);

    attempted.current.push(content);
    const logged = await createManicure({ ...request, clientRequestId, ...(look ? { look } : {}) });
    trackManiLogged({ polishCount: logged.polishes.length, via: "form" });
    setSaved(logged);
    setStart(draftOf(logged));
    // Another device may have added a photo after an earlier attempt got through.
    if (photo.kind === "none") setPhoto(initialManiPhotoDraft(logged));
    // An earlier attempt got through although its answer was lost. Send what the form says now only
    // if it was changed since: otherwise a difference is an edit from another tab or device.
    const changedSince = attempted.current.some((earlier) => earlier !== content);
    if (!logged.alreadyLogged || !changedSince || maniMatchesRequest(logged, request)) return logged;
    return updateManicure(logged.id, request);
  }

  /** Apply the photo change to the just-saved manicure. */
  async function savePhoto(mani: ManicureMutationResponse): Promise<ManicureMutationResponse> {
    const action = maniPhotoSaveAction(photo, mani, uploadUnconfirmed);
    if (action.kind === "upload") {
      const { photoImageId, photoUrl } = await uploadManicurePhoto(mani.id, action.dataUrl).catch((err: unknown) => {
        if (mayHaveWorked(err)) setUploadUnconfirmed(true);
        throw err;
      });
      setUploadUnconfirmed(false);
      return { ...mani, photoImageId, photoUrl };
    }
    if (action.kind === "delete") {
      await deleteManicurePhoto(mani.id);
      setUploadUnconfirmed(false);
      return { ...mani, photoImageId: null, photoUrl: null };
    }
    return mani;
  }

  async function save(values: ManiFormValues) {
    const request = buildManicureRequest(values);
    let mani: ManicureMutationResponse;
    try {
      mani = await saveMani(request);
    } catch (err: unknown) {
      setError(maniErrorMessage(err, "Could not save the mani."));
      // A refusal says nothing about an earlier try that got no answer.
      if (mayHaveWorked(err)) setUnconfirmed(true);
      // It may have written this content over the one that was confirmed.
      settled.current = null;
      return;
    }
    settled.current = JSON.stringify(request);
    setUnconfirmed(false);
    setSaved(mani);
    setStart({ ...values, photo: initialManiPhotoDraft(mani) });
    try {
      mani = await savePhoto(mani);
    } catch (err: unknown) {
      setPhotoFailure(photoErrorMessage(err));
      return;
    }
    toast.success(editing ? "Mani updated" : "Mani logged", {
      description: `${mani.polishes.length} polish${mani.polishes.length === 1 ? "" : "es"} · ${formatWornOn(mani.wornOn, todayIso)}`,
    });
    onDone(mani);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    // The page this form is on may handle submits of its own; React bubbles them through the dialog.
    event.stopPropagation();
    if (submitting.current) return;
    const values = { wornOn, entries, notes };
    // Not `todayIso`: the form may have been open since before midnight.
    const problem = validateManiForm(values, toLocalIsoDate(new Date()));
    if (problem) {
      setError(problem);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError(null);
    setPhotoFailure(null);
    try {
      await save(values);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  /** The saved photo's link has expired: ask for a new one. */
  async function refreshPhotoLink() {
    const id = (saved ?? manicure)?.id;
    if (!id) return;
    try {
      const { photoUrl } = await getManicure(id);
      setPhoto((current) => (current.kind === "saved" ? { ...current, url: photoUrl } : current));
    } catch {
      // The photo keeps saying that it didn't load, with its Retry.
    }
  }

  const photoAction = maniPhotoSaveAction(photo, saved ?? manicure, uploadUnconfirmed);
  const hasPhoto = photo.kind === "pending" || photo.kind === "saved";
  let submitLabel = editing ? "Save changes" : "Log mani";
  if (saved) submitLabel = fieldsChanged ? "Save changes" : photoAction.kind === "keep" ? "Done" : "Retry photo";
  if (saving) submitLabel = "Saving…";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{editing ? "Edit mani" : "Log a mani"}</DialogTitle>
        <DialogDescription>
          Pick the polishes you wore. Logging updates each polish&apos;s wear count and last-worn date.
        </DialogDescription>
      </DialogHeader>

      {/* Only while the mani will keep it: with none of the look's polishes it is not that look. */}
      {wornLook && hasPolishOfLook(wornLook.key, entries.map((entry) => entry.shadeId)) && (
        <p className="text-sm">
          Look: <span className="font-medium">{wornLook.name}</span>
        </p>
      )}

      <div className="space-y-1.5">
        <label htmlFor="mani-worn-on" className="text-sm font-medium">
          Date
        </label>
        <Input
          id="mani-worn-on"
          type="date"
          value={wornOn}
          max={todayIso}
          onChange={(event) => setWornOn(event.target.value)}
          required
        />
      </div>

      <div className="space-y-2">
        <label htmlFor="mani-polish-search" className="text-sm font-medium">
          Polishes ({entries.length}/{MAX_MANICURE_POLISHES})
        </label>
        {collectionError && pickable.length === 0 ? (
          <RetryNotice
            message={`Your collection didn't load, so there is nothing to pick from yet. ${collectionError}`}
            onRetry={() => onRetryCollection?.()}
            busy={collectionLoading}
          />
        ) : !collectionLoading && pickable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Only polishes you own can be logged, and there are none in your collection yet.{" "}
            <Link
              href={CATALOG_SEARCH_HREF}
              className="inline-flex items-center text-primary underline underline-offset-4 pointer-coarse:min-h-11"
            >
              Find your polishes
            </Link>
          </p>
        ) : (
          <Input
            id="mani-polish-search"
            placeholder={collectionLoading ? "Loading your collection…" : "Search your collection"}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              // Enter picks the only match; it must not log a mani that is still being put together.
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (matches.length === 1) addPolish(matches[0]);
            }}
            disabled={collectionLoading || entries.length >= MAX_MANICURE_POLISHES}
            autoComplete="off"
          />
        )}
        {entries.length >= MAX_MANICURE_POLISHES && (
          <p className="text-sm text-muted-foreground">That is the most one mani can hold.</p>
        )}
        {search.trim() && (
          <div className="rounded-lg border">
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {matches.length === 0
                ? "No polish you own matches."
                : matches.length > results.length
                  ? `The first ${results.length} of ${matches.length} matches. Type more to narrow them down.`
                  : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`}
            </p>
            {results.length > 0 && (
              <ul className="max-h-56 overflow-y-auto border-t" aria-label="Matching polishes">
                {results.map((polish) => {
                  const entry = entryFromPolish(polish);
                  const picked = isPicked(entry);
                  return (
                    <li key={polish.id}>
                      <button
                        type="button"
                        onClick={() => addPolish(polish)}
                        disabled={picked}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted pointer-coarse:min-h-11"
                      >
                        <ColorDot hex={entry.hex} size="sm" className="shrink-0" />
                        <span className="min-w-0 flex-1 break-words">
                          <span className="font-medium">{polish.brand}</span> {polish.name}
                        </span>
                        {picked ? (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Check className="size-4" aria-hidden="true" />
                            Picked
                          </span>
                        ) : (
                          <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {entries.length === 0 ? (
          pickable.length > 0 && <p className="text-sm text-muted-foreground">No polishes picked yet.</p>
        ) : (
          <ol className="space-y-1.5">
            {entries.map((entry, index) => (
              <li
                key={`${entry.shadeId}-${entry.role}-${index}`}
                className="flex flex-wrap items-center justify-end gap-x-2 rounded-lg border px-2.5 py-1.5"
              >
                <ColorDot hex={entry.hex} size="sm" className="shrink-0" />
                <span className="min-w-40 flex-1 break-words text-sm">
                  <span className="font-medium">{entry.brand}</span> {entry.name}
                </span>
                <Select value={entry.role} onValueChange={(value) => setRole(index, value as ManicurePolishRole)}>
                  <SelectTrigger className="h-8 w-28" aria-label={`Role for ${entry.brand} ${entry.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MANICURE_ROLE_OPTIONS.map((role) => (
                      <SelectItem key={role} value={role}>
                        {MANICURE_ROLE_LABELS[role]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => removeEntry(index)}
                  aria-label={`Remove ${entry.brand} ${entry.name}`}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mani-notes" className="text-sm font-medium">
          Notes
        </label>
        <textarea
          id="mani-notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={MAX_MANICURE_NOTES_LENGTH}
          rows={3}
          placeholder="Wear time, chips, layering…"
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">
          Photo <span className="font-normal text-muted-foreground">(optional)</span>
        </p>
        {(photo.kind === "pending" || photo.kind === "saved") && (
          <div className="size-28 overflow-hidden rounded-lg border shadow-sm">
            {photo.kind === "pending" ? (
              // A local, already re-encoded data URL; nothing to optimize or authorize.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo.dataUrl} alt="New mani photo" className="size-full object-cover" />
            ) : photo.url ? (
              <PrivateImage
                src={photo.url}
                alt="Mani photo"
                className="size-full object-cover"
                onExpired={() => void refreshPhotoLink()}
              />
            ) : (
              <PhotoUnavailable />
            )}
          </div>
        )}
        <PhotoPickerButtons
          onFile={(file) => void handlePhotoFile(file)}
          disabled={saving || preparingPhoto}
          chooseLabel={preparingPhoto ? "Preparing…" : hasPhoto ? "Replace photo" : "Add photo"}
        >
          {hasPhoto && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || preparingPhoto}
              onClick={removePhoto}
            >
              <Trash2 aria-hidden="true" />
              Remove photo
            </Button>
          )}
        </PhotoPickerButtons>
        {photoError && (
          <p role="alert" className="text-sm text-destructive">
            {photoError}
          </p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
          Private to you. Location and camera details are removed before it&apos;s stored.
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {photoFailure && (
        <div role="alert" className="rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-sm">
          <p className="font-medium">
            {photoAction.kind === "delete" ? "The mani is saved, but its photo is still there." : "The mani is saved, but its photo isn't."}
          </p>
          <p className="text-muted-foreground">{photoFailure}</p>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onRequestClose} disabled={saving}>
          {saved ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" disabled={saving || preparingPhoto}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PhotoUnavailable() {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1 bg-muted p-2 text-center text-xs text-muted-foreground">
      <ImageOff className="size-5" aria-hidden="true" />
      <span>Photo unavailable</span>
    </div>
  );
}
