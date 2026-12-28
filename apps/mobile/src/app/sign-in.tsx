import { useState } from "react";
import { View } from "react-native";
import { DISPLAY_NAME_MAX_LENGTH, normalizeDisplayName } from "swatchwatch-shared";
import { SafeAreaView } from "react-native-safe-area-context";
import { API_BASE_URL, DEV_USER_ID } from "@/config/env";
import { useAuth } from "@/auth/auth-provider";
import { FormInput } from "@/components/polish-form-fields";
import { AppText, Button, Card, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import { useTheme } from "@/theme/theme";

/** Sign-in screen, outside the `(app)` group. One body per auth mode. */
export default function SignInScreen() {
  const { mode, signIn, busy, error, newAccount } = useAuth();
  const theme = useTheme();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <View style={{ flex: 1, justifyContent: "center", padding: theme.spacing(6), gap: theme.spacing(6) }}>
        <View style={{ alignItems: "center", gap: theme.spacing(3) }}>
          <BrandDrop />
          <AppText variant="title" accessibilityRole="header">
            SwatchWatch
          </AppText>
          <AppText muted style={{ textAlign: "center" }}>
            Your polish collection in your pocket. Scan a bottle in the aisle and know if you own it.
          </AppText>
        </View>

        {mode === "dev-bypass" && (
          <Card>
            <AppText variant="label" muted>
              Development mode
            </AppText>
            <AppText variant="small" muted>
              Signs in as dev user {DEV_USER_ID} with a `Bearer dev:{DEV_USER_ID}` token, validated by{" "}
              {API_BASE_URL}/auth/validate. Needs the local Functions host with AUTH_DEV_BYPASS=true.
            </AppText>
            <Button title="Continue as dev user" variant="brand" loading={busy} onPress={() => void signIn()} testID="dev-sign-in" />
          </Card>
        )}

        {newAccount && <NewAccountCard suggestedName={newAccount.name} />}

        {mode === "entra" && !newAccount && (
          <Button title="Sign in or create account" variant="brand" loading={busy} onPress={() => void signIn()} />
        )}

        {mode === "unconfigured" && (
          <Card>
            <AppText variant="heading">Sign-in isn&apos;t configured</AppText>
            <AppText variant="small" muted>
              This build has no Entra settings. Set EXPO_PUBLIC_B2C_TENANT, EXPO_PUBLIC_B2C_TENANT_ID and
              EXPO_PUBLIC_B2C_CLIENT_ID in apps/mobile/.env.local, or EXPO_PUBLIC_AUTH_DEV_BYPASS=true for local
              development, then restart the bundler.
            </AppText>
          </Card>
        )}

        {error && <ErrorBanner message={error} />}
      </View>
    </SafeAreaView>
  );
}

/** The sign-in worked but has no account: a new person, or one who deleted theirs. Nothing starts one but this button. */
function NewAccountCard({ suggestedName }: { suggestedName: string }) {
  const { createAccount, signOut, busy } = useAuth();
  const [name, setName] = useState(suggestedName);
  const displayName = normalizeDisplayName(name);
  return (
    <Card testID="new-account">
      <AppText variant="heading" accessibilityRole="header">
        Set up your account
      </AppText>
      <AppText>There is no SwatchWatch account for this sign-in. Enter your name to start one.</AppText>
      <FormInput
        accessibilityLabel="Your name"
        placeholder="Your name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        editable={!busy}
        style={{ minHeight: MIN_TOUCH_TARGET }}
        testID="new-account-name"
      />
      <Button
        title="Start my account"
        variant="brand"
        loading={busy}
        disabled={!displayName}
        onPress={() => displayName && void createAccount(displayName)}
        testID="new-account-start"
      />
      <Button title="Sign out" variant="outline" disabled={busy} onPress={() => void signOut()} />
    </Card>
  );
}

/** The brand monogram's polish drop, drawn with views (no SVG dependency). */
function BrandDrop() {
  const theme = useTheme();
  return (
    <View
      style={{
        width: 72,
        height: 72,
        borderRadius: 20,
        backgroundColor: theme.colors.brand.purpleDeep,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          borderTopLeftRadius: 2,
          transform: [{ rotate: "45deg" }],
          backgroundColor: theme.colors.brand.pink,
        }}
      />
    </View>
  );
}
