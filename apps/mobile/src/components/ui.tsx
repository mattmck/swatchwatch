import { useEffect, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { useTheme } from "@/theme/theme";

/** Smallest height and width of a touch target, in points. */
export const MIN_TOUCH_TARGET = 44;

type TextVariant = "title" | "heading" | "body" | "small" | "tiny" | "label";

export function AppText({
  variant = "body",
  muted,
  style,
  ...rest
}: TextProps & { variant?: TextVariant; muted?: boolean }) {
  const theme = useTheme();
  const base: TextStyle = {
    color: muted ? theme.colors.mutedForeground : theme.colors.foreground,
    fontSize:
      variant === "title"
        ? theme.font.title
        : variant === "heading"
          ? theme.font.heading
          : variant === "small"
            ? theme.font.small
            : variant === "tiny" || variant === "label"
              ? theme.font.tiny
              : theme.font.body,
    fontWeight: variant === "title" || variant === "heading" ? "700" : variant === "label" ? "600" : "400",
    letterSpacing: variant === "label" ? 0.6 : undefined,
    textTransform: variant === "label" ? "uppercase" : undefined,
  };
  return <Text {...rest} style={[base, style]} />;
}

type ButtonVariant = "primary" | "brand" | "outline" | "ghost" | "destructive";

export function Button({
  title,
  onPress,
  variant = "primary",
  loading,
  disabled,
  icon,
  style,
  compact,
  accessibilityLabel,
  testID,
}: {
  title: string;
  onPress?: PressableProps["onPress"];
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Smaller text and padding; the touch target stays 44 pt. */
  compact?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const theme = useTheme();
  const { colors } = theme;
  const palette: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
    primary: { bg: colors.primary, fg: colors.primaryForeground, border: colors.primary },
    brand: { bg: colors.brand.pink, fg: "#ffffff", border: colors.brand.pink },
    outline: { bg: "transparent", fg: colors.foreground, border: colors.border },
    ghost: { bg: "transparent", fg: colors.primary, border: "transparent" },
    destructive: { bg: colors.destructive, fg: "#ffffff", border: colors.destructive },
  };
  const tone = palette[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: Boolean(inactive), busy: Boolean(loading) }}
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: tone.bg,
          borderColor: tone.border,
          borderRadius: theme.radius.lg,
          paddingVertical: compact ? 8 : 12,
          paddingHorizontal: compact ? 12 : 16,
          minHeight: MIN_TOUCH_TARGET,
          minWidth: MIN_TOUCH_TARGET,
          opacity: inactive ? 0.5 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={tone.fg} /> : icon}
      <Text style={{ color: tone.fg, fontWeight: "600", fontSize: compact ? theme.font.small : theme.font.body }}>
        {title}
      </Text>
    </Pressable>
  );
}

export function Card({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: theme.colors.card,
          borderColor: theme.colors.border,
          borderWidth: StyleSheet.hairlineWidth,
          borderRadius: theme.radius.xl,
          padding: theme.spacing(4),
          gap: theme.spacing(3),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** A small pill. With `onPress` the pill keeps its size inside a touch target of at least 44 × 44 pt. */
export function Chip({
  label,
  selected,
  onPress,
  tone,
  icon,
  role = "button",
  accessibilityLabel,
  testID,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  tone?: "default" | "brand" | "success" | "warning";
  icon?: ReactNode;
  /** `radio` inside a `radiogroup`, `tab` inside a `tablist`. */
  role?: "button" | "radio" | "tab";
  accessibilityLabel?: string;
  testID?: string;
}) {
  const theme = useTheme();
  const { colors } = theme;
  const toneColor =
    tone === "success" ? colors.success : tone === "warning" ? colors.warning : tone === "brand" ? colors.brand.pink : colors.primary;
  const content = (
    <Text
      style={{
        fontSize: theme.font.tiny,
        fontWeight: "600",
        color: selected ? colors.primaryForeground : tone && tone !== "default" ? toneColor : colors.secondaryForeground,
      }}
    >
      {label}
    </Text>
  );
  const style: ViewStyle = {
    paddingHorizontal: 10,
    paddingVertical: onPress ? 7 : 3,
    borderRadius: theme.radius.pill,
    backgroundColor: selected ? colors.primary : colors.secondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: selected ? colors.primary : tone && tone !== "default" ? toneColor : colors.border,
    alignSelf: onPress ? "center" : "flex-start",
    ...(icon ? { flexDirection: "row", alignItems: "center", gap: 6 } : null),
  };
  if (!onPress) {
    // The frame lets the row or column around it place the pill, without stretching it.
    return (
      <View style={styles.chipFrame} testID={testID}>
        <View style={style}>
          {icon}
          {content}
        </View>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={role === "radio" ? { checked: Boolean(selected) } : { selected: Boolean(selected) }}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [styles.chipTarget, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={style}>
        {icon}
        {content}
      </View>
    </Pressable>
  );
}

export function CenteredState({
  title,
  message,
  action,
  loading,
}: {
  title?: string;
  message?: string;
  action?: ReactNode;
  loading?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.centered, { padding: theme.spacing(8), gap: theme.spacing(3) }]}>
      {loading && <ActivityIndicator color={theme.colors.primary} />}
      {Boolean(title) && (
        <AppText variant="heading" style={{ textAlign: "center" }}>
          {title}
        </AppText>
      )}
      {Boolean(message) && (
        <AppText muted style={{ textAlign: "center" }}>
          {message}
        </AppText>
      )}
      {action}
    </View>
  );
}

/** Android reads a changed live region by itself; iOS has to be told. */
function useAnnouncement(message: string) {
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}

/** One sentence that something worked, read out when it appears. */
export function Notice({ message, testID }: { message: string; testID?: string }) {
  const theme = useTheme();
  useAnnouncement(message);
  return (
    <AppText variant="small" style={{ color: theme.colors.success }} accessibilityLiveRegion="polite" testID={testID}>
      {message}
    </AppText>
  );
}

/** Something failed: what, and a way on. `onDismiss` for a message that nothing else takes away. */
export function ErrorBanner({
  message,
  onRetry,
  retryLabel = "Retry",
  onDismiss,
  testID,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  useAnnouncement(message);
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      testID={testID}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: theme.spacing(2),
        padding: theme.spacing(3),
        borderRadius: theme.radius.lg,
        backgroundColor: theme.scheme === "dark" ? "#7f1d1d55" : "#fef2f2",
      }}
    >
      <AppText variant="small" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160, color: theme.colors.destructive }}>
        {message}
      </AppText>
      {onRetry && <Button title={retryLabel} variant="outline" compact onPress={onRetry} />}
      {onDismiss && <Button title="✕" variant="ghost" compact accessibilityLabel="Dismiss" onPress={onDismiss} />}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
  },
  chipFrame: {
    justifyContent: "center",
  },
  chipTarget: {
    minHeight: MIN_TOUCH_TARGET,
    minWidth: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
