import { usePreventRemove } from "expo-router";
import { useReducer, useRef } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { ACCOUNT_DELETE_CONFIRMATION, ACCOUNT_DELETE_IDENTITY_NOTE } from "swatchwatch-shared";
import { deleteAccount } from "@/api/client";
import { useAuth } from "@/auth/auth-provider";
import { FormInput } from "@/components/polish-form-fields";
import { AppText, Button, Card, CenteredState, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import {
  accountDeletionReducer,
  canSubmitDeletion,
  INITIAL_ACCOUNT_DELETION,
  runAccountDeletion,
  signOutAfterDeletion,
} from "@/lib/account-deletion";
import { useTheme } from "@/theme/theme";

const DELETED_ITEMS = [
  "Your collection and wishlist",
  "Your mani log and wear history",
  "Your nail and mani photos",
  "Your saved looks, and every wishlist or look link you shared",
];

/**
 * Delete account (web: `/account` and its dialog, #539). Two confirmations, the second typed; the
 * request is sent only by "Delete my account", and the user stays signed in unless the API
 * confirms the delete.
 */
export default function DeleteAccountScreen() {
  const theme = useTheme();
  const { user, signOut } = useAuth();
  const [state, dispatch] = useReducer(accountDeletionReducer, INITIAL_ACCOUNT_DELETION);
  /** Set at the tap, before the next render, so a double tap sends one request. */
  const sending = useRef(false);
  const isAdmin = user?.role === "admin";
  const deleting = state.step === "deleting";

  // Going back mid-request would hide the answer.
  usePreventRemove(deleting);

  async function submit() {
    if (sending.current || !canSubmitDeletion(state)) return;
    sending.current = true;
    try {
      await runAccountDeletion({ deleteAccount, signOut, dispatch });
    } finally {
      sending.current = false;
    }
  }

  if (state.step === "deleted") {
    return <CenteredState loading title="Your account was deleted" message="Signing you out…" />;
  }
  if (state.step === "sign-out-failed") {
    return (
      <CenteredState
        title="Your account was deleted"
        message="We couldn't sign you out on this device. Please try again."
        action={
          <Button title="Sign out" onPress={() => void signOutAfterDeletion({ signOut, dispatch })} style={{ minHeight: MIN_TOUCH_TARGET }} />
        }
      />
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}
      >
        {state.step === "warn" ? (
          <Card testID="delete-account-warn">
            <AppText variant="heading" accessibilityRole="header">
              Delete your account?
            </AppText>
            <AppText>This permanently deletes everything you have saved in SwatchWatch. It cannot be undone.</AppText>
            <View style={{ gap: theme.spacing(1) }}>
              {DELETED_ITEMS.map((item) => (
                <View key={item} style={{ flexDirection: "row", gap: theme.spacing(2) }}>
                  <AppText variant="small" accessible={false}>
                    •
                  </AppText>
                  <AppText variant="small" style={{ flex: 1 }}>
                    {item}
                  </AppText>
                </View>
              ))}
            </View>
            <AppText variant="small" muted>
              {ACCOUNT_DELETE_IDENTITY_NOTE}
            </AppText>
            {isAdmin && (
              <AppText variant="small" testID="delete-account-admin-note">
                Admin accounts cannot be deleted here. Remove the admin role first.
              </AppText>
            )}
            <Button
              title="Continue"
              variant="destructive"
              disabled={isAdmin}
              onPress={() => dispatch({ type: "continue", isAdmin })}
              style={{ minHeight: MIN_TOUCH_TARGET }}
              testID="delete-account-continue"
            />
          </Card>
        ) : (
          <Card testID="delete-account-type">
            <AppText variant="heading" accessibilityRole="header">
              Type {ACCOUNT_DELETE_CONFIRMATION} to confirm
            </AppText>
            <AppText>Your account and everything in it will be deleted straight away. It cannot be undone.</AppText>
            <FormInput
              accessibilityLabel={`Type ${ACCOUNT_DELETE_CONFIRMATION}`}
              value={state.typed}
              onChangeText={(text) => dispatch({ type: "typed", text })}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              editable={!deleting}
              invalid={state.error !== null}
              style={{ minHeight: MIN_TOUCH_TARGET }}
              testID="delete-account-input"
            />
            {state.error && <ErrorBanner message={state.error} />}
            <Button
              title={deleting ? "Deleting…" : "Delete my account"}
              variant="destructive"
              loading={deleting}
              disabled={!canSubmitDeletion(state)}
              onPress={() => void submit()}
              style={{ minHeight: MIN_TOUCH_TARGET }}
              testID="delete-account-submit"
            />
            <Button
              title="Cancel"
              variant="outline"
              disabled={deleting}
              onPress={() => dispatch({ type: "cancel" })}
              style={{ minHeight: MIN_TOUCH_TARGET }}
              testID="delete-account-cancel"
            />
          </Card>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
