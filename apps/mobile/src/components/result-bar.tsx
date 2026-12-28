import { View } from "react-native";
import { useTheme } from "@/theme/theme";
import { Button, ErrorBanner, Notice } from "./ui";

export interface Result {
  tone: "success" | "error";
  message: string;
  action?: { title: string; accessibilityLabel?: string; run: () => void };
}

/**
 * What came of the last tap in a long list, with a way back or on. It is under the list, so it is seen
 * wherever the list is scrolled to, and it stays until the next tap or ✕: nobody has to be quick.
 */
export function ResultBar({ result, busy, onDismiss, testID }: { result: Result | null; busy?: boolean; onDismiss: () => void; testID?: string }) {
  const theme = useTheme();
  if (!result) return null;
  const { tone, message, action } = result;
  return (
    <View testID={testID} style={{ padding: theme.spacing(3), borderTopWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.card }}>
      {tone === "error" ? (
        <ErrorBanner message={message} onRetry={busy ? undefined : action?.run} retryLabel={action?.title} onDismiss={busy ? undefined : onDismiss} />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
          <View style={{ flex: 1 }}>
            <Notice message={message} />
          </View>
          {action && <Button title={action.title} accessibilityLabel={action.accessibilityLabel} variant="outline" compact loading={busy} onPress={action.run} />}
          <Button title="✕" variant="ghost" compact accessibilityLabel="Dismiss" disabled={busy} onPress={onDismiss} />
        </View>
      )}
    </View>
  );
}
