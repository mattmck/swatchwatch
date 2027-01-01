import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { isOwnedPolish, POLISH_MAX_QUANTITY, type FinishType, type PolishCreateResponse, type PolishStatus } from "swatchwatch-shared";
import { createPolish, errorMessage, getHeldPolish, listAllPolishes, listReferenceFinishTypes } from "@/api/client";
import { FeatureGate } from "@/components/feature-gate";
import { ColorField, Field, FinishField, FormInput, QuantityStepper, StarRating } from "@/components/polish-form-fields";
import { AppText, Button, Card, Chip, ErrorBanner, Notice } from "@/components/ui";
import { confirmAlreadyOwned, confirmDupes } from "@/lib/add-guard";
import { outcomeUnknown } from "@/lib/collection-writes";
import { similarText, splitDupes } from "@/lib/dupes";
import { manualFormAlwaysOpen } from "@/lib/entry-points";
import {
  asWishlistRequest,
  buildCreateRequest,
  buildFinishOptions,
  clampQuantity,
  dupesForNewShade,
  hasErrors,
  initialManualAddForm,
  manualAddPrefillFromParams,
  namedPolish,
  nextRating,
  validateManualAdd,
  type ManualAddErrors,
  type ManualAddForm,
} from "@/lib/manual-add";
import { isEarlierTry, savedMessage, savedOf } from "@/lib/saved-message";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useTheme } from "@/theme/theme";

const GUARD_TIMEOUT_MS = 2000;

/** What the add guard reads; a slow or failed load never blocks the add (null). */
function forGuard<T>(load: Promise<T>): Promise<T | null> {
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), GUARD_TIMEOUT_MS));
  return Promise.race([load.catch(() => null), timeout]);
}

/**
 * Manual "Add a polish" (web: `/polishes/new`), for a bottle the catalog doesn't know. Opened
 * from Rapid Add's "Not in the catalog" verdict (with the scanned barcode and any typed brand /
 * shade) and from Search's empty result (with the query as the name). The barcode is sent with
 * the new polish so the API remembers it for this user (`user_shade_barcode`) and the next scan
 * matches. Before saving, owned near-dupes of the entered color are shown (add guard, computed
 * on device like the web form), and a polish already owned under the same brand + name is asked
 * about: another bottle, or its own screen. Nothing is saved until the user taps Add. The same add
 * after a lost answer is sent as a repeat (`retry`), so it adds no second bottle, and what is said
 * afterwards is what the API answered. As a plain form (no scan or
 * name to start from) it depends on the "Add by hand" feature.
 */
export default function NewPolishRoute() {
  const params = useLocalSearchParams<FormParams>();
  return manualFormAlwaysOpen(params) ? (
    <NewPolishScreen />
  ) : (
    <FeatureGate name="manualAdd">
      <NewPolishScreen />
    </FeatureGate>
  );
}

type FormParams = {
  barcode?: string;
  barcodeFormat?: string;
  brand?: string;
  name?: string;
  capture?: string;
};

function NewPolishScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<FormParams>();
  const [prefill, setPrefill] = useState(() => manualAddPrefillFromParams(params));
  const [form, setForm] = useState<ManualAddForm>(() => initialManualAddForm(prefill));
  const [errors, setErrors] = useState<ManualAddErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [finishTypes, setFinishTypes] = useState<FinishType[] | null>(null);
  const [saved, setSaved] = useState<{ polish: PolishCreateResponse; asked: PolishStatus; repeated: boolean; savedEarlier: boolean; similarCount: number } | null>(null);
  /** The polishes whose add got no answer, by name: they may be saved, so adding one again is a repeat. */
  const unanswered = useRef(new Set<string>());
  const isMounted = useIsMounted();

  useEffect(() => {
    let cancelled = false;
    listReferenceFinishTypes()
      .then((res) => {
        if (!cancelled) setFinishTypes(res.finishTypes);
      })
      .catch(() => {
        // The built-in finishes stand in (same fallback as the web).
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);

  function update<K extends keyof ManualAddForm>(field: K, value: ManualAddForm[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field in errors) setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  async function submit() {
    setSubmitError(null);
    const found = validateManualAdd(form);
    setErrors(found);
    if (hasErrors(found)) return;
    setSubmitting(true);
    try {
      let request = buildCreateRequest(form, prefill);
      // `held` is the polish the API says this add would take: only it knows a brand's other names (#1127).
      const [owned, held] = await Promise.all([
        forGuard(listAllPolishes({ status: ["owned"] })),
        forGuard(getHeldPolish(request).then((answer) => answer.polish)),
      ]);
      const repeated = unanswered.current.has(namedPolish(form));
      // A repeat can find what the first try saved: not a polish to ask about, but the answer to wait for.
      const existing = !repeated && held && isOwnedPolish(held) ? held : null;
      if (existing) {
        const choice = await confirmAlreadyOwned(`${existing.brand} ${existing.name}`, form.status === "owned" ? form.quantity : null);
        if (choice === "view") router.replace({ pathname: "/polishes/[id]", params: { id: existing.id } });
        if (choice !== "another") return;
      }
      // Add guard (#266): a brand-new shade has no id, so compare the entered color against
      // the owned collection with the shared dupe rule (skipped without a color). Only a close one asks.
      let similarCount = 0;
      if (request.vendorHex) {
        const dupes = owned
          ? dupesForNewShade({ brand: form.brand, name: form.name, hex: request.vendorHex, finishes: form.finishes }, owned, {
              finishTypes,
              held,
            })
          : null;
        const choice = await confirmDupes(dupes, form.status);
        if (choice === "cancel") return;
        if (choice === "wishlist") request = asWishlistRequest(request);
        similarCount = splitDupes(dupes).similarCount;
      }
      let polish: PolishCreateResponse;
      try {
        polish = await createPolish(repeated ? { ...request, retry: true } : request);
      } catch (err) {
        if (outcomeUnknown(err)) unanswered.current.add(namedPolish(form));
        throw err;
      }
      const savedEarlier = Boolean(request.captureId) && isEarlierTry(polish, form, unanswered.current);
      if (request.captureId) unanswered.current.clear();
      else unanswered.current.delete(namedPolish(form));
      if (isMounted()) setSaved({ polish, asked: request.status ?? "owned", repeated, savedEarlier, similarCount });
    } catch (err) {
      if (!isMounted()) return;
      const message = errorMessage(err, "Couldn't add the polish.");
      setSubmitError(unanswered.current.has(namedPolish(form)) ? `${message} It may be saved already. If you try again, it won't be added twice.` : message);
    } finally {
      if (isMounted()) setSubmitting(false);
    }
  }

  /** The next one is not from the scan this form was opened with. */
  function addAnother() {
    setPrefill({});
    setForm(initialManualAddForm({}));
    setSaved(null);
  }

  if (saved) {
    const { title, text } = savedMessage(saved.polish, savedOf(saved.polish), saved);
    return (
      <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}>
        <Card testID="manual-add-saved">
          <AppText variant="heading" accessibilityRole="header">
            {title}
          </AppText>
          <Notice message={text} />
          {/* Compared with the color typed, which is not the catalog's or that of an earlier try. */}
          {saved.similarCount > 0 && savedOf(saved.polish).as === "private" && !savedOf(saved.polish).alreadyHeld && (
            <AppText variant="small" muted testID="manual-add-similar">
              {similarText(saved.similarCount)}.
            </AppText>
          )}
        </Card>
        <Button title="View polish" variant="brand" onPress={() => router.replace({ pathname: "/polishes/[id]", params: { id: saved.polish.id } })} />
        <Button title="Add another polish" variant="outline" onPress={addAnother} />
        <Button title="Done" variant="ghost" onPress={() => router.back()} />
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }} keyboardShouldPersistTaps="handled">
        <AppText muted>Not in the catalog? Add it yourself. It stays private to you until it&apos;s reviewed.</AppText>

        {prefill.barcode && (
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3) }}>
              <Ionicons name="barcode-outline" size={28} color={theme.colors.primary} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="label" muted>
                  Scanned barcode
                </AppText>
                <AppText style={{ fontVariant: ["tabular-nums"], fontWeight: "600" }} testID="manual-add-barcode">
                  {prefill.barcode}
                </AppText>
                <AppText variant="tiny" muted>
                  Saved with this polish so your next scan finds it. Only you see it.
                </AppText>
              </View>
            </View>
          </Card>
        )}

        <Field label="Brand" required error={errors.brand}>
          <FormInput
            accessibilityLabel="Brand"
            value={form.brand}
            onChangeText={(v) => update("brand", v)}
            placeholder="e.g. Holo Taco"
            autoCapitalize="words"
            invalid={Boolean(errors.brand)}
          />
        </Field>

        <Field label="Shade name" required error={errors.name}>
          <FormInput
            accessibilityLabel="Shade name"
            value={form.name}
            onChangeText={(v) => update("name", v)}
            placeholder="e.g. Scattered Holo Taco"
            autoCapitalize="words"
            invalid={Boolean(errors.name)}
          />
        </Field>

        <FinishField finishOptions={finishOptions} selected={form.finishes} onChange={(next) => update("finishes", next)} />

        <ColorField
          hex={form.hex}
          colorName={form.colorName}
          finishes={form.finishes}
          error={errors.hex}
          onHexChange={(v) => update("hex", v)}
          onColorNameChange={(v) => update("colorName", v)}
        />

        <Field label="Status">
          <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
            <Chip label="I own it" selected={form.status === "owned"} onPress={() => update("status", "owned")} />
            <Chip label="Wishlist" selected={form.status === "wishlist"} onPress={() => update("status", "wishlist")} />
          </View>
        </Field>

        {form.status === "owned" && (
          <Field label="Bottles" error={errors.quantity}>
            <QuantityStepper value={form.quantity} max={POLISH_MAX_QUANTITY} onChange={(next) => update("quantity", clampQuantity(next))} />
          </Field>
        )}

        <Field label="Rating" error={errors.rating}>
          <StarRating value={form.rating} onChange={(star) => update("rating", nextRating(form.rating, star))} />
        </Field>

        <Field label="Notes" error={errors.notes}>
          <FormInput
            accessibilityLabel="Notes"
            value={form.notes}
            onChangeText={(v) => update("notes", v)}
            placeholder="Where you bought it, how many coats…"
            multiline
            invalid={Boolean(errors.notes)}
            style={{ minHeight: 88, textAlignVertical: "top" }}
          />
        </Field>

        {Object.values(errors).some(Boolean) && (
          <AppText variant="small" style={{ color: theme.colors.destructive }}>
            Check the highlighted fields.
          </AppText>
        )}
        {submitError && <ErrorBanner message={submitError} />}

        <Button
          title={form.status === "owned" ? "Add to collection" : "Add to wishlist"}
          variant="brand"
          loading={submitting}
          disabled={submitting}
          onPress={() => void submit()}
          testID="manual-add-submit"
        />
        <Button title="Cancel" variant="ghost" disabled={submitting} onPress={() => router.back()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
