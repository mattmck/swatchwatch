import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  STORAGE_PLACES_MAX,
  canHavePlace,
  conflictBody,
  findPlaceByName,
  livesInText,
  moveUndoneMessage,
  movedMessage,
  parseStoragePlaceName,
  placeOfPolish,
  polishCount,
  suggestPlaceName,
  type Polish,
  type StoragePlaceAssignResponse,
  type StoragePlaceErrorResponse,
  type StoragePlaceRef,
} from "swatchwatch-shared";
import { assignStoragePlace, createStoragePlace, errorMessage } from "@/api/client";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useStoragePlaces } from "@/lib/use-storage-places";
import { useUserFeatures } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";
import { FormInput } from "./polish-form-fields";
import { AppText, Button, Card, CenteredState, ErrorBanner, MIN_TOUCH_TARGET, Notice } from "./ui";

interface MoveUndo {
  answer: StoragePlaceAssignResponse;
  to: StoragePlaceRef | null;
  from: StoragePlaceRef | null;
}

/**
 * "Lives in: Bin 3" with Change on the polish screen (#1117), as on the web: the sheet has the user's places in
 * their order, "No place" and "New place". `onMoved` hears where it lives now, before the screen reads it again.
 */
export function PlaceLine({ polish, onMoved }: { polish: Polish; onMoved: (place: StoragePlaceRef | null) => void }) {
  const { storagePlaces } = useUserFeatures();
  const theme = useTheme();
  const isMounted = useIsMounted();
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<{ text: string; undo?: MoveUndo } | null>(null);
  const [undoing, setUndoing] = useState(false);
  /** The sheet stays while its choice, or a new place, is on its way: closed, nobody would hear that it failed. */
  const [sheetBusy, setSheetBusy] = useState(false);
  const close = () => {
    if (!sheetBusy) setOpen(false);
  };
  const [error, setError] = useState<string | null>(null);
  if (!storagePlaces || !canHavePlace(polish.status)) return null;
  const place = placeOfPolish(polish);

  /** Rejects when nothing was written: the sheet says so, because this line is behind it. */
  async function move(to: StoragePlaceRef | null) {
    const answer = await assignStoragePlace({ shadeIds: [polish.id], storagePlaceId: to?.id ?? null });
    if (!isMounted()) return;
    setOpen(false);
    setError(null);
    const { title, description } = movedMessage(answer, to, `${polish.brand} ${polish.name}`);
    setSaid({ text: answer.skipped ? `${title}. ${description}` : `${title}.`, undo: answer.moved ? { answer, to, from: place } : undefined });
    if (!answer.skipped) onMoved(to);
  }

  async function undo({ answer, to, from }: MoveUndo) {
    setUndoing(true);
    setError(null);
    try {
      const undone = await assignStoragePlace({ moves: answer.undo, onlyFrom: to?.id ?? null });
      if (!isMounted()) return;
      const { title, description } = moveUndoneMessage(undone);
      const isBack = undone.moved + undone.already > 0;
      setSaid({ text: isBack ? "Put back." : `${title}. ${description ?? ""}`.trim() });
      if (isBack) onMoved(from);
    } catch (err) {
      if (isMounted()) setError(errorMessage(err, "Undo didn't work. Try again."));
    } finally {
      if (isMounted()) setUndoing(false);
    }
  }

  return (
    <Card testID="place-line">
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
        <AppText style={{ flex: 1 }} muted={!place}>
          {livesInText(place)}
        </AppText>
        <Button
          title={place ? "Change" : "Choose"}
          variant="outline"
          compact
          accessibilityLabel={place ? `Change where ${polish.name} lives` : `Choose where ${polish.name} lives`}
          disabled={undoing}
          onPress={() => setOpen(true)}
        />
      </View>
      {said && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
          <View style={{ flex: 1 }}>
            <Notice message={said.text} testID="place-moved" />
          </View>
          {said.undo && (
            <Button title="Undo" accessibilityLabel="Undo the move" variant="ghost" compact loading={undoing} onPress={() => void undo(said.undo!)} />
          )}
        </View>
      )}
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
        {/* Mounted only while open, so every opening starts anew. */}
        {open && <PlaceSheet name={`${polish.brand} ${polish.name}`} current={place} onPick={move} onBusy={setSheetBusy} onClose={close} />}
      </Modal>
    </Card>
  );
}

function PlaceSheet({
  name,
  current,
  onPick,
  onBusy,
  onClose,
}: {
  name: string;
  current: StoragePlaceRef | null;
  onPick: (place: StoragePlaceRef | null) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const isMounted = useIsMounted();
  const { places, known, error: loadError, retry } = useStoragePlaces();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const naming = known && (draft !== null || places.length === 0);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (!isMounted()) return;
      // A place that is gone, say: the list is read again, so it shows what there is.
      retry();
      setError(errorMessage(err, "That could not be saved. Try again."));
    } finally {
      // Also when the sheet is closed by now: the next one starts free.
      onBusy(false);
      if (isMounted()) setBusy(false);
    }
  }

  async function add() {
    const parsed = parseStoragePlaceName(draft ?? "");
    if (!parsed.ok) return setError(parsed.error);
    await run(async () => {
      // The name of one there is: that is the place that was meant.
      let place: StoragePlaceRef | undefined = findPlaceByName(places, parsed.name);
      if (!place) {
        try {
          place = (await createStoragePlace({ name: parsed.name })).place;
        } catch (err) {
          place = conflictBody<StoragePlaceErrorResponse>(err, "place_name_taken")?.place;
          if (!place) throw err;
        }
      }
      await onPick(place);
    });
  }

  const row = (key: string, label: string, note: string | null, selected: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: busy }}
      accessibilityLabel={[label, note].filter(Boolean).join(", ")}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: MIN_TOUCH_TARGET + 4,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing(3),
        paddingHorizontal: theme.spacing(4),
        paddingVertical: theme.spacing(2),
        backgroundColor: pressed ? theme.colors.muted : "transparent",
      })}
    >
      <AppText style={{ flex: 1, fontWeight: selected ? "700" : "400" }}>{label}</AppText>
      {note ? (
        <AppText variant="tiny" muted>
          {note}
        </AppText>
      ) : null}
      {selected ? <AppText style={{ color: theme.colors.primary }}>✓</AppText> : null}
    </Pressable>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2), paddingHorizontal: theme.spacing(4), paddingVertical: theme.spacing(2) }}>
          <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
            Where does it live?
          </AppText>
          <Button title="Close" variant="ghost" compact disabled={busy} onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ gap: theme.spacing(3), paddingBottom: theme.spacing(6) }} keyboardShouldPersistTaps="handled">
          <AppText muted style={{ paddingHorizontal: theme.spacing(4) }}>
            {name}
          </AppText>
          {(error ?? loadError) && (
            <View style={{ paddingHorizontal: theme.spacing(4) }}>
              <ErrorBanner message={(error ?? loadError) as string} onRetry={error ? undefined : retry} onDismiss={error ? () => setError(null) : undefined} />
            </View>
          )}
          {!known && !loadError && <CenteredState loading />}
          {places.length > 0 && (
            <View>
              {places.map((place) => row(place.id, place.name, polishCount(place.count), current?.id === place.id, () => void run(() => onPick(place))))}
              {row("none", "No place", null, current === null, () => void run(() => onPick(null)))}
            </View>
          )}
          {naming ? (
            <View style={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}>
              {places.length === 0 && (
                <AppText variant="small" muted>
                  Name the first bin, box or drawer. You can add more later.
                </AppText>
              )}
              <FormInput
                accessibilityLabel="Name of the new place"
                autoFocus
                value={draft ?? ""}
                placeholder="Bin 1, top drawer, in my bag…"
                editable={!busy}
                returnKeyType="done"
                onChangeText={(text) => {
                  setDraft(text);
                  setError(null);
                }}
                onSubmitEditing={() => void add()}
              />
              <Button title="Add and use it" loading={busy} onPress={() => void add()} />
            </View>
          ) : known && places.length < STORAGE_PLACES_MAX ? (
            <View style={{ paddingHorizontal: theme.spacing(4) }}>
              <Button title="New place" variant="outline" disabled={busy} onPress={() => setDraft(suggestPlaceName(places))} />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
