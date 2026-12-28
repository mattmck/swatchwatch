import { useState } from "react";
import { View } from "react-native";
import { MAX_LOOK_NAME_LENGTH, normalizeLookName, type SavedLook } from "swatchwatch-shared";
import { templateNameOf } from "@/lib/saved-look-view";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useTheme } from "@/theme/theme";
import { FormInput } from "./polish-form-fields";
import { AppText, Button } from "./ui";

/**
 * A saved look's name, with a way to change it in place. Left empty, the look goes by its own title
 * again. The name is for its owner only: what is shared keeps the look's title.
 */
export function LookName({ look, onRename }: { look: SavedLook; onRename: (name: string) => Promise<boolean> }) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isMounted = useIsMounted();
  const title = templateNameOf(look);

  if (draft === null) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
        <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
          {look.name}
        </AppText>
        <Button title="Rename" variant="ghost" compact accessibilityLabel={`Rename ${look.name}`} onPress={() => setDraft(look.name === title ? "" : look.name)} />
      </View>
    );
  }

  async function save(typed: string) {
    const name = normalizeLookName(typed) ?? title;
    if (name === look.name) return setDraft(null);
    setBusy(true);
    const closes = await onRename(name);
    if (!isMounted()) return;
    setBusy(false);
    if (closes) setDraft(null);
  }

  return (
    <View style={{ gap: theme.spacing(2), marginBottom: theme.spacing(2) }}>
      <FormInput
        accessibilityLabel={`Name for ${look.name}`}
        autoFocus
        value={draft}
        maxLength={MAX_LOOK_NAME_LENGTH}
        placeholder={title}
        editable={!busy}
        returnKeyType="done"
        onChangeText={setDraft}
        onSubmitEditing={() => void save(draft)}
      />
      <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
        <Button title="Save name" compact loading={busy} onPress={() => void save(draft)} />
        <Button title="Cancel" variant="ghost" compact accessibilityLabel="Cancel renaming" disabled={busy} onPress={() => setDraft(null)} />
      </View>
    </View>
  );
}
