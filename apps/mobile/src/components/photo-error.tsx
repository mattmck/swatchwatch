import { Linking, Platform } from "react-native";
import { errorMessage } from "@/api/client";
import { PhotoPermissionError } from "@/lib/pick-photo";
import { ErrorBanner } from "./ui";

/** Taking or choosing a photo failed. When the camera is switched off, the way on is the phone's settings. */
export function PhotoErrorBanner({ error, fallback, onDismiss }: { error: unknown; fallback: string; onDismiss?: () => void }) {
  // A browser has no settings page to open.
  const settings = error instanceof PhotoPermissionError && Platform.OS !== "web";
  return (
    <ErrorBanner
      message={errorMessage(error, fallback)}
      onRetry={settings ? () => void Linking.openSettings() : undefined}
      retryLabel="Open Settings"
      onDismiss={onDismiss}
      testID="photo-error"
    />
  );
}
