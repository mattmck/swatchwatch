import { Stack } from "expo-router";
import { useAuth } from "@/auth/auth-provider";
import { CenteredState } from "@/components/ui";
import { useUserFeaturesLifecycle } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

/**
 * Signed-in area: the tab bar plus screens pushed over it (polish detail, Add a polish, Match).
 * Drawn once the kept features were read (a few ms), so the tab bar does not change under a thumb.
 */
export default function AppLayout() {
  const theme = useTheme();
  const { user } = useAuth();
  const featuresRestored = useUserFeaturesLifecycle(user ? String(user.userId) : null);
  // Without a user (a sign-out that failed at its last step) there is nothing to wait for.
  if (user && !featuresRestored) return <CenteredState loading message="Opening your collection…" />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: theme.colors.card },
        headerTintColor: theme.colors.primary,
        headerTitleStyle: { color: theme.colors.foreground },
        contentStyle: { backgroundColor: theme.colors.background },
        headerBackButtonDisplayMode: "minimal",
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="polishes/[id]" options={{ title: "Polish" }} />
      <Stack.Screen name="polishes/new" options={{ title: "Add a polish" }} />
      <Stack.Screen name="looks" options={{ title: "Looks" }} />
      <Stack.Screen name="gaps" options={{ title: "Collection gaps" }} />
      <Stack.Screen name="match" options={{ title: "Match to collection" }} />
      <Stack.Screen name="insights" options={{ title: "Insights" }} />
      <Stack.Screen name="import" options={{ title: "Import" }} />
      <Stack.Screen name="account" options={{ title: "Delete account" }} />
    </Stack>
  );
}
