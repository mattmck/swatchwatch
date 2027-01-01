import { Image } from "expo-image";
import { PixelRatio, StyleSheet, Text, View } from "react-native";
import { resolveDisplayHex, twoColors, type ExtraColor, type Polish } from "swatchwatch-shared";
import { swatchThumbnailUrl } from "@/lib/image-url";
import { useUserFeatures } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

/** From this size on a swatch is the polish's picture, also for a thermal: the page around it shows both colors. */
const PICTURE_SIZE = 88;

/**
 * The second color of a thermal over the lower right half of a square, inside a parent that clips it
 * (#1070): a plain square turned by 45 degrees, its middle on the corner and one edge on the diagonal.
 */
function OtherHalf({ hex, size }: { hex: string; size: number }) {
  const side = size * Math.SQRT2;
  const offset = size - side / 2;
  return (
    <View
      testID="other-half"
      style={{ position: "absolute", left: offset, top: offset, width: side, height: side, backgroundColor: hex, transform: [{ rotate: "45deg" }] }}
    />
  );
}

/** The second color to draw beside `hex`; none while the feature `multiColor` is off. */
function useOtherColor(hex: string | null | undefined, extraColors: ExtraColor[] | null | undefined): string | null {
  const { multiColor } = useUserFeatures();
  return (multiColor && twoColors({ vendorHex: hex, extraColors })?.extra.hex) || null;
}

/**
 * A polish swatch: the catalog thumbnail when there is one, over a fill of the display hex
 * (vendor > detected > name), so the color shows while the image loads or when it fails.
 * A labeled thermal is its two colors in place of the picture, which shows one of them (`PICTURE_SIZE`).
 */
export function Swatch({
  polish,
  hex,
  extraColors,
  imageUrl,
  size = 48,
  rounded = "md",
}: {
  polish?: Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "swatchImageUrl"> & Partial<Pick<Polish, "productCategory" | "extraColors">>;
  hex?: string | null;
  /** With `hex`: the other color of a labeled thermal. A `polish` brings its own. */
  extraColors?: ExtraColor[] | null;
  imageUrl?: string | null;
  size?: number;
  rounded?: "md" | "full";
}) {
  const theme = useTheme();
  const fill = hex ?? (polish ? resolveDisplayHex(polish) : undefined);
  const other = useOtherColor(fill, extraColors ?? polish?.extraColors);
  const source = imageUrl ?? (other && size < PICTURE_SIZE ? null : polish?.swatchImageUrl);
  const radius = rounded === "full" ? size / 2 : theme.radius.lg;
  // A topper has no single color (D-D): neutral sparkle tile, never a color guess (web: TopperSwatch).
  if (polish?.productCategory === "topper") {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no"
        testID="topper-swatch"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: theme.colors.muted,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
        }}
      >
        <Text style={{ fontSize: size * 0.45, color: theme.colors.mutedForeground }}>✦</Text>
      </View>
    );
  }
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: "hidden",
        backgroundColor: fill ?? theme.colors.muted,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      {other ? <OtherHalf hex={other} size={size} /> : null}
      {source ? (
        <Image
          source={{ uri: swatchThumbnailUrl(source, PixelRatio.getPixelSizeForLayoutSize(size)) }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          recyclingKey={source}
        />
      ) : null}
    </View>
  );
}

/** Small round color dot (web: `ColorDot`), in two halves for a labeled thermal. */
export function ColorDot({ hex, extraColors, size = 14 }: { hex?: string | null; extraColors?: ExtraColor[] | null; size?: number }) {
  const theme = useTheme();
  const other = useOtherColor(hex, extraColors);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        backgroundColor: hex ?? theme.colors.muted,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      {other ? <OtherHalf hex={other} size={size} /> : null}
    </View>
  );
}
