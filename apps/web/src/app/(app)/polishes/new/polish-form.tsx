"use client";

import Link from "next/link";
import { PolishSwatch, PolishTip } from "@/components/polish-tip";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import type {
  FinishName,
  FinishType,
  Polish,
  PolishCreateRequest,
  PolishCreateResponse,
  PolishStatus,
  PolishUpdateRequest,
} from "swatchwatch-shared";
import { NO_PLACE, canHavePlace, currencyForPrice, currencyNote, normalizeHexColor, resolveDisplayHex, resolvePolishFinishes, shownCollection } from "swatchwatch-shared";
import { buildFinishOptions } from "@/lib/finish-options";
import { backSteps } from "@/lib/back-step";
import { cameFromPolish } from "@/lib/came-from";
import { changedPolishFields, startsWithOneBottle, withStatus } from "@/lib/polish-form-changes";
import { ChevronDown, Package, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { ToggleChip } from "@/components/toggle-chip";
import { ApiError, createPolish, getHeldPolish, getPolish, getPolishDupes, listAllPolishes, updatePolish } from "@/lib/api";
import {
  dupesForNewShade,
  newShadeGuardKey,
  safeSessionStorage,
  shadeGuardKey,
  type AddGuardIntent,
} from "@/lib/add-guard";
import { useAddGuard } from "@/hooks/use-add-guard";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { showStatusToast } from "@/components/status-toast";
import {
  POLISH_STATUS_LABELS,
  POLISH_STATUS_OPTIONS,
  formStatusForSave,
} from "@/lib/inventory-status";
import { useReferenceData } from "@/hooks/use-reference-data";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BrandSpinner } from "@/components/brand-spinner";
import { FinishBadges } from "@/components/finish-badges";
import { ErrorState } from "@/components/error-state";
import { loadErrorMessage } from "@/lib/offline";
import { scanPrefillFromParams } from "@/lib/capture-verdict";
import { RAPID_ADD_HREF } from "@/lib/app-nav";
import { runPlace } from "@/lib/run-place";
import { useUserFeatures } from "@/lib/use-user-features";
import { useRunPlace } from "@/hooks/use-run-place";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { detailHref, safeReturnTo } from "@/lib/detail-href";
import { saveEditedStatus, type UndoableChange } from "@/lib/fresh-row";
import { leaveManualSave } from "@/lib/rapid-add-shelf";
import {
  firstInvalidField,
  isFoldedField,
  isQuantity,
  parsePrice,
  parseTags,
  savedOf,
  serverFieldError,
  validateManualAdd,
  type ManualAddErrors,
  type ManualAddField,
} from "@/lib/manual-add-form";
import { CatalogSuggestionList, useCatalogSuggestions } from "./catalog-suggestions";
import { FieldError, FormField, fieldErrorId } from "./form-field";
import { SavedPolish } from "./saved-polish";

/** Named for a screen reader, and as the tooltip: a color code says nothing to most people. */
const PRESET_SWATCHES = [
  { hex: "#F8D3E2", name: "Pale pink" },
  { hex: "#F7A8C1", name: "Light pink" },
  { hex: "#F46A8D", name: "Hot pink" },
  { hex: "#E14F65", name: "Coral red" },
  { hex: "#FFAF6D", name: "Orange" },
  { hex: "#F7D878", name: "Yellow" },
  { hex: "#F1F1A3", name: "Pale yellow" },
  { hex: "#B7E4A8", name: "Light green" },
  { hex: "#6BD4B0", name: "Mint" },
  { hex: "#4EC9E2", name: "Turquoise" },
  { hex: "#6A8FF6", name: "Blue" },
  { hex: "#9C7BFF", name: "Purple" },
  { hex: "#C899FF", name: "Lavender" },
  { hex: "#F6B8FF", name: "Orchid pink" },
];

const RATING_STARS = [1, 2, 3, 4, 5] as const;

/**
 * `/polishes/new`: add a polish by hand, or edit one (`?id=`). "Add another" starts a fresh form. Add and
 * edit share an address path, so the router keeps this mounted from one to the other: that starts over too.
 */
export default function PolishFormPage() {
  const editId = useSearchParams().get("id");
  const [round, setRound] = useState(0);
  return (
    <PolishForm key={`${editId ?? "new"}:${round}`} another={round > 0} onAddAnother={() => setRound((value) => value + 1)} />
  );
}

function PolishForm({ another, onAddAnother }: { another: boolean; onAddAnother: () => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("id");
  const returnTo = searchParams.get("returnTo");
  const listHref = safeReturnTo(returnTo);
  const isEditing = Boolean(editId);
  // Rapid Add's unknown-barcode path: the scanned code (remembered on save) and any names it read.
  const [scanPrefill] = useState(() =>
    editId || another ? {} : scanPrefillFromParams(new URLSearchParams(searchParams.toString()))
  );
  const [form, setForm] = useState({
    brand: scanPrefill.brand ?? "",
    name: scanPrefill.name ?? "",
    color: "",
    /** "#rrggbb" as typed or picked; empty = no color picked (never saved as black). */
    colorHex: "",
    /** Selected finishes in selection order; the first is the primary finish. */
    finishes: [] as FinishName[],
    collection: "",
    /** As typed: empty while the number is being replaced. */
    quantity: "1",
    status: "owned" as PolishStatus,
    /** Purchase price as typed (empty = none). */
    purchasePrice: "",
    purchaseCurrency: "",
    size: "",
    rating: 0,
    notes: "",
    tags: "",
  });
  /** The currency is the user's own: saved with the polish, or typed. One filled in from the price is not. */
  const [currencyChosen, setCurrencyChosen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // The dupe check before a save. The button is not disabled for it: it would lose the focus, and the
  // dialog the check may open could not give it back.
  const [checkingDupes, setCheckingDupes] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ManualAddErrors>({});
  /** The catalog polish chosen from the suggestions: the save adds that one. */
  const [picked, setPicked] = useState<Polish | null>(null);
  const [saved, setSaved] = useState<{
    polish: PolishCreateResponse;
    asked?: PolishStatus | null;
    addedBottle: boolean;
  } | null>(null);
  const pickedRef = useRef<HTMLDivElement>(null);
  /** False until the user changes the number. */
  const [quantityTyped, setQuantityTyped] = useState(isEditing);
  // The last add ended without an answer from the API: it may have been saved all the same.
  const unansweredRef = useRef(false);
  const [loadingExisting, setLoadingExisting] = useState(isEditing);
  // Edit mode: the polish could not be loaded. The form is not shown then: saving it would write its
  // empty fields over the stored ones.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Edit mode: the status the polish had when loaded. Moving it into owned/wishlist is an add.
  const [originalStatus, setOriginalStatus] = useState<PolishStatus | null | undefined>(undefined);
  // Edit mode: the color shown when loaded. Sent back only when it was changed, so saving another
  // field never turns a guessed color into the brand's own.
  const [originalHex, setOriginalHex] = useState("");
  // Edit mode: the form as loaded, so that a save sends only what was changed in it.
  const loadedFormRef = useRef<typeof form | null>(null);
  // Edit mode: the fields of saves that got no answer. They may be stored, so they are sent again.
  const unansweredFieldsRef = useRef(new Set<string>());
  /** The polish as it was before such a save, to say that it moved. */
  const beforeLostRef = useRef<{ before?: Polish }>({});
  // The optional fields: folded away on a new polish, open when editing.
  const [moreOpen, setMoreOpen] = useState(isEditing);
  // Add guard (#266): saving as owned/wishlist shows owned near-dupes first.
  const { guardAdd, active: activeGuard, choose: chooseGuard } = useAddGuard();
  // Edit mode: the shade's stored legacy `finish` (its identity key) and the initial primary
  // finish, so finish-only edits update the same shade instead of re-keying it.
  const [originalShadeFinish, setOriginalShadeFinish] = useState<{
    legacyFinish: string;
    primary: string | undefined;
  } | null>(null);
  // Edit mode: a shared catalog polish. Its brand, name, color and finishes are the catalog's and the
  // API never saves a user's change to them, so only the user's own fields can be edited (#925).
  const [catalogPolish, setCatalogPolish] = useState(false);
  // Finishes already saved on the polish being edited. They stay visible/selectable even when
  // they are not (or no longer) in the reference finish list, so editing never silently drops them.
  const [savedFinishes, setSavedFinishes] = useState<string[]>([]);
  /** The one thing to add is another bottle: saving it as a new polish would write over the user's own row. */
  const alreadyOwned = picked?.status === "owned";
  /** A scan sent here is finished by the save, also on a polish the user has: it learns the barcode. */
  const finishesScan = Boolean(scanPrefill.barcode || scanPrefill.captureId);
  // Typed in for Rapid Add: it goes where that puts its bottles (#1117), or where it was when this one was
  // scanned. A polish the user has stays where it is.
  const fromRapidAdd = !isEditing && listHref === RAPID_ADD_HREF;
  const features = useUserFeatures();
  const runNow = useRunPlace();
  const { places } = useStoragePlaces(fromRapidAdd && scanPrefill.place !== undefined);
  // By its id, also while the names are not here: the server says when the place is gone.
  const settledPlace =
    scanPrefill.place === undefined || scanPrefill.place === NO_PLACE
      ? null
      : (places?.find((place) => place.id === scanPrefill.place) ?? { id: scanPrefill.place, name: "the place it was scanned at" });
  const goesIn = !features.storagePlaces || !fromRapidAdd || canHavePlace(picked?.status) || form.status !== "owned" ? null : scanPrefill.place === undefined ? runNow : settledPlace;
  const minQuantity = isEditing ? 0 : 1;
  const quantity = form.quantity === "" ? minQuantity : Math.max(minQuantity, Math.floor(Number(form.quantity)) || 0);
  const { finishTypes } = useReferenceData();
  const finishOptions = useMemo(
    () => buildFinishOptions(finishTypes, savedFinishes),
    [finishTypes, savedFinishes]
  );

  function toggleFinish(value: FinishName, pressed: boolean) {
    setForm((prev) => {
      const without = prev.finishes.filter((finish) => finish !== value);
      return { ...prev, finishes: pressed ? [...without, value] : without };
    });
  }

  /** Legacy single `finish` to send alongside `finishes` (kept for backward compatibility). */
  function legacyFinishForSubmit(): FinishName | undefined {
    const primary = form.finishes[0];
    if (originalShadeFinish && primary === originalShadeFinish.primary) {
      return originalShadeFinish.legacyFinish || undefined;
    }
    return primary;
  }

  function update(field: string, value: string | number) {
    // Another polish now: the add that got no answer was not this one.
    if (field === "brand" || field === "name") unansweredRef.current = false;
    setForm((prev) => ({ ...prev, [field]: value }));
    setFieldErrors((prev) => (prev[field as ManualAddField] ? { ...prev, [field]: undefined } : prev));
  }

  /** The form with the currency typed in the price ("€9"), unless one was chosen (#1132). */
  function withPriceCurrency(now: typeof form, purchasePrice = now.purchasePrice): typeof form {
    const purchaseCurrency = currencyForPrice(purchasePrice, { currency: now.purchaseCurrency, chosen: currencyChosen });
    return { ...now, purchasePrice, purchaseCurrency };
  }

  const { comboboxProps, list: suggestionList } = useCatalogSuggestions({
    brand: form.brand,
    name: form.name,
    enabled: !isEditing && !picked,
    onPick: (polish) => {
      unansweredRef.current = false;
      flushSync(() => {
        setPicked(polish);
        setFieldErrors({});
        setSubmitError(null);
      });
      // The fields it was typed into are gone; the block that replaced them says what was chosen.
      pickedRef.current?.focus();
    },
  });

  /** Back to the typed brand and name, which were kept. */
  function unpick() {
    unansweredRef.current = false;
    flushSync(() => setPicked(null));
    document.getElementById("name")?.focus();
  }

  /** Shows each message at its field and moves to the first one. */
  function showFieldErrors(errors: ManualAddErrors) {
    const first = firstInvalidField(errors);
    flushSync(() => {
      setFieldErrors(errors);
      if (first && isFoldedField(first)) setMoreOpen(true);
    });
    if (first) document.getElementById(first === "colorHex" ? "colorCode" : first)?.focus();
  }

  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    getPolish(editId)
      .then((data) => {
        if (cancelled) return;
        const existingFinishes = resolvePolishFinishes(data)
          .map((finish) => finish.trim().toLowerCase())
          .map((finish) => (finish === "cream" ? "creme" : finish))
          .filter(Boolean);
        setSavedFinishes(existingFinishes);
        setOriginalStatus(data.status ?? null);
        setCatalogPolish(!data.ownSubmitted);
        setOriginalHex(resolveDisplayHex(data) ?? "");
        setOriginalShadeFinish({
          legacyFinish: data.finish ?? "",
          primary: existingFinishes[0],
        });
        const loadedForm = {
          brand: data.brand ?? "",
          name: data.name ?? "",
          color: data.color ?? "",
          colorHex: resolveDisplayHex(data) ?? "",
          finishes: Array.from(new Set(existingFinishes)),
          collection: data.collection ?? "",
          quantity: String(data.quantity ?? 1),
          status: data.status ?? ("owned" as PolishStatus),
          purchasePrice: data.purchasePrice != null ? String(data.purchasePrice) : "",
          purchaseCurrency: data.purchaseCurrency ?? "",
          size: data.size ?? "",
          rating: data.rating ?? 0,
          notes: data.notes ?? "",
          tags: data.tags?.join(", ") ?? "",
        };
        // Not in the collection yet: this save adds it, with every field.
        loadedFormRef.current = data.status ? loadedForm : null;
        setForm(loadedForm);
        setCurrencyChosen(Boolean(loadedForm.purchaseCurrency));
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(loadErrorMessage(err, "The polish could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [editId, loadAttempt]);

  // "Add one" on a polish without a color opens the edit form at its swatches.
  useEffect(() => {
    if (loadingExisting || window.location.hash !== "#swatch") return;
    document.getElementById("swatch")?.scrollIntoView();
    document.getElementById("colorHex")?.focus({ preventScroll: true });
  }, [loadingExisting]);

  async function handleSubmit(e?: React.FormEvent, options: { anotherBottle?: boolean } = {}) {
    e?.preventDefault();
    if (checkingDupes) return;
    const anotherBottle = options.anotherBottle || (alreadyOwned && !finishesScan);
    setSubmitError(null);
    // An owned pick has no Quantity box, so nothing typed into it earlier counts.
    // An emptied currency may be saved before its field was left.
    const filled = withPriceCurrency(form);
    if (filled.purchaseCurrency !== form.purchaseCurrency) setForm(filled);
    const errors = validateManualAdd(alreadyOwned ? { ...filled, quantity: "" } : filled, { catalogPolish: catalogPolish || picked !== null, minQuantity });
    showFieldErrors(errors);
    if (firstInvalidField(errors)) return;
    const price = parsePrice(form.purchasePrice);
    const currency = filled.purchaseCurrency.trim().toUpperCase();
    const hex = form.colorHex.trim() ? normalizeHexColor(form.colorHex) : null;
    // Editing sends null for emptied fields (price, currency, rating, notes, size, tags) so the API clears them; creating omits them.
    const emptyValue = isEditing ? null : undefined;
    const tags = parseTags(form.tags);
    // An owned polish saved with 0 bottles is archived, like − on the last bottle (D5c).
    const status = anotherBottle ? "owned" : formStatusForSave(form.status, quantity);
    const shadeFields: PolishCreateRequest = {
      brand: form.brand.trim(),
      name: form.name.trim(),
      color: form.color.trim(),
      vendorHex: hex && form.colorHex !== originalHex ? hex : undefined,
      finish: legacyFinishForSubmit(),
      finishes: form.finishes,
      // Editing sends an emptied name too, so it is cleared.
      collection: isEditing ? form.collection.trim() : form.collection.trim() || undefined,
    };
    const fullPayload: PolishUpdateRequest = {
      // A chosen catalog polish is named by its id; nothing about the shade itself is sent.
      ...(picked ? { shadeId: picked.id } : catalogPolish ? {} : shadeFields),
      // The count of a polish the user has is never sent from here, where it can be old: another bottle is
      // added to what the API has. A count is only replaced by editing the polish.
      // For a polish added to the collection or the destash list the number in the box is sent as it is, or
      // an archived one would come back with the bottles it had then.
      quantity: !alreadyOwned && (quantityTyped || status === "owned" || status === "destash") ? quantity : undefined,
      quantityTyped: isEditing ? true : undefined,
      addBottle: anotherBottle ? true : undefined,
      status,
      purchasePrice: price ?? emptyValue,
      purchaseCurrency: currency || emptyValue,
      size: form.size || emptyValue,
      rating: form.rating || emptyValue,
      notes: form.notes || emptyValue,
      tags: tags.length > 0 ? tags : emptyValue,
      ...(!isEditing && scanPrefill.captureId ? { captureId: scanPrefill.captureId } : {}),
      ...(!isEditing && scanPrefill.barcode
        ? { barcode: scanPrefill.barcode, barcodeFormat: scanPrefill.barcodeFormat }
        : {}),
    };
    const loadedForm = loadedFormRef.current;
    const payload =
      isEditing && loadedForm
        ? {
            ...Object.fromEntries(Object.entries(fullPayload).filter(([key]) => unansweredFieldsRef.current.has(key))),
            ...changedPolishFields(loadedForm, filled, fullPayload),
          }
        : fullPayload;
    // `status`, not `form.status`: an owned polish saved with 0 bottles is archived, not an add.
    const intent: AddGuardIntent | null =
      status === "owned" ? "own" : status === "wishlist" ? "wishlist" : null;
    const existingId = picked?.id ?? editId;
    const shadeName = picked ?? form;
    // Only guard a transition *into* owned/wishlist; re-saving an owned polish is not an add.
    if (intent && (!isEditing || originalStatus !== status)) {
      const finishes = [...form.finishes];
      setCheckingDupes(true);
      await guardAdd({
        guardKey: existingId ? shadeGuardKey(existingId) : newShadeGuardKey(form.brand, form.name),
        shadeLabel: `${shadeName.brand} ${shadeName.name}`.trim(),
        status: isEditing ? originalStatus : picked?.status,
        intent,
        surface: isEditing ? "polish-form-edit" : "polish-form-create",
        loadDupes: existingId
          ? () => getPolishDupes(existingId)
          : async () => {
              // A brand-new shade has no id yet: compare the entered hex against the owned
              // shades with the shared dupe rule. Only the API knows whether the add would take
              // one of them after all, and then it asks about nothing (#1127).
              const [owned, held] = await Promise.all([
                listAllPolishes({ status: ["owned"] }),
                getHeldPolish({ brand: form.brand, name: form.name, finishes }).then(
                  (answer) => answer.polish,
                  () => null
                ),
              ]);
              return dupesForNewShade({ brand: form.brand, name: form.name, hex: hex ?? "", finishes }, owned, { finishTypes, held });
            },
        proceed: (finalIntent) =>
          savePolish(finalIntent === "wishlist" ? { ...payload, status: "wishlist" } : payload),
      });
      setCheckingDupes(false);
      return;
    }
    await savePolish(payload);
  }

  const shadeText = () => ({ brand: form.brand.trim(), name: form.name.trim() });

  async function savePolish(payload: PolishUpdateRequest) {
    setSubmitting(true);
    const retry = unansweredRef.current;
    try {
      if (isEditing && editId) {
        const moved: UndoableChange | null = payload.status ? await saveEditedStatus(editId, payload, beforeLostRef.current) : null;
        const updated = moved?.polish ?? (await updatePolish(editId, payload));
        // The add guard's dialog may still be closing, which would call the new page off.
        backSteps.whenClosed(() => {
          // It stays over the change of page, and the polish's page hears of its Undo.
          if (moved) showStatusToast({ ...moved, source: "form" });
          // Back on the page it was opened from, so that the next Back does not open the form again.
          if (cameFromPolish(updated.id)) router.back();
          else router.replace(detailHref(updated.id, listHref));
        });
      } else {
        const { brand, name } = picked ?? shadeText();
        const created = await runPlace.save(
          (place) =>
            createPolish({
              ...payload,
              brand,
              name,
              color: payload.color ?? "",
              ...(retry ? { retry: true } : {}),
              ...place,
            }),
          { to: goesIn }
        );
        if (listHref === RAPID_ADD_HREF) {
          // Opened from Rapid Add: straight back to the next bottle, which says what was saved (#786).
          leaveManualSave(safeSessionStorage(), {
            captureId: scanPrefill.captureId,
            gtin: scanPrefill.barcode,
            shadeId: String(created.id),
            display: `${created.brand} — ${created.name}`,
            hex: resolveDisplayHex(created),
            status: created.status ?? undefined,
            quantity: created.quantity,
            alreadyHeld: savedOf(created).alreadyHeld,
          });
          backSteps.whenClosed(() => router.replace(listHref));
        } else {
          setSaved({ polish: created, asked: payload.status, addedBottle: payload.addBottle === true && !retry });
        }
      }
    } catch (err: unknown) {
      unansweredRef.current = !(err instanceof ApiError) || err.status >= 500;
      if (unansweredRef.current) Object.keys(payload).forEach((key) => unansweredFieldsRef.current.add(key));
      const refused = err instanceof ApiError ? serverFieldError(err) : null;
      if (refused) showFieldErrors(refused);
      else setSubmitError(loadErrorMessage(err, "The polish could not be saved. Try again."));
    } finally {
      setSubmitting(false);
    }
  }

  if (saved) {
    return <SavedPolish {...saved} typedByHand={!picked} listHref={listHref} onAddAnother={onAddAnother} />;
  }

  if (loadingExisting) {
    return <BrandSpinner label="Loading polish…" />;
  }

  if (loadError) {
    return (
      <ErrorState
        message={loadError}
        onRetry={() => {
          setLoadError(null);
          setLoadingExisting(true);
          setLoadAttempt((attempt) => attempt + 1);
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 sm:space-y-6">
      <div>
        <h1 className="heading-page">
          {isEditing ? "Edit Polish" : "Add Polish"}
        </h1>
        <p className="text-muted-foreground">
          {isEditing ? "Update the details for this polish." : "Type in a polish to add it to your collection."}
        </p>
      </div>

      {!isEditing && !scanPrefill.captureId && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-muted bg-muted/30 p-4">
          <div>
            <p className="text-sm font-medium">Have the bottle with you?</p>
            <p className="text-xs text-muted-foreground">
              Rapid Add fills this in from a photo of the label.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/rapid-add">Open Rapid Add</Link>
          </Button>
        </div>
      )}

      <Card className="relative overflow-hidden">
        <CardHeader>
          <CardTitle>Polish details</CardTitle>
          {!catalogPolish && !picked && (
            <CardDescription>
              Type the brand and name, and choose your polish if the catalog has it. If not, brand, name and a word for the color
              are enough to save it.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleSubmit}
            // The form checks itself: the browser shows one bubble at a time and says less.
            noValidate
            autoComplete="off"
            className="space-y-4"
          >
            {goesIn && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Package className="size-4 shrink-0" aria-hidden="true" /> Goes in: {goesIn.name}
              </p>
            )}
            {!isEditing && scanPrefill.barcode && (
              <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                Scanned barcode <span className="font-mono font-semibold text-foreground">{scanPrefill.barcode}</span>{" "}
                is saved with this polish, so your next scan of the bottle finds it.
              </p>
            )}
            {picked ? (
              <PickedPolish
                ref={pickedRef}
                polish={picked}
                finishTypes={finishTypes}
                openHref={detailHref(picked.id, listHref)}
                scan={!finishesScan ? null : scanPrefill.barcode ? "barcode" : "photos"}
                onAddBottle={submitting ? undefined : () => void handleSubmit(undefined, { anotherBottle: true })}
                onChange={unpick}
              />
            ) : catalogPolish ? (
              <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2">
                <PolishTip hex={originalHex} finishes={form.finishes} />
                <div className="min-w-0 text-sm">
                  <p className="break-words font-medium">{`${form.brand} ${form.name}`}</p>
                  <p className="text-muted-foreground">
                    Its name, color and finish come from the shared catalog. Not your bottle? Remove it from your list
                    and add the right one.
                  </p>
                </div>
              </div>
            ) : (
              <>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="brand" label="Brand" required error={fieldErrors.brand}>
                {(control) => (
                  <Input
                    {...control}
                    {...(isEditing ? {} : comboboxProps)}
                    aria-required="true"
                    autoFocus={another}
                    autoCapitalize="words"
                    placeholder="e.g. OPI"
                    value={form.brand}
                    onChange={(e) => update("brand", e.target.value)}
                  />
                )}
              </FormField>
              <FormField id="name" label="Name" required error={fieldErrors.name}>
                {(control) => (
                  <Input
                    {...control}
                    {...(isEditing ? {} : comboboxProps)}
                    aria-required="true"
                    autoCapitalize="words"
                    placeholder="e.g. Big Apple Red"
                    value={form.name}
                    onChange={(e) => update("name", e.target.value)}
                  />
                )}
              </FormField>
            </div>

            {!isEditing && <CatalogSuggestionList list={suggestionList} finishTypes={finishTypes} />}

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="color" label="Color" required error={fieldErrors.color}>
                {(control) => (
                  <Input
                    {...control}
                    aria-required="true"
                    placeholder="e.g. Red, Teal, Lavender"
                    value={form.color}
                    onChange={(e) => update("color", e.target.value)}
                  />
                )}
              </FormField>
              <div id="swatch" className="scroll-mt-20 space-y-2">
                <label htmlFor="colorHex" className="text-sm font-medium">
                  Swatch <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="color"
                    id="colorHex"
                    value={normalizeHexColor(form.colorHex)?.toLowerCase() ?? "#ffffff"}
                    onChange={(e) => update("colorHex", e.target.value)}
                    className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-input p-0.5 pointer-coarse:h-11"
                  />
                  <Input
                    id="colorCode"
                    aria-label="Color code"
                    aria-invalid={fieldErrors.colorHex ? true : undefined}
                    aria-describedby={fieldErrors.colorHex ? fieldErrorId("colorCode") : undefined}
                    placeholder="No color picked"
                    spellCheck={false}
                    value={form.colorHex}
                    onChange={(e) => update("colorHex", e.target.value)}
                    className="flex-1 font-mono placeholder:font-sans"
                  />
                  {form.colorHex && !isEditing && (
                    <Button type="button" variant="ghost" onClick={() => update("colorHex", "")}>
                      Clear
                    </Button>
                  )}
                </div>
                <FieldError id="colorCode" error={fieldErrors.colorHex} />
                <div>
                  <p className="text-xs text-muted-foreground">
                    Pick the closest color. Color search and the duplicate check go by it, and leave a polish without one out.
                  </p>
                  <div className="mt-2 grid grid-cols-[repeat(auto-fill,2.75rem)] gap-2">
                    {PRESET_SWATCHES.map(({ hex, name }) => {
                      const isSelected = form.colorHex.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => update("colorHex", hex)}
                          className={`relative flex size-11 items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isSelected
                              ? "border-brand-purple ring-2 ring-brand-purple ring-offset-2 ring-offset-background"
                              : "border-transparent hover:border-brand-lilac/60"
                          }`}
                          aria-label={name}
                          title={name}
                          aria-pressed={isSelected}
                          style={{ backgroundColor: hex }}
                        >
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <span id="finish-label" className="text-sm font-medium">
                Finishes
              </span>
              <div role="group" aria-labelledby="finish-label" className="flex flex-wrap gap-1.5">
                {finishOptions.map((finish) => {
                  const index = form.finishes.indexOf(finish.value);
                  return (
                    <ToggleChip
                      key={finish.value}
                      pressed={index >= 0}
                      onPressedChange={(pressed) => toggleFinish(finish.value, pressed)}
                      className="rounded-full border border-border"
                    >
                      {finish.label}
                      {index === 0 && form.finishes.length > 1 ? (
                        <span className="text-[10px] opacity-80">main</span>
                      ) : null}
                    </ToggleChip>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                Choose every finish that applies, the main one first.
              </p>
            </div>
              </>
            )}

            <details
              open={moreOpen}
              onToggle={(event) => setMoreOpen(event.currentTarget.open)}
              className="rounded-lg border px-4"
            >
              <summary className="flex min-h-11 cursor-pointer items-center py-2 text-sm font-medium">
                <span>
                  More details
                  <span className="block text-xs font-normal text-muted-foreground">
                    {!alreadyOwned ? "Quantity, status, rating" : finishesScan ? "Status, rating" : "Rating"}, price, notes and tags
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn("ml-auto size-4 shrink-0 text-muted-foreground transition-transform", moreOpen && "rotate-180")}
                />
              </summary>
              <div className="space-y-4 pb-4 pt-2">
            {!catalogPolish && !picked && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="collection" label="Collection" error={fieldErrors.collection}>
                {(control) => (
                  <Input
                    {...control}
                    placeholder="e.g. Spring 2026"
                    value={form.collection}
                    onChange={(e) => update("collection", e.target.value)}
                  />
                )}
              </FormField>
            </div>
            )}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {!alreadyOwned && (
              <FormField
                id="quantity"
                label="Quantity"
                error={fieldErrors.quantity}
                hint={
                  isEditing && quantity === 0 && form.status === "owned"
                    ? "Saving with 0 bottles archives this polish."
                    : startsWithOneBottle(originalStatus, form.status)
                      ? "This polish held no bottles. Starting at 1; change it if you have more."
                      : undefined
                }
              >
                {(control) => (
                  <Input
                    {...control}
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={minQuantity}
                    value={form.quantity}
                    onChange={(e) => {
                      setQuantityTyped(true);
                      update("quantity", e.target.value);
                    }}
                    // An emptied box shows what would be saved once the user moves on; a number that
                    // cannot be saved stays, for its error to be about.
                    onBlur={() => {
                      if (isQuantity(form.quantity, minQuantity)) setForm((prev) => ({ ...prev, quantity: String(quantity) }));
                    }}
                  />
                )}
              </FormField>
              )}
              <FormField id="size" label="Size" error={fieldErrors.size}>
                {(control) => (
                  <Input
                    {...control}
                    placeholder="e.g. 15ml"
                    value={form.size}
                    onChange={(e) => update("size", e.target.value)}
                  />
                )}
              </FormField>
              <div className="col-span-2 space-y-2 sm:col-span-1">
                <span id="rating-label" className="text-sm font-medium">
                  Rating
                </span>
                <div className="relative flex flex-wrap items-center gap-x-3 overflow-hidden rounded-lg">
                  <div role="group" aria-labelledby="rating-label" className="relative flex">
                    {RATING_STARS.map((star) => {
                      const isActive = star <= form.rating;
                      return (
                        <button
                          key={star}
                          type="button"
                          onClick={() => update("rating", form.rating === star ? 0 : star)}
                          className={`relative z-10 rounded-full p-2.5 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isActive
                              ? ""
                              : "opacity-70 hover:opacity-100"
                          }`}
                          aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
                          aria-pressed={isActive}
                        >
                          <Star className={cn("size-6", isActive && "fill-current")} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                  <span className="relative z-10 text-sm text-muted-foreground">
                    {form.rating ? `${form.rating} / 5` : "Tap a star to rate"}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {(!alreadyOwned || finishesScan) && (
              <div className="col-span-2 space-y-2 sm:col-span-1">
                <label htmlFor="status" className="text-sm font-medium">
                  Status
                </label>
                <Select
                  value={form.status}
                  onValueChange={(value) => setForm((prev) => withStatus(loadedFormRef.current, prev, value as PolishStatus))}
                >
                  <SelectTrigger id="status" className="w-full">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    {POLISH_STATUS_OPTIONS.map((status) => (
                      <SelectItem key={status} value={status}>
                        {POLISH_STATUS_LABELS[status]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              )}
              <FormField id="purchasePrice" label="Purchase price" error={fieldErrors.purchasePrice}>
                {(control) => (
                  <Input
                    {...control}
                    inputMode="decimal"
                    placeholder="e.g. 12.50"
                    value={form.purchasePrice}
                    onChange={(e) => {
                      update("purchasePrice", e.target.value);
                      setForm((prev) => withPriceCurrency(prev));
                    }}
                  />
                )}
              </FormField>
              <FormField
                id="purchaseCurrency"
                label="Currency"
                error={fieldErrors.purchaseCurrency}
                hint={
                  <span role="status">
                    {currencyNote(form.purchasePrice, { currency: form.purchaseCurrency, chosen: currencyChosen })}
                  </span>
                }
              >
                {(control) => (
                  <Input
                    {...control}
                    placeholder="e.g. USD"
                    maxLength={3}
                    value={form.purchaseCurrency}
                    onChange={(e) => {
                      update("purchaseCurrency", e.target.value.toUpperCase());
                      setCurrencyChosen(e.target.value.trim() !== "");
                    }}
                    onBlur={() => setForm((prev) => withPriceCurrency(prev))}
                  />
                )}
              </FormField>
            </div>

            <FormField id="notes" label="Notes" error={fieldErrors.notes}>
              {(control) => (
                <textarea
                  {...control}
                  rows={3}
                  placeholder="Formula notes, number of coats, etc."
                  value={form.notes}
                  onChange={(e) => update("notes", e.target.value)}
                  className="flex w-full rounded-lg border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm"
                />
              )}
            </FormField>

            <FormField id="tags" label="Tags" error={fieldErrors.tags}>
              {(control) => (
                <Input
                  {...control}
                  placeholder="Comma-separated: favorite, indie, spring"
                  value={form.tags}
                  onChange={(e) => update("tags", e.target.value)}
                />
              )}
            </FormField>

              </div>
            </details>

            {submitError && (
              <p role="alert" className="text-sm text-destructive">
                {submitError}
              </p>
            )}
            <div className="flex gap-3 pt-2">
              <Button
                type="submit"
                disabled={submitting}
                aria-describedby={alreadyOwned ? "picked-note" : undefined}
              >
                {submitting || checkingDupes
                  ? "Saving…"
                  : isEditing
                    ? "Save Changes"
                    : !alreadyOwned
                      ? "Save Polish"
                      : !finishesScan
                        ? "Add another bottle"
                        : scanPrefill.barcode
                          ? "Save the barcode to it"
                          : "This is my bottle"}
              </Button>
              <Button
                type="button"
                variant="outline"
                // Leaving now would hide whether the save went through.
                disabled={submitting}
                onClick={() => {
                  if (isEditing && editId) {
                    router.push(
                      detailHref(editId, listHref)
                    );
                  } else {
                    router.push(listHref);
                  }
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={listHref} />
    </div>
  );
}

/** The catalog polish the save will add, in place of the fields it was typed into. */
function PickedPolish({
  ref,
  polish,
  finishTypes,
  openHref,
  scan,
  onAddBottle,
  onChange,
}: {
  ref: React.Ref<HTMLDivElement>;
  polish: Polish;
  finishTypes: readonly FinishType[];
  openHref: string;
  /** What Rapid Add sent along, which saving to an owned polish keeps; null without a scan. */
  scan: "barcode" | "photos" | null;
  onAddBottle: (() => void) | undefined;
  onChange: () => void;
}) {
  const owned = polish.status === "owned";
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby="picked-label picked-name"
      aria-describedby="picked-note"
      data-testid="picked-polish"
      className="space-y-3 rounded-lg bg-muted/50 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start gap-3">
        <PolishSwatch polish={polish} size="lg" />
        <div className="min-w-0 space-y-1 text-sm">
          <p id="picked-label" className="text-xs font-medium text-muted-foreground">
            From the catalog
          </p>
          <p id="picked-name" className="break-words text-base font-medium">{`${polish.brand} ${polish.name}`}</p>
          {shownCollection(polish) && <p className="break-words text-muted-foreground">{shownCollection(polish)}</p>}
          <FinishBadges polish={polish} finishTypes={finishTypes} />
        </div>
      </div>
      <p id="picked-note" className="text-sm text-muted-foreground">
        {owned
          ? scan === "barcode"
            ? "You already have this polish. Save the barcode to it, so your next scan finds it, or add another bottle."
            : scan
              ? "You already have this polish. Say it is this bottle to finish the scan, or add another bottle."
              : "You already have this polish. If this is another bottle, add it. To change your notes or the number of bottles, open the polish."
          : "Saving adds this catalog polish. Its name, color and finish are the catalog’s; everything below is yours."}
      </p>
      <div className="flex flex-wrap gap-2">
        {owned && scan && (
          <Button type="button" variant="outline" size="sm" disabled={!onAddBottle} onClick={onAddBottle}>
            Add another bottle
          </Button>
        )}
        {owned && !scan && (
          <Button asChild variant="outline" size="sm">
            <Link href={openHref}>Open it</Link>
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={onChange}>
          Not this one
        </Button>
      </div>
    </div>
  );
}
