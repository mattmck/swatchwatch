import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { ActivityIndicator, Pressable, View, type ViewStyle } from "react-native";
import { usePrivateImage } from "@/lib/private-image-loader";
import { useTheme } from "@/theme/theme";
import { AppText } from "./ui";

/**
 * Owner-scoped private photo (web: `PrivateImage`). Fetched with the bearer token and shown from
 * an in-memory data URI; `cachePolicy="none"` keeps expo-image from writing it to its disk cache.
 * One that could not be loaded is a button that tries again.
 */
export function PrivateImage({
  url,
  style,
  accessibilityLabel,
  compact = false,
  onRetry,
}: {
  url: string | null | undefined;
  /** Box size only, shared by the image and its placeholder. */
  style: Pick<ViewStyle, "width" | "height" | "aspectRatio">;
  accessibilityLabel: string;
  /** Thumbnails: only an icon on failure. */
  compact?: boolean;
  /** Called with the retry, to ask for a fresh link too (`v3` links live for hours only). */
  onRetry?: () => void;
}) {
  const theme = useTheme();
  const image = usePrivateImage(url);
  if (image.status === "ready") {
    return (
      <Image
        source={{ uri: image.uri }}
        cachePolicy="none"
        contentFit="cover"
        accessibilityLabel={accessibilityLabel}
        style={[{ borderRadius: theme.radius.lg, backgroundColor: theme.colors.muted }, style]}
      />
    );
  }
  const box = [
    {
      borderRadius: theme.radius.lg,
      backgroundColor: theme.colors.muted,
      alignItems: "center",
      justifyContent: "center",
      gap: theme.spacing(1),
      padding: theme.spacing(compact ? 0 : 2),
    } as const,
    style,
  ];
  if (image.status === "denied" || image.status === "error" || image.status === "offline") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel} couldn't be loaded. Try again`}
        onPress={() => {
          image.reload();
          onRetry?.();
        }}
        testID="private-image-retry"
        style={box}
      >
        <Ionicons name="refresh" size={compact ? 20 : 28} color={theme.colors.primary} />
        {!compact && (
          <AppText variant="small" style={{ textAlign: "center" }}>
            {image.status === "offline" ? "You're offline. Tap to try again." : "Couldn't load the photo. Tap to try again."}
          </AppText>
        )}
      </Pressable>
    );
  }
  return (
    <View accessible accessibilityLabel={`${accessibilityLabel}, loading`} style={box}>
      <ActivityIndicator color={theme.colors.primary} />
    </View>
  );
}
