import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState, type ComponentProps } from "react";
import { Linking, Platform, Pressable, StyleSheet } from "react-native";
import { useAuth } from "@/auth/auth-provider";
import { CONTACT_EMAIL, WEB_ORIGIN } from "@/config/env";
import { accountMenuItems, type AccountMenuItemId } from "@/lib/account-menu";
import { feedbackMailto } from "@/lib/feedback";
import { webPageUrl, type WebPage } from "@/lib/web-pages";
import { useTheme } from "@/theme/theme";
import { AppText, Card, ErrorBanner } from "./ui";

const ITEMS = accountMenuItems({ contactEmail: CONTACT_EMAIL, webOrigin: WEB_ORIGIN });

const ITEM_ICONS: Record<AccountMenuItemId, ComponentProps<typeof Ionicons>["name"]> = {
  feedback: "chatbox-outline",
  privacy: "shield-checkmark-outline",
  terms: "document-text-outline",
  "delete-account": "person-remove-outline",
  "sign-out": "log-out-outline",
};

/** Profile's account entries, the same as the web's account menu (#592). */
export function AccountMenuCard({ version }: { version: string }) {
  const theme = useTheme();
  const router = useRouter();
  const { signOut } = useAuth();
  const [error, setError] = useState<string | null>(null);

  async function sendFeedback() {
    if (!CONTACT_EMAIL) return;
    try {
      await Linking.openURL(feedbackMailto(CONTACT_EMAIL, { page: "/profile", version, os: Platform.OS }));
    } catch {
      // No email app on this device: the address still lets them write from somewhere else.
      setError(`Couldn't open an email app. You can write to ${CONTACT_EMAIL}.`);
    }
  }

  async function openPage(page: WebPage) {
    if (!WEB_ORIGIN) return;
    const url = webPageUrl(WEB_ORIGIN, page);
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      setError(`Couldn't open the page. You can read it at ${url}.`);
    }
  }

  function select(id: AccountMenuItemId) {
    setError(null);
    switch (id) {
      case "feedback":
        return void sendFeedback();
      case "privacy":
      case "terms":
        return void openPage(id);
      case "delete-account":
        // Only opens the screen; nothing is deleted before its two confirmations.
        return router.push("/account");
      case "sign-out":
        return void signOut();
    }
  }

  return (
    <Card testID="account-menu" style={{ gap: 0, paddingVertical: theme.spacing(1) }}>
      {ITEMS.map((item, index) => (
        <Pressable
          key={item.id}
          accessibilityRole={item.id === "privacy" || item.id === "terms" ? "link" : "button"}
          accessibilityLabel={item.label}
          testID={`account-menu-${item.id}`}
          onPress={() => select(item.id)}
          style={({ pressed }) => ({
            minHeight: 48,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.spacing(3),
            borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.border,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Ionicons name={ITEM_ICONS[item.id]} size={20} color={theme.colors.mutedForeground} />
          <AppText style={{ flex: 1 }}>{item.label}</AppText>
        </Pressable>
      ))}
      {error && <ErrorBanner message={error} />}
    </Card>
  );
}
