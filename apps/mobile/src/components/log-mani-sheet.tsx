import { Image } from "expo-image";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  MAX_MANICURE_NOTES_LENGTH,
  MAX_MANICURE_POLISHES,
  canLogAsWorn,
  NAIL_PHOTO_MAX_EDGE,
  type Manicure,
  type ManicureLook,
  type Polish,
} from "swatchwatch-shared";
import { createManicure, errorMessage, listPolishes, updateManicure, uploadManicurePhoto } from "@/api/client";
import { newClientRequestId } from "@/lib/client-request-id";
import { createFormLog, lookOfMani } from "@/lib/log-mani";
import { lookAtManisAgain, outcomeUnknown } from "@/lib/collection-writes";
import { confirmDestructive, pickPreparedPhoto, type PhotoSource } from "@/lib/pick-photo";
import {
  addEntry,
  buildManiRequest,
  closeManiQuestion,
  cycleRole,
  dotOf,
  entryFromPolish,
  isManiDraftChanged,
  maniLoggedText,
  removeEntry,
  ROLE_LABELS,
  shiftDate,
  validateManiForm,
  type ManiEntry,
} from "@/lib/mani";
import { localIsoDate } from "@/lib/status";
import { useUserFeatures } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";
import { useFeatureHold } from "./feature-hold";
import { PhotoErrorBanner } from "./photo-error";
import { LookLine } from "./look-line";
import { ColorDot } from "./swatch";
import { AppText, Button, Chip, ErrorBanner, MIN_TOUCH_TARGET, Notice } from "./ui";

/**
 * "Log a mani" sheet (web: `mani-log-form.tsx`): polishes with roles (tap a role to cycle),
 * the date worn, notes. Polishes come from the owned collection via a text filter, so a mani
 * can only reference polishes the caller owns, as on the web.
 *
 * The photo is uploaded once the mani is saved. If only that fails, the sheet stays open and says
 * so, with the photo still there to try again, until the user goes on without it.
 *
 * Every way of closing (Cancel, swiping down, Android back) goes through one question when something
 * would be lost, and does nothing while it saves (#1013, web: `mani-log-form.tsx`).
 */
export function LogManiSheet(props: {
  visible: boolean;
  initialPolish?: Polish | null;
  /** Entries to start with (Looks' "Wear this"); wins over `initialPolish`. */
  initialEntries?: readonly ManiEntry[];
  /** The look it is logged from, kept with the mani while at least one of the look's polishes is in it. */
  look?: ManicureLook;
  onClose: () => void;
  /** `withoutPhoto`: the user went on after the photo could not be saved. */
  onLogged: (mani: Manicure, outcome: { withoutPhoto: boolean }) => void;
}) {
  /** What the system's own way of closing (swipe, Android back) does right now; the body knows. */
  const requestClose = useRef(props.onClose);
  // Switching the feature off meanwhile must not throw away what was filled in; the save still works.
  useFeatureHold(props.visible);
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => requestClose.current()}>
      {/* Mounted only while open, so every opening starts from a fresh form. */}
      {props.visible && (
        <SheetBody
          initialPolish={props.initialPolish}
          initialEntries={props.initialEntries}
          look={props.look}
          onClose={props.onClose}
          onLogged={props.onLogged}
          requestClose={requestClose}
        />
      )}
    </Modal>
  );
}

function SheetBody({
  initialPolish,
  initialEntries,
  look,
  onClose,
  onLogged,
  requestClose,
}: {
  initialPolish?: Polish | null;
  initialEntries?: readonly ManiEntry[];
  look?: ManicureLook;
  onClose: () => void;
  onLogged: (mani: Manicure, outcome: { withoutPhoto: boolean }) => void;
  requestClose: RefObject<() => void>;
}) {
  const theme = useTheme();
  const features = useUserFeatures();
  /** The form as it was opened. */
  const [start] = useState(() => ({
    entries: initialEntries ? [...initialEntries] : initialPolish ? [entryFromPolish(initialPolish)] : [],
    wornOn: localIsoDate(),
    notes: "",
    photo: null,
  }));
  const [entries, setEntries] = useState<ManiEntry[]>(start.entries);
  /** One id for this mani, whatever number of attempts it takes. */
  const [logForm] = useState(() => createFormLog(newClientRequestId(), { create: createManicure, update: updateManicure }, look));
  const [wornOn, setWornOn] = useState(start.wornOn);
  const [notes, setNotes] = useState(start.notes);
  const [query, setQuery] = useState("");
  /** The answer to one search text; a different text on screen means its answer is still coming. */
  const [found, setFound] = useState<{ query: string; polishes: Polish[]; failed: string | null } | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A save got no answer: the mani may be in the log. A later refusal says nothing about that try. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Logged, while the mani log was switched off: said here, because the screen behind is about to go. */
  const [farewell, setFarewell] = useState<{ mani: Manicure; withoutPhoto: boolean } | null>(null);
  /** Optional photo (#327): a prepared JPEG data URL, uploaded once the mani is saved. */
  const [photo, setPhoto] = useState<string | null>(null);
  const [pickError, setPickError] = useState<unknown>(null);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  /** The mani is in the log, but its photo is not. */
  const [photoFailure, setPhotoFailure] = useState<{ mani: Manicure; message: string } | null>(null);

  // Owned-polish search while typing.
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      listPolishes({ status: ["owned"], search: q, pageSize: 8, sortBy: "name", sortOrder: "asc" })
        .then((res) => !cancelled && setFound({ query: q, polishes: res.polishes.filter(canLogAsWorn), failed: null }))
        .catch((err: unknown) => !cancelled && setFound({ query: q, polishes: [], failed: errorMessage(err, "Search failed.") }));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, searchAttempt]);

  /** Read when a save ends, not when it began: the switch can come in between. */
  const logIsOn = useRef(features.maniLog);
  useEffect(() => {
    logIsOn.current = features.maniLog;
  }, [features.maniLog]);
  const finish = (mani: Manicure, withoutPhoto: boolean) => (logIsOn.current ? onLogged(mani, { withoutPhoto }) : setFarewell({ mani, withoutPhoto }));

  async function close() {
    // Closing while it saves would lose sight of the outcome.
    if (saving) return;
    if (farewell) return onLogged(farewell.mani, { withoutPhoto: farewell.withoutPhoto });
    const changed = preparingPhoto || isManiDraftChanged({ entries, wornOn, notes, photo }, start);
    const question = closeManiQuestion({ changed, unconfirmed, photoLost: photoFailure !== null });
    if (question && !(await confirmDestructive(question.title, question.message, question.confirm, "Keep editing"))) return;
    if (photoFailure) return finish(photoFailure.mani, true);
    if (unconfirmed) lookAtManisAgain();
    onClose();
  }
  useEffect(() => {
    requestClose.current = () => void close();
  });

  async function save() {
    const message = validateManiForm({ entries, wornOn, notes });
    if (message) {
      setError(message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await logForm(buildManiRequest({ entries, wornOn, notes }));
      setUnconfirmed(false);
      // The photo route needs the manicure id, so it is uploaded after the mani is written
      // (same order as the web form).
      if (photo) await savePhoto(saved, photo);
      else finish(saved, false);
    } catch (err) {
      const message = errorMessage(err, "Couldn't log the mani.");
      if (outcomeUnknown(err)) setUnconfirmed(true);
      setError(outcomeUnknown(err) ? `${message} The mani may already be in your log. If you try again, it won't be logged twice.` : message);
    } finally {
      setSaving(false);
    }
  }

  /** Never rejects: a failure becomes `photoFailure`, and the mani stays logged. */
  async function savePhoto(mani: Manicure, dataUrl: string) {
    setSaving(true);
    try {
      const uploaded = await uploadManicurePhoto(mani.id, dataUrl);
      finish({ ...mani, photoImageId: uploaded.photoImageId, photoUrl: uploaded.photoUrl }, false);
    } catch (err) {
      setPhotoFailure({ mani, message: errorMessage(err, "The photo couldn't be uploaded.") });
    } finally {
      setSaving(false);
    }
  }

  async function choosePhoto(from: PhotoSource) {
    setPickError(null);
    setPreparingPhoto(true);
    try {
      const prepared = await pickPreparedPhoto(from, { maxEdge: NAIL_PHOTO_MAX_EDGE, compress: 0.85 });
      if (prepared) setPhoto(prepared.dataUrl);
    } catch (err) {
      setPickError(err);
    } finally {
      setPreparingPhoto(false);
    }
  }

  if (farewell) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <View style={{ padding: theme.spacing(4), gap: theme.spacing(4) }} testID="mani-logged-farewell">
          <AppText variant="heading" accessibilityRole="header">
            Your mani is saved
          </AppText>
          <Notice message={maniLoggedText(farewell.mani.wornOn, { withoutPhoto: farewell.withoutPhoto })} />
          <AppText>The mani log was switched off in the meantime. This one will be there when the log is back.</AppText>
          <Button title="Done" variant="brand" onPress={() => void close()} />
        </View>
      </SafeAreaView>
    );
  }

  if (photoFailure && photo) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <View style={{ padding: theme.spacing(4), gap: theme.spacing(4) }} testID="mani-photo-failed">
          <AppText variant="heading" accessibilityRole="header">
            Your mani is logged, but its photo isn&apos;t saved
          </AppText>
          <Image
            source={{ uri: photo }}
            cachePolicy="none"
            contentFit="cover"
            accessibilityLabel="The photo that isn't saved"
            style={{ width: 160, height: 160, borderRadius: theme.radius.lg }}
          />
          <ErrorBanner message={photoFailure.message} />
          <Button title="Try the photo again" variant="brand" loading={saving} onPress={() => void savePhoto(photoFailure.mani, photo)} />
          <Button
            title="Go on without the photo"
            variant="outline"
            disabled={saving}
            onPress={() => finish(photoFailure.mani, true)}
          />
        </View>
      </SafeAreaView>
    );
  }

  const search = query.trim();
  const wornLook = lookOfMani(look, entries.map((entry) => entry.shadeId));
  const answer = found?.query === search ? found : null;
  return (
    <>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: theme.spacing(4) }}>
          <AppText variant="heading" accessibilityRole="header">
            Log a mani
          </AppText>
          <Button title="Cancel" variant="ghost" compact disabled={saving} onPress={() => void close()} />
        </View>
        <ScrollView contentContainerStyle={{ padding: theme.spacing(4), paddingTop: 0, gap: theme.spacing(4) }} keyboardShouldPersistTaps="handled">
          {wornLook && <LookLine look={wornLook} />}
          <View style={{ gap: theme.spacing(2) }}>
            <AppText variant="label" muted>
              Polishes ({entries.length}/{MAX_MANICURE_POLISHES})
            </AppText>
            {entries.length === 0 && (
              <AppText variant="small" muted>
                Search your collection below and tap a polish to add it. Tap a role to change it.
              </AppText>
            )}
            {entries.map((entry, index) => (
              <View key={`${entry.shadeId}:${entry.role}`} style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
                <ColorDot {...dotOf(entry)} size={22} />
                <View style={{ flex: 1 }}>
                  <AppText variant="tiny" muted numberOfLines={1}>
                    {entry.brand}
                  </AppText>
                  <AppText numberOfLines={1} style={{ fontWeight: "600" }}>
                    {entry.name}
                  </AppText>
                </View>
                <Chip
                  label={ROLE_LABELS[entry.role]}
                  accessibilityLabel={`${entry.name} is the ${ROLE_LABELS[entry.role].toLowerCase()}. Change its role`}
                  onPress={() => setEntries((e) => cycleRole(e, index))}
                />
                <Button title="✕" variant="ghost" compact accessibilityLabel={`Remove ${entry.name}`} onPress={() => setEntries((e) => removeEntry(e, index))} />
              </View>
            ))}
          </View>

          <View style={{ gap: theme.spacing(2) }}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Add a polish you own"
              placeholderTextColor={theme.colors.mutedForeground}
              autoCorrect={false}
              accessibilityLabel="Search your polishes to add"
              style={inputStyle(theme)}
            />
            {search !== "" && !answer && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Searching your polishes" />}
            {answer?.failed && <ErrorBanner message={answer.failed} onRetry={() => setSearchAttempt((n) => n + 1)} />}
            {answer && !answer.failed && answer.polishes.length === 0 && (
              <AppText variant="small" muted>
                None of your polishes match “{search}”.
              </AppText>
            )}
            {answer?.polishes.map((polish) => (
              <Pressable
                key={polish.id}
                accessibilityRole="button"
                accessibilityLabel={`Add ${polish.brand} ${polish.name}`}
                onPress={() => {
                  setEntries((e) => addEntry(e, entryFromPolish(polish)));
                  setQuery("");
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: theme.spacing(2),
                  minHeight: MIN_TOUCH_TARGET,
                  padding: theme.spacing(2),
                  borderRadius: theme.radius.md,
                  backgroundColor: pressed ? theme.colors.muted : "transparent",
                })}
              >
                <ColorDot {...dotOf(entryFromPolish(polish))} size={20} />
                <AppText style={{ flex: 1 }} numberOfLines={1}>
                  {polish.brand} — {polish.name}
                </AppText>
              </Pressable>
            ))}
          </View>

          <View style={{ gap: theme.spacing(2) }}>
            <AppText variant="label" muted>
              Worn on
            </AppText>
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <Button title="◀" variant="outline" compact accessibilityLabel="Previous day" onPress={() => setWornOn((d) => shiftDate(d, -1))} />
              <TextInput
                value={wornOn}
                onChangeText={setWornOn}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={theme.colors.mutedForeground}
                autoCorrect={false}
                accessibilityLabel="Date worn"
                style={[inputStyle(theme), { flex: 1, textAlign: "center" }]}
              />
              <Button
                title="▶"
                variant="outline"
                compact
                accessibilityLabel="Next day"
                disabled={wornOn >= localIsoDate()}
                onPress={() => setWornOn((d) => shiftDate(d, 1))}
              />
            </View>
          </View>

          <View style={{ gap: theme.spacing(2) }}>
            <AppText variant="label" muted>
              Notes
            </AppText>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Optional: how did it wear?"
              placeholderTextColor={theme.colors.mutedForeground}
              multiline
              maxLength={MAX_MANICURE_NOTES_LENGTH}
              accessibilityLabel="Notes"
              style={[inputStyle(theme), { minHeight: 80, textAlignVertical: "top" }]}
            />
          </View>

          <View style={{ gap: theme.spacing(2) }}>
            <AppText variant="label" muted>
              Photo (optional)
            </AppText>
            {photo && (
              <Image
                source={{ uri: photo }}
                cachePolicy="none"
                contentFit="cover"
                accessibilityLabel="New mani photo"
                style={{ width: 120, height: 120, borderRadius: theme.radius.lg }}
              />
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>
              <Button title={photo ? "Retake" : "Take a photo"} variant="outline" compact disabled={saving || preparingPhoto} onPress={() => void choosePhoto("camera")} />
              <Button title={photo ? "Replace" : "Choose photo"} variant="outline" compact disabled={saving || preparingPhoto} onPress={() => void choosePhoto("library")} />
              {photo && <Button title="Remove photo" variant="ghost" compact disabled={saving} onPress={() => setPhoto(null)} />}
            </View>
          </View>

          {pickError ? <PhotoErrorBanner error={pickError} fallback="Couldn't use that photo." /> : null}
          {error && <ErrorBanner message={error} />}
          <Button title="Log mani" variant="brand" loading={saving} disabled={preparingPhoto} onPress={() => void save()} testID="log-mani-save" />
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

function inputStyle(theme: ReturnType<typeof useTheme>) {
  return {
    borderWidth: 1,
    borderColor: theme.colors.input,
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing(3),
    paddingVertical: theme.spacing(2.5),
    color: theme.colors.foreground,
    backgroundColor: theme.colors.card,
    fontSize: theme.font.body,
    minHeight: MIN_TOUCH_TARGET,
  } as const;
}
