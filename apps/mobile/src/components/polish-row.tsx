import { Pressable, View } from "react-native";
import { PRODUCT_CATEGORY_LABELS, resolveProductCategory, type Polish } from "swatchwatch-shared";
import { finishLine } from "@/lib/finishes";
import { usePlaceName } from "@/lib/place";
import { POLISH_STATUS_LABELS } from "@/lib/status";
import { useThermalWords } from "@/lib/thermal";
import { useEntryPoints } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";
import { Swatch } from "./swatch";
import { AppText, Chip } from "./ui";

/** One collection row: swatch, brand + shade, finishes, status chip and (with the mani log on) the untried badge. */
export function PolishRow({ polish, onPress, note }: { polish: Polish; onPress: () => void; /** A line under the name. */ note?: string }) {
  const theme = useTheme();
  const show = useEntryPoints();
  const thermal = useThermalWords();
  const place = usePlaceName()(polish);
  const finishes = finishLine(polish);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[`${polish.brand} ${polish.name}`, note?.toLowerCase(), thermal.both(polish) ?? thermal.mark(polish), place && `lives in ${place}`].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing(3),
        paddingHorizontal: theme.spacing(4),
        paddingVertical: theme.spacing(3),
        backgroundColor: pressed ? theme.colors.muted : "transparent",
      })}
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
        {place && (
          <AppText variant="tiny" muted numberOfLines={1} testID="place">
            {place}
          </AppText>
        )}
        {note ? (
          <AppText variant="tiny" muted>
            {note}
          </AppText>
        ) : null}
      </View>
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        {polish.status && polish.status !== "owned" && <Chip label={POLISH_STATUS_LABELS[polish.status]} />}
        {resolveProductCategory(polish.productCategory) !== "color" && (
          <Chip label={PRODUCT_CATEGORY_LABELS[resolveProductCategory(polish.productCategory)]} />
        )}
        {show.triedState && polish.isUntried && <Chip label="Untried" tone="brand" />}
        {polish.status === "owned" && (polish.quantity ?? 1) > 1 && <Chip label={`×${polish.quantity}`} />}
      </View>
    </Pressable>
  );
}
