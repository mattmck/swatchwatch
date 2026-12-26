"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { FinishName, PolishCreateRequest, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { normalizeHexColor, resolveDisplayHex, resolvePolishFinishes } from "swatchwatch-shared";
import { buildFinishOptions } from "@/lib/finish-options";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { ToggleChip } from "@/components/toggle-chip";
import { ApiError, createPolish, getPolish, getPolishDupes, listAllPolishes, updatePolish } from "@/lib/api";
import {
  dupesForNewShade,
  newShadeGuardKey,
  safeSessionStorage,
  shadeGuardKey,
  type AddGuardIntent,
} from "@/lib/add-guard";
import { useAddGuard } from "@/hooks/use-add-guard";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import {
  POLISH_STATUS_LABELS,
  POLISH_STATUS_OPTIONS,
  formStatusForSave,
  isArchivingChange,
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
import { ColorDot } from "@/components/color-dot";
import { ErrorState } from "@/components/error-state";
import { loadErrorMessage } from "@/lib/offline";
import { scanPrefillFromParams } from "@/lib/capture-verdict";
import { RAPID_ADD_HREF } from "@/lib/app-nav";
import { detailHref, safeReturnTo } from "@/lib/detail-href";
import { leaveManualSave } from "@/lib/rapid-add-shelf";

const PRESET_SWATCHES = [
  "#F8D3E2",
  "#F7A8C1",
  "#F46A8D",
  "#E14F65",
  "#FFAF6D",
  "#F7D878",
  "#F1F1A3",
  "#B7E4A8",
  "#6BD4B0",
  "#4EC9E2",
  "#6A8FF6",
  "#9C7BFF",
  "#C899FF",
  "#F6B8FF",
];

const RATING_STARS = [1, 2, 3, 4, 5] as const;

/** Add and edit share an address path, so the router keeps this mounted from one to the other: start over. */
export default function PolishForm() {
  const editId = useSearchParams().get("id");
  return <PolishFormFields key={editId ?? "new"} />;
}

function PolishFormFields() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("id");
  const returnTo = searchParams.get("returnTo");
  const listHref = safeReturnTo(returnTo);
  const isEditing = Boolean(editId);
  // Rapid Add's unknown-barcode path: the scanned code (remembered on save) and any names it read.
  const [scanPrefill] = useState(() => (editId ? {} : scanPrefillFromParams(new URLSearchParams(searchParams.toString()))));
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
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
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
    setForm((prev) => ({ ...prev, [field]: value }));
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
        setForm({
          brand: data.brand ?? "",
          name: data.name ?? "",
          color: data.color ?? "",
          colorHex: resolveDisplayHex(data) ?? "",
          finishes: Array.from(new Set(existingFinishes)),
          collection: data.collection ?? "",
          quantity: String(data.quantity ?? 1),
          status: data.status ?? "owned",
          purchasePrice: data.purchasePrice != null ? String(data.purchasePrice) : "",
          purchaseCurrency: data.purchaseCurrency ?? "",
          size: data.size ?? "",
          rating: data.rating ?? 0,
          notes: data.notes ?? "",
          tags: data.tags?.join(", ") ?? "",
        });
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const trimmedPrice = form.purchasePrice.trim();
    const parsedPrice = trimmedPrice ? Number(trimmedPrice) : null;
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setSubmitError("The purchase price must be a number, such as 12.50");
      return;
    }
    const currency = form.purchaseCurrency.trim().toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      setSubmitError("Currency must be a 3-letter code such as USD");
      return;
    }
    const hex = form.colorHex.trim() ? normalizeHexColor(form.colorHex) : null;
    if (form.colorHex.trim() && !hex) {
      setSubmitError("The color code must look like #C2185B. Pick a color, or clear the box.");
      return;
    }
    setSubmitting(true);
    // Editing sends null for emptied fields (price, currency, rating, notes, size, tags) so the API clears them; creating omits them.
    const emptyValue = isEditing ? null : undefined;
    const tags = form.tags.split(",").map((t) => t.trim()).filter(Boolean);
    // An owned polish saved with 0 bottles is archived, like − on the last bottle (D5c).
    const status = formStatusForSave(form.status, quantity);
    const shadeFields: PolishCreateRequest = {
      brand: form.brand,
      name: form.name,
      color: form.color,
      vendorHex: hex && form.colorHex !== originalHex ? hex : undefined,
      finish: legacyFinishForSubmit(),
      finishes: form.finishes,
      // Editing sends an emptied name too, so it is cleared.
      collection: isEditing ? form.collection.trim() : form.collection.trim() || undefined,
    };
    const payload: PolishUpdateRequest = {
      ...(catalogPolish ? {} : shadeFields),
      quantity,
      status,
      purchasePrice: parsedPrice === null ? emptyValue : Math.round(parsedPrice * 100) / 100,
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
    // `status`, not `form.status`: an owned polish saved with 0 bottles is archived, not an add.
    const intent: AddGuardIntent | null =
      status === "owned" ? "own" : status === "wishlist" ? "wishlist" : null;
    // Only guard a transition *into* owned/wishlist; re-saving an owned polish is not an add.
    if (intent && (!isEditing || originalStatus !== status)) {
      const finishes = [...form.finishes];
      await guardAdd({
        guardKey: editId ? shadeGuardKey(editId) : newShadeGuardKey(form.brand, form.name),
        shadeLabel: `${form.brand} ${form.name}`.trim(),
        status: isEditing ? originalStatus : null,
        intent,
        surface: isEditing ? "polish-form-edit" : "polish-form-create",
        loadDupes: editId
          ? () => getPolishDupes(editId)
          : async () =>
              // A brand-new shade has no id yet: compare the entered hex against the owned
              // shades with the shared dupe rule (no new endpoint needed).
              dupesForNewShade(
                { brand: form.brand, name: form.name, hex: hex ?? "", finishes },
                await listAllPolishes({ status: ["owned"] }),
                { finishTypes }
              ),
        proceed: (finalIntent) =>
          savePolish(finalIntent === "wishlist" ? { ...payload, status: "wishlist" } : payload),
        onCancel: () => setSubmitting(false),
      });
      return;
    }
    await savePolish(payload);
  }

  async function savePolish(payload: PolishUpdateRequest) {
    setSubmitting(true);
    try {
      if (isEditing && editId) {
        const updated = await updatePolish(editId, payload);
        // `archived=1` makes the detail page show the archive toast (reason / Undo).
        const archived = originalStatus && isArchivingChange({ status: originalStatus }, payload) ? "&archived=1" : "";
        router.push(
          `${detailHref(updated.id, listHref)}${archived}`
        );
      } else {
        const created = await createPolish({
          ...payload,
          brand: form.brand,
          name: form.name,
          color: form.color,
          ...(unansweredRef.current ? { retry: true } : {}),
        });
        if (created?.id && listHref === RAPID_ADD_HREF) {
          // Opened from Rapid Add: straight back to the next bottle, which says what was saved (#786).
          leaveManualSave(safeSessionStorage(), {
            captureId: scanPrefill.captureId,
            gtin: scanPrefill.barcode,
            shadeId: String(created.id),
            display: `${created.brand} — ${created.name}`,
            hex: resolveDisplayHex(created),
            status: created.status ?? undefined,
            quantity: created.quantity,
          });
          router.replace(listHref);
        } else if (created?.id) {
          router.push(
            detailHref(created.id, listHref)
          );
        } else {
          router.push(listHref);
        }
      }
    } catch (err: unknown) {
      unansweredRef.current = !(err instanceof ApiError) || err.status >= 500;
      setSubmitError(loadErrorMessage(err, "The polish could not be saved. Try again."));
    } finally {
      setSubmitting(false);
    }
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
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-pink-soft via-brand-lilac to-brand-purple"
        />
        <CardHeader>
          <CardTitle>Polish details</CardTitle>
          {!catalogPolish && <CardDescription>Brand, name and color are enough. The rest is optional.</CardDescription>}
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleSubmit}
            // A rejected field inside the folded section could not be shown: unfold it.
            onInvalidCapture={() => setMoreOpen(true)}
            autoComplete="off"
            className="space-y-4"
          >
            {!isEditing && scanPrefill.barcode && (
              <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                Scanned barcode <span className="font-mono font-semibold text-foreground">{scanPrefill.barcode}</span>{" "}
                is saved with this polish, so your next scan of the bottle finds it.
              </p>
            )}
            {catalogPolish ? (
              <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2">
                <ColorDot hex={originalHex} size="md" className="shrink-0" />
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
              <div className="space-y-2">
                <label htmlFor="brand" className="text-sm font-medium">
                  Brand <span className="text-destructive">*</span>
                </label>
                <Input id="brand" autoCapitalize="words" placeholder="e.g. OPI" value={form.brand} onChange={(e) => update("brand", e.target.value)} required />
              </div>
              <div className="space-y-2">
                <label htmlFor="name" className="text-sm font-medium">
                  Name <span className="text-destructive">*</span>
                </label>
                <Input id="name" autoCapitalize="words" placeholder="e.g. Big Apple Red" value={form.name} onChange={(e) => update("name", e.target.value)} required />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="color" className="text-sm font-medium">
                  Color <span className="text-destructive">*</span>
                </label>
                <Input
                  id="color"
                  placeholder="e.g. Red, Teal, Lavender"
                  value={form.color}
                  onChange={(e) => update("color", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="colorHex" className="text-sm font-medium">
                  Swatch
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
                    aria-label="Color code"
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
                <div>
                  <p className="text-xs text-muted-foreground">
                    Pick the closest color. Color search and the duplicate check use it.
                  </p>
                  <div className="mt-2 grid grid-cols-[repeat(auto-fill,2.25rem)] gap-2 pointer-coarse:grid-cols-[repeat(auto-fill,2.75rem)]">
                    {PRESET_SWATCHES.map((hex) => {
                      const isSelected = form.colorHex.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => update("colorHex", hex)}
                          className={`relative flex h-9 w-full max-w-11 items-center justify-center rounded-xl border transition-colors pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isSelected
                              ? "border-brand-purple ring-2 ring-brand-purple ring-offset-2 ring-offset-background"
                              : "border-transparent hover:border-brand-lilac/60"
                          }`}
                          aria-label={`Use color ${hex}`}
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
                    Quantity, status, rating, price, notes and tags
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn("ml-auto size-4 shrink-0 text-muted-foreground transition-transform", moreOpen && "rotate-180")}
                />
              </summary>
              <div className="space-y-4 pb-4 pt-2">
            {!catalogPolish && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="collection" className="text-sm font-medium">
                  Collection
                </label>
                <Input
                  id="collection"
                  placeholder="e.g. Spring 2026"
                  value={form.collection}
                  onChange={(e) => update("collection", e.target.value)}
                />
              </div>
            </div>
            )}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <label htmlFor="quantity" className="text-sm font-medium">
                  Quantity
                </label>
                <Input
                  id="quantity"
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={minQuantity}
                  value={form.quantity}
                  aria-describedby={isEditing && quantity === 0 ? "quantity-archive-hint" : undefined}
                  onChange={(e) => update("quantity", e.target.value)}
                  // An emptied box shows what would be saved once the user moves on.
                  onBlur={() => update("quantity", String(quantity))}
                />
                {isEditing && quantity === 0 && form.status === "owned" && (
                  <p id="quantity-archive-hint" className="text-xs text-muted-foreground">
                    Saving with 0 bottles archives this polish.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="size" className="text-sm font-medium">
                  Size
                </label>
                <Input
                  id="size"
                  placeholder="e.g. 15ml"
                  value={form.size}
                  onChange={(e) => update("size", e.target.value)}
                />
              </div>
              <div className="col-span-2 space-y-2 sm:col-span-1">
                <span id="rating-label" className="text-sm font-medium">
                  Rating
                </span>
                <div className="relative flex flex-wrap items-center gap-x-3 overflow-hidden rounded-xl border border-brand-lilac/40 bg-card px-3 py-2 shadow-sm">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 opacity-30 [background:linear-gradient(120deg,rgba(248,211,226,0.6),rgba(156,123,255,0.35))]"
                  />
                  <div role="group" aria-labelledby="rating-label" className="relative flex gap-1 pointer-coarse:gap-0">
                    {RATING_STARS.map((star) => {
                      const isActive = star <= form.rating;
                      return (
                        <button
                          key={star}
                          type="button"
                          onClick={() => update("rating", form.rating === star ? 0 : star)}
                          className={`relative z-10 rounded-full p-1 transition-transform pointer-coarse:p-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isActive
                              ? "scale-105 drop-shadow-[0_6px_20px_rgba(158,91,255,0.35)]"
                              : "opacity-70 hover:opacity-100"
                          }`}
                          aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
                          aria-pressed={isActive}
                        >
                          <GradientStar active={isActive} gradientId={`rating-star-${star}`} />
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
              <div className="col-span-2 space-y-2 sm:col-span-1">
                <label htmlFor="status" className="text-sm font-medium">
                  Status
                </label>
                <Select
                  value={form.status}
                  onValueChange={(value) => update("status", value)}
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
              <div className="space-y-2">
                <label htmlFor="purchasePrice" className="text-sm font-medium">
                  Purchase price
                </label>
                <Input
                  id="purchasePrice"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="e.g. 12.50"
                  value={form.purchasePrice}
                  onChange={(e) => update("purchasePrice", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="purchaseCurrency" className="text-sm font-medium">
                  Currency
                </label>
                <Input
                  id="purchaseCurrency"
                  placeholder="e.g. USD"
                  maxLength={3}
                  value={form.purchaseCurrency}
                  onChange={(e) => update("purchaseCurrency", e.target.value.toUpperCase())}
                />
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="notes" className="text-sm font-medium">
                Notes
              </label>
              <textarea
                id="notes"
                rows={3}
                placeholder="Formula notes, number of coats, etc."
                value={form.notes}
                onChange={(e) => update("notes", e.target.value)}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="tags" className="text-sm font-medium">
                Tags
              </label>
              <Input
                id="tags"
                placeholder="Comma-separated: favorite, indie, spring"
                value={form.tags}
                onChange={(e) => update("tags", e.target.value)}
              />
            </div>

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
                className="bg-gradient-brand text-white shadow-glow-brand hover:opacity-90 disabled:opacity-60"
              >
                {submitting ? "Saving…" : isEditing ? "Save Changes" : "Save Polish"}
              </Button>
              <Button
                type="button"
                variant="outline"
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

function GradientStar({ active, gradientId }: { active: boolean; gradientId: string }) {
  return (
    <svg viewBox="0 0 24 24" role="presentation" className="size-6 drop-shadow-sm" aria-hidden>
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="oklch(0.852 0.107 341.3)" />
          <stop offset="100%" stopColor="oklch(0.546 0.275 290.7)" />
        </linearGradient>
      </defs>
      <polygon
        points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"
        fill={active ? `url(#${gradientId})` : "transparent"}
        stroke={active ? "oklch(0.546 0.275 290.7)" : "oklch(0.785 0.128 299.5)"}
        strokeWidth={active ? 1.2 : 1}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
