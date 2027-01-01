import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { type Polish, type PolishStatus } from "swatchwatch-shared";
import { finishLine } from "@/lib/finishes";
import { POLISH_STATUS_LABELS } from "@/lib/status";
import { useThermalWords } from "@/lib/thermal";
import { useTheme } from "@/theme/theme";
import { Swatch } from "./swatch";
import { AppText, Button, Chip } from "./ui";

/** A catalog / collection row: swatch, brand, name, finishes, status or Add / ♡ actions. */
export function SearchRow({
  polish,
  pending,
  onSetStatus,
  badge,
}: {
  polish: Polish;
  pending: boolean;
  onSetStatus: (status: PolishStatus) => void;
  /** Extra chip shown under the name (e.g. a color-match grade). */
  badge?: ReactNode;
}) {
  const theme = useTheme();
  const thermal = useThermalWords();
  const finishes = finishLine(polish);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3), paddingHorizontal: theme.spacing(4), paddingVertical: theme.spacing(3) }}>
      <Pressable
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: theme.spacing(3) }}
        accessibilityRole="button"
        accessibilityLabel={[`${polish.brand} ${polish.name}`, thermal.both(polish) ?? thermal.mark(polish)].filter(Boolean).join(", ")}
        onPress={() => router.push({ pathname: "/polishes/[id]", params: { id: polish.id } })}
      >
        <Swatch polish={polish} size={52} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="tiny" muted numberOfLines={1}>
            {polish.brand}
          </AppText>
          <AppText style={{ fontWeight: "600" }} numberOfLines={1}>
            {polish.name}
          </AppText>
          {finishes && (
            <AppText variant="tiny" muted numberOfLines={1}>
              {finishes}
            </AppText>
          )}
          {badge}
        </View>
      </Pressable>
      {polish.status === "owned" ? (
        <Chip label="Owned" tone="success" />
      ) : (
        <View style={{ flexDirection: "row", gap: theme.spacing(1.5), alignItems: "center" }}>
          {polish.status && polish.status !== "wishlist" && <Chip label={POLISH_STATUS_LABELS[polish.status]} />}
          {polish.status === "wishlist" ? (
            <Chip label="♡ Wishlist" tone="brand" />
          ) : (
            <Button title="♡" variant="outline" compact disabled={pending} accessibilityLabel={`Wishlist ${polish.name}`} onPress={() => onSetStatus("wishlist")} />
          )}
          <Button title="Add" compact loading={pending} accessibilityLabel={`Add ${polish.name} to collection`} onPress={() => onSetStatus("owned")} />
        </View>
      )}
    </View>
  );
}
