import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { useAuth } from "@/auth/auth-provider";
import { AccountMenuCard } from "@/components/account-menu";
import { ExportCollectionCard } from "@/components/export-collection";
import { AppText, Button, Card, MIN_TOUCH_TARGET } from "@/components/ui";
import { useTheme } from "@/theme/theme";

const APP_VERSION = Constants.expoConfig?.version ?? "dev";

export default function ProfileScreen() {
  const { user } = useAuth();
  const theme = useTheme();
  const router = useRouter();

  return (
    <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}>
      <Card>
        <AppText variant="label" muted>
          Signed in as
        </AppText>
        <AppText variant="heading" testID="profile-name">
          {user?.name ?? "—"}
        </AppText>
        {user?.email && user.email !== user.name ? <AppText muted>{user.email}</AppText> : null}
      </Card>

      <Card>
        <AppText variant="label" muted>
          Import
        </AppText>
        <AppText variant="small" muted>
          Bring in a spreadsheet of your polishes as a CSV file.
        </AppText>
        <Button
          title="Import from CSV"
          variant="outline"
          onPress={() => router.push("/import")}
          style={{ minHeight: MIN_TOUCH_TARGET }}
          testID="profile-import"
        />
      </Card>

      <ExportCollectionCard />

      <AccountMenuCard version={APP_VERSION} />

      <AppText variant="small" muted selectable style={{ textAlign: "center" }} testID="profile-version">
        Version {APP_VERSION}
      </AppText>
    </ScrollView>
  );
}
