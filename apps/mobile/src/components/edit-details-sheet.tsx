import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { currencyForPrice, currencyNote, POLISH_MAX_QUANTITY, resolveShownOwnFinishes, type FinishType, type Polish, type PolishUpdateRequest } from "swatchwatch-shared";
import { listReferenceFinishTypes } from "@/api/client";
import { buildFinishOptions } from "@/lib/manual-add";
import { finishLabel } from "@/lib/finishes";
import {
  buildEditPatch,
  changedMeanwhileMessage,
  clampQuantity,
  currencyOptions,
  draftFor,
  hasEditErrors,
  initialEditForm,
  nextEditRating,
  placeOf,
  startsWithOneBottle,
  validateEditForm,
  type PolishEditErrors,
  type PolishEditForm,
} from "@/lib/polish-edit";
import { holdsBottles, localIsoDate, POLISH_STATUS_LABELS, statusChoicesFor } from "@/lib/status";
import { useTheme } from "@/theme/theme";
import { ColorField, Field, FinishField, FormInput, QuantityStepper, StarRating } from "./polish-form-fields";
import { AppText, Button, Card, Chip, ErrorBanner } from "./ui";

/**
 * "Edit details" sheet on the polish detail screen (web: the edit mode of `/polishes/new`):
 * status and bottles (a polish that comes back from the wishlist or the archive starts at one, and the
 * sheet says so), rating, notes, purchase price + currency + date. Brand, shade name,
 * finishes and color belong to the shared catalog row, so they are shown read-only, except for
 * the caller's own private shade (`polish.ownSubmitted`), which its creator may keep correcting
 * (catalog write rule, #224). A saved rating or purchase date can be cleared.
 */
export function EditDetailsSheet(props: {
  visible: boolean;
  polish: Polish;
  /** Form to start from (the polish's values, or the draft of a save that failed). */
  initialForm: PolishEditForm;
  /** The currency the sheet first offered for a polish without one: left alone, it is not the user's choice. */
  offeredCurrency: string;
  /** Field errors to show on opening (e.g. the shade name of a rename the API refused). */
  initialErrors?: PolishEditErrors;
  /** Why the last save of this draft did not work. */
  failure?: string | null;
  onClose: () => void;
  /** Called with the validated patch; the screen saves it optimistically. */
  onSave: (patch: PolishUpdateRequest, form: PolishEditForm) => void;
}) {
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      {/* Mounted only while open, so every opening starts from the given form. */}
      {props.visible && <SheetBody {...props} />}
    </Modal>
  );
}

function SheetBody({ polish, initialForm, offeredCurrency, initialErrors, failure, onClose, onSave }: Parameters<typeof EditDetailsSheet>[0]) {
  const theme = useTheme();
  const [form, setForm] = useState<PolishEditForm>(initialForm);
  /** The polish the form was made from. When it is changed elsewhere the draft goes on from what it is now. */
  const [base, setBase] = useState(polish);
  const [changed, setChanged] = useState<string | null>(null);
  const problem = changed ?? failure;
  if (polish !== base) {
    setBase(polish);
    if (placeOf(polish) !== placeOf(base)) setChanged(changedMeanwhileMessage(polish));
    setForm(draftFor(form, base, polish));
  }
  /** A currency was tapped. The one the sheet offers, or took from the price, is not the user's choice (#1132). */
  const [currencyTapped, setCurrencyTapped] = useState(!polish.purchaseCurrency && initialForm.currency !== offeredCurrency);
  const currencyChosen = currencyTapped || Boolean(polish.purchaseCurrency);
  const [errors, setErrors] = useState<PolishEditErrors>(initialErrors ?? {});
  const finishes = resolveShownOwnFinishes(polish);
  const ownShade = Boolean(polish.ownSubmitted);
  const [finishTypes, setFinishTypes] = useState<FinishType[] | null>(null);
  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);

  useEffect(() => {
    if (!ownShade) return;
    let cancelled = false;
    listReferenceFinishTypes()
      .then((res) => {
        if (!cancelled) setFinishTypes(res.finishTypes);
      })
      .catch(() => {
        // The built-in finishes stand in (same fallback as the add form).
      });
    return () => {
      cancelled = true;
    };
  }, [ownShade]);

  const savedOptions = currencyOptions(polish.purchaseCurrency);
  const currencyChoices = !form.currency || savedOptions.includes(form.currency) ? savedOptions : [form.currency, ...savedOptions];
  const priceNote = currencyNote(form.price, { currency: form.currency, chosen: currencyChosen });

  function update<K extends keyof PolishEditForm>(field: K, value: PolishEditForm[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field in errors) setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function save() {
    const found = validateEditForm(form, polish, localIsoDate());
    setErrors(found);
    if (hasEditErrors(found)) return;
    const patch = buildEditPatch(form, polish, initialEditForm(polish, polish.purchaseCurrency ?? offeredCurrency));
    if (!patch) {
      onClose();
      return;
    }
    onSave(patch, form);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: theme.spacing(4),
            paddingVertical: theme.spacing(2),
          }}
        >
          <Button title="Cancel" variant="ghost" compact onPress={onClose} />
          <AppText variant="heading" accessibilityRole="header">
            Edit details
          </AppText>
          <Button title="Save" variant="brand" compact onPress={save} testID="edit-details-save" />
        </View>
        <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }} keyboardShouldPersistTaps="handled">
          {problem && <ErrorBanner message={problem} testID="edit-failure" />}
          {ownShade ? (
            <>
              <AppText variant="small" muted>
                This is your own private polish, so you can correct its details until it&apos;s reviewed.
              </AppText>
              <Field label="Brand" required error={errors.brand}>
                <FormInput accessibilityLabel="Brand" value={form.brand} onChangeText={(v) => update("brand", v)} autoCapitalize="words" invalid={Boolean(errors.brand)} />
              </Field>
              <Field label="Shade name" required error={errors.name}>
                <FormInput accessibilityLabel="Shade name" value={form.name} onChangeText={(v) => update("name", v)} autoCapitalize="words" invalid={Boolean(errors.name)} />
              </Field>
              <FinishField finishOptions={finishOptions} selected={form.finishes} onChange={(next) => update("finishes", next)} />
              <ColorField
                hex={form.hex}
                colorName={form.colorName}
                finishes={form.finishes}
                error={errors.hex}
                allowClear={!polish.vendorHex}
                onHexChange={(v) => update("hex", v)}
                onColorNameChange={(v) => update("colorName", v)}
              />
            </>
          ) : (
            <Card>
              <AppText style={{ fontWeight: "600" }}>
                {polish.brand} · {polish.name}
              </AppText>
              {finishes.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5) }}>
                  {finishes.map((finish) => (
                    <Chip key={finish} label={finishLabel(finish)} />
                  ))}
                </View>
              )}
              <AppText variant="tiny" muted>
                Catalog details are shared, so brand, shade, finishes and color can&apos;t be changed here.
              </AppText>
            </Card>
          )}

          <Field label="Rating" error={errors.rating}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <View style={{ flex: 1 }}>
                <StarRating value={form.rating} onChange={(star) => update("rating", nextEditRating(form.rating, star))} />
              </View>
              {form.rating > 0 && <Button title="Clear" variant="ghost" compact accessibilityLabel="Clear rating" onPress={() => update("rating", 0)} />}
            </View>
          </Field>

          {polish.status && (
            <Field label="Status">
              <View accessibilityRole="radiogroup" accessibilityLabel="Status" style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>
                {statusChoicesFor(polish.status).map((status) => (
                  <Chip key={status} label={POLISH_STATUS_LABELS[status]} role="radio" selected={form.status === status} onPress={() => update("status", status)} />
                ))}
              </View>
            </Field>
          )}

          {holdsBottles(form.status) && (
            <Field
              label="Bottles"
              error={errors.quantity}
              hint={
                startsWithOneBottle(polish.status, form.status)
                  ? "This polish held no bottles. Starting at 1; change it if you have more."
                  : "Out of this polish? Set its status to Archived."
              }
            >
              <QuantityStepper value={form.quantity} max={POLISH_MAX_QUANTITY} onChange={(next) => update("quantity", clampQuantity(next))} />
            </Field>
          )}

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

          <Field label="Price paid" error={errors.price} hint="Per bottle. Leave empty for none.">
            <FormInput
              value={form.price}
              onChangeText={(v) => {
                update("price", v);
                update("currency", currencyForPrice(v, { currency: form.currency, chosen: currencyChosen }, offeredCurrency));
              }}
              placeholder="12.50"
              keyboardType="decimal-pad"
              accessibilityLabel="Price paid"
              invalid={Boolean(errors.price)}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>
              {currencyChoices.map((code) => (
                <Chip
                  key={code}
                  label={code}
                  selected={form.currency === code}
                  onPress={() => {
                    setCurrencyTapped(true);
                    update("currency", code);
                  }}
                />
              ))}
            </View>
            {priceNote && (
              <AppText variant="tiny" muted accessibilityLiveRegion="polite" testID="currency-note">
                {priceNote}
              </AppText>
            )}
          </Field>

          <Field label="Purchase date" error={errors.purchaseDate} hint="YYYY-MM-DD">
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <View style={{ flex: 1 }}>
                <FormInput
                  value={form.purchaseDate}
                  onChangeText={(v) => update("purchaseDate", v)}
                  placeholder="2026-03-04"
                  keyboardType="numbers-and-punctuation"
                  maxLength={10}
                  accessibilityLabel="Purchase date"
                  invalid={Boolean(errors.purchaseDate)}
                />
              </View>
              <Button title="Today" variant="outline" compact onPress={() => update("purchaseDate", localIsoDate())} />
              {form.purchaseDate !== "" && (
                <Button title="Clear" variant="ghost" compact accessibilityLabel="Clear purchase date" onPress={() => update("purchaseDate", "")} />
              )}
            </View>
          </Field>

          {hasEditErrors(errors) && (
            <AppText variant="small" style={{ color: theme.colors.destructive }}>
              Check the highlighted fields.
            </AppText>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
