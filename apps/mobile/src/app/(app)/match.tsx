import { Image } from "expo-image";
import { router } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { resolveDisplayHex, type ColorMatchGroup, type MatchScope, type Polish, type PolishImageMatchResponse, type PolishMatch, type PolishStatus } from "swatchwatch-shared";
import { errorMessage, matchPolishesToImage } from "@/api/client";
import { FeatureGate } from "@/components/feature-gate";
import { PhotoErrorBanner } from "@/components/photo-error";
import { ColorDot } from "@/components/swatch";
import { AppText, Button, Card, CenteredState, Chip, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import { usePlaceName } from "@/lib/place";
import { colorTitle, colorWords } from "@/lib/color-words";
import {
  activeColorGroups,
  activePaletteColors,
  comparedText,
  CONFIDENCE_LABELS,
  DEFAULT_PALETTE_SELECTION,
  formatFraction,
  hiddenByDefaultCount,
  MATCH_SCOPE_OPTIONS,
  matchPercent,
  normalizePaletteHex,
  PALETTE_KIND_LABELS,
  paletteChipState,
  paletteColorKind,
  replaceMatchedPolish,
  togglePaletteColor,
  type PaletteSelection,
} from "@/lib/photo-match";
import { pickPreparedPhoto, type PhotoSource } from "@/lib/pick-photo";
import { isOwnedPolish, POLISH_STATUS_LABELS } from "@/lib/status";
import { hexRouteParam } from "@/lib/goes-with";
import { useRowChanges } from "@/lib/row-changes";
import { useRowsOnCollectionChange } from "@/lib/use-collection-changes";
import { useSetPolishStatus } from "@/lib/use-polish-status";
import { useTheme } from "@/theme/theme";

/** Same request shape as the web page (#373): up to 8 colors, 8 matches per color. */
const MATCH_REQUEST = { maxColors: 8, perColorLimit: 8, limit: 20 } as const;

/**
 * Match to Collection (#105, web: `/polishes/match`): pick or take a photo, send a small JPEG to
 * `POST /api/polishes/match-image` (server-side palette extraction; the image is never stored),
 * then show the matches grouped by photo color. Palette chips choose which colors take part
 * (client-side, no re-upload); not-owned matches get Add / ♡ Wishlist behind the add guard. An Add
 * that fails is said on its own row: only a failed match offers to match again. A match changed on
 * another screen shows what it is now on the way back (#1013).
 */
export default function MatchScreenRoute() {
  return (
    <FeatureGate name="photoMatch">
      <MatchScreen />
    </FeatureGate>
  );
}

function MatchScreen() {
  const theme = useTheme();
  const [preview, setPreview] = useState<string | null>(null);
  const [scope, setScope] = useState<MatchScope>("owned");
  const [result, setResult] = useState<PolishImageMatchResponse | null>(null);
  const [selection, setSelection] = useState<PaletteSelection>(DEFAULT_PALETTE_SELECTION);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<unknown>(null);
  /** The Add / ♡ that failed. */
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const generation = useRef(0);
  /** The matches on screen are from before a change that did not say what it changed. */
  const [outdated, setOutdated] = useState(false);

  const { replace, load } = useRowChanges(
    useCallback((_id: string, next: Polish) => setResult((r) => r && { ...r, colorMatches: replaceMatchedPolish(r.colorMatches ?? [], next) }), []),
  );

  const runMatch = useCallback(async (dataUrl: string, nextScope: MatchScope, options: { again?: boolean } = {}) => {
    const gen = ++generation.current;
    setError(null);
    setRowError(null);
    // Matching the same photo again keeps the matches on screen until the answer is in.
    if (!options.again) {
      setLoading(true);
      setResult(null);
    }
    try {
      await load(matchPolishesToImage(dataUrl, { ...MATCH_REQUEST, scope: nextScope }), (res) => {
        if (gen !== generation.current) return false;
        setResult(res);
        setOutdated(false);
      });
    } catch (err) {
      if (gen !== generation.current) return;
      setOutdated(options.again ?? false);
      setError(errorMessage(err, "Couldn't match that photo."));
    } finally {
      if (gen === generation.current) setLoading(false);
    }
  }, [load]);

  async function choose(from: PhotoSource) {
    setError(null);
    setPhotoError(null);
    try {
      // Palette extraction needs few pixels; 512px keeps the upload small on cellular.
      const prepared = await pickPreparedPhoto(from, { maxEdge: 512, compress: 0.8 });
      if (!prepared) return;
      setPreview(prepared.dataUrl);
      setSelection(DEFAULT_PALETTE_SELECTION);
      await runMatch(prepared.dataUrl, scope);
    } catch (err) {
      setPhotoError(err);
    }
  }

  function changeScope(next: MatchScope) {
    if (next === scope) return;
    setScope(next);
    if (preview) void runMatch(preview, next);
  }

  function reset() {
    generation.current += 1;
    setPreview(null);
    setResult(null);
    setSelection(DEFAULT_PALETTE_SELECTION);
    setError(null);
    setRowError(null);
    setOutdated(false);
    setLoading(false);
  }

  const { pending, setStatus } = useSetPolishStatus(
    replace,
    useCallback((message: string, polish: Polish) => setRowError({ id: polish.id, message }), []),
  );
  const hasResult = result !== null;
  useRowsOnCollectionChange({
    replace,
    reload: useCallback(() => {
      if (preview) void runMatch(preview, scope, { again: hasResult });
    }, [preview, scope, runMatch, hasResult]),
  });

  const palette = useMemo(() => result?.extractedColors ?? [], [result]);
  const active = useMemo(() => activePaletteColors(palette, selection), [palette, selection]);
  const groups = useMemo(() => (result ? activeColorGroups(result, active) : []), [result, active]);
  const hiddenCount = hiddenByDefaultCount(palette, selection);
  const fractionByHex = new Map(palette.map((c) => [normalizePaletteHex(c.hex), c.fraction]));
  const anyMatches = groups.some((g) => g.matches.length > 0);

  const searchCatalog =
    scope === "catalog" ? undefined : <Button title="Search the whole catalog" onPress={() => changeScope("catalog")} testID="match-whole-catalog" />;

  return (
    <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}>
      <View style={{ gap: theme.spacing(1) }}>
        <AppText muted>Photograph an outfit, a look or a swatch, and find polishes that match its colors.</AppText>
        <AppText variant="small" muted>
          Your photo is only used to find its colors. It is not stored.
        </AppText>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5) }} accessibilityRole="radiogroup" accessibilityLabel="Compare with">
        {MATCH_SCOPE_OPTIONS.map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            role="radio"
            selected={scope === option.value}
            onPress={() => changeScope(option.value)}
          />
        ))}
      </View>
      {preview ? (
        <Button title="Match another photo" variant="outline" onPress={reset} disabled={loading} testID="match-another" />
      ) : (
        <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
          <Button title="Take a photo" variant="brand" onPress={() => void choose("camera")} style={{ flex: 1 }} disabled={loading} />
          <Button title="Choose photo" variant="outline" onPress={() => void choose("library")} style={{ flex: 1 }} disabled={loading} />
        </View>
      )}
      {photoError ? <PhotoErrorBanner error={photoError} fallback="Couldn't use that photo." onDismiss={() => setPhotoError(null)} /> : null}
      {error && (
        <ErrorBanner
          message={outdated ? `${error} Your collection changed, so some of these matches may be out of date.` : error}
          onRetry={preview ? () => void runMatch(preview, scope, { again: outdated }) : undefined}
          testID="match-error"
        />
      )}

      {preview && (
        <Image source={{ uri: preview }} accessibilityLabel="Your photo" cachePolicy="none" style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: theme.radius.xl }} contentFit="cover" />
      )}

      {loading && <CenteredState loading message="Finding your matches…" />}

      {result && (
        <>
          <Card>
            <AppText variant="label" muted>
              Colors in the photo
            </AppText>
            <AppText variant="tiny" muted>
              Tap a color to leave it out of matching or bring it back.
            </AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>
              {palette.map((color) => {
                const state = paletteChipState(color, palette, selection);
                if (state === "hidden" && !selection.showAll) return null;
                const kind = paletteColorKind(color);
                return (
                  <Pressable
                    key={color.hex}
                    accessibilityRole="button"
                    accessibilityLabel={`${state === "active" ? "Leave out" : "Use"} ${colorWords(color.hex)}, ${formatFraction(color.fraction)} of the photo${kind !== "color" ? ` (${PALETTE_KIND_LABELS[kind]})` : ""}`}
                    accessibilityState={{ selected: state === "active" }}
                    onPress={() => setSelection((s) => togglePaletteColor(color.hex, palette, s))}
                    style={{
                      alignItems: "center",
                      gap: 4,
                      padding: 4,
                      minWidth: MIN_TOUCH_TARGET,
                      borderRadius: theme.radius.md,
                      borderWidth: 2,
                      borderColor: state === "active" ? theme.colors.primary : "transparent",
                      opacity: state === "active" ? 1 : 0.4,
                    }}
                  >
                    <ColorDot hex={color.hex} size={36} />
                    <AppText variant="tiny" muted>
                      {kind === "color" ? formatFraction(color.fraction) : PALETTE_KIND_LABELS[kind]}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            {(hiddenCount > 0 || selection.showAll) && (
              <Button
                title={selection.showAll ? "Hide background colors" : `Show all colors (${hiddenCount} hidden)`}
                variant="ghost"
                compact
                onPress={() => setSelection((s) => ({ ...s, showAll: !s.showAll, keep: [] }))}
              />
            )}
            <AppText variant="tiny" muted>
              {comparedText(result.candidateCount, scope)}
            </AppText>
          </Card>

          {result.candidateCount === 0 ? (
            <CenteredState
              title="Nothing to compare"
              message={
                scope === "owned"
                  ? "There are no polishes with a known color in your collection yet."
                  : scope === "wishlist"
                    ? "There are no polishes with a known color on your wishlist yet."
                    : "There are no polishes with a known color in the catalog yet."
              }
              action={searchCatalog}
            />
          ) : active.length === 0 ? (
            <CenteredState title="No colors selected" message="Tap a color above to match it." />
          ) : !anyMatches ? (
            <CenteredState
              title="No close matches"
              message={scope === "catalog" ? "Nothing in the catalog is near these colors. Try another photo, or bring back a color above." : "Nothing here is near these colors."}
              action={searchCatalog}
            />
          ) : (
            groups.map((group) => (
              <ColorGroup
                key={group.hex}
                group={group}
                fraction={fractionByHex.get(normalizePaletteHex(group.hex)) ?? 0}
                pending={pending}
                rowError={rowError}
                onSetStatus={(polish, status) => {
                  setRowError(null);
                  void setStatus(polish, status);
                }}
              />
            ))
          )}
        </>
      )}
    </ScrollView>
  );
}

function ColorGroup({
  group,
  fraction,
  pending,
  rowError,
  onSetStatus,
}: {
  group: ColorMatchGroup;
  fraction: number;
  pending: Record<string, boolean>;
  rowError: { id: string; message: string } | null;
  onSetStatus: (polish: Polish, status: PolishStatus) => void;
}) {
  const theme = useTheme();
  return (
    <Card testID="match-color-group">
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
        <ColorDot hex={group.hex} size={24} />
        <AppText style={{ fontWeight: "600", flex: 1 }}>
          {colorTitle(group.hex)} · {formatFraction(fraction)} of the photo
        </AppText>
        <Button
          title="Search"
          variant="ghost"
          compact
          accessibilityLabel={`Search ${colorWords(group.hex)} polishes`}
          // `at` makes a second tap a new link: Search may show something else by now.
          onPress={() => router.navigate({ pathname: "/search", params: { hex: hexRouteParam(group.hex), at: String(Date.now()) } })}
        />
      </View>
      {group.matches.length === 0 ? (
        <AppText variant="small" muted>
          No match for this color.
        </AppText>
      ) : (
        group.matches.map((match) => (
          <MatchRow key={match.polish.id} match={match} photoHex={group.hex} busy={Boolean(pending[match.polish.id])} error={rowError?.id === match.polish.id ? rowError.message : null} onSetStatus={onSetStatus} />
        ))
      )}
    </Card>
  );
}

function MatchRow({
  match,
  photoHex,
  busy,
  error,
  onSetStatus,
}: {
  match: PolishMatch;
  /** The photo's color, drawn against the polish's own (left and right half): the match is judged by eye. */
  photoHex: string;
  busy: boolean;
  /** Its last Add / ♡ failed; the buttons below try again. */
  error: string | null;
  onSetStatus: (polish: Polish, status: PolishStatus) => void;
}) {
  const theme = useTheme();
  const { polish } = match;
  const placeName = usePlaceName();
  const owned = isOwnedPolish(polish);
  return (
    <View style={{ gap: theme.spacing(1.5) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${polish.brand} ${polish.name}, ${matchPercent(match.distance)}% match${placeName(polish) ? `, lives in ${placeName(polish)}` : ""}`}
        onPress={() => router.push({ pathname: "/polishes/[id]", params: { id: polish.id } })}
        style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3) }}
      >
        <View style={{ flexDirection: "row", borderRadius: theme.radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border, overflow: "hidden" }}>
          <View style={{ width: 28, height: 48, backgroundColor: photoHex }} />
          <View style={{ width: 28, height: 48, backgroundColor: resolveDisplayHex(polish) ?? theme.colors.muted }} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="tiny" muted numberOfLines={1}>
            {polish.brand}
            {placeName(polish) ? ` · ${placeName(polish)}` : ""}
          </AppText>
          <AppText style={{ fontWeight: "600" }} numberOfLines={2}>
            {polish.name}
          </AppText>
          <AppText variant="tiny" muted>
            {matchPercent(match.distance)}% match{polish.status ? ` · ${POLISH_STATUS_LABELS[polish.status]}` : ""}
          </AppText>
        </View>
        <Chip label={CONFIDENCE_LABELS[match.confidence]} tone={match.confidence === "high" ? "success" : match.confidence === "medium" ? "warning" : "default"} />
      </Pressable>
      {error && <ErrorBanner message={error} testID="match-row-error" />}
      {!owned && (
        <View style={{ flexDirection: "row", gap: theme.spacing(2), justifyContent: "flex-end" }}>
          {polish.status !== "wishlist" && (
            <Button
              title="♡ Wishlist"
              variant="outline"
              compact
              disabled={busy}
              accessibilityLabel={`Wishlist ${polish.brand} ${polish.name}`}
              onPress={() => onSetStatus(polish, "wishlist")}
            />
          )}
          <Button
            title={polish.status === "wishlist" ? "I bought it" : "Add"}
            variant="primary"
            compact
            loading={busy}
            disabled={busy}
            accessibilityLabel={`Add ${polish.brand} ${polish.name} to your collection`}
            onPress={() => onSetStatus(polish, "owned")}
          />
        </View>
      )}
    </View>
  );
}
