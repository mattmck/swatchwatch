import type { ManicureLook } from "swatchwatch-shared";
import { AppText } from "./ui";

/** "Look: French Modern", on the mani form and in the log. */
export function LookLine({ look }: { look: ManicureLook }) {
  return (
    <AppText variant="small" testID="mani-look">
      Look:{" "}
      <AppText variant="small" style={{ fontWeight: "600" }}>
        {look.name}
      </AppText>
    </AppText>
  );
}
