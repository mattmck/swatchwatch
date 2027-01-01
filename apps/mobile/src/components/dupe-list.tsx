import { View } from "react-native";
import { isStoppingDupe, type PolishDupe } from "swatchwatch-shared";
import { DUPE_GRADE_LABELS } from "@/lib/dupes";
import { useTheme } from "@/theme/theme";
import { ColorDot } from "./swatch";
import { AppText, Chip } from "./ui";

/** The owned polishes that are like another one, best first, each with how close it is. */
export function DupeList({ dupes }: { dupes: readonly PolishDupe[] }) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing(1.5) }}>
      {dupes.map((dupe) => (
        <View key={dupe.shadeId} style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
          <ColorDot hex={dupe.displayHex} extraColors={dupe.extraColors} size={18} />
          <AppText variant="small" style={{ flex: 1 }} numberOfLines={1}>
            {dupe.brand} — {dupe.name}
          </AppText>
          <Chip label={DUPE_GRADE_LABELS[dupe.grade]} tone={isStoppingDupe(dupe) ? "warning" : "default"} />
        </View>
      ))}
    </View>
  );
}
