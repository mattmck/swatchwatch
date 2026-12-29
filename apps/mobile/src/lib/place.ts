import { placeOfPolish, type Polish } from "swatchwatch-shared";
import { useUserFeatures } from "./use-user-features";

/** Where a polish lives (#1117), as the web says it; nothing while the feature `storagePlaces` is off. */
export function usePlaceName(): (polish: Pick<Polish, "status" | "storagePlace">) => string | null {
  const { storagePlaces } = useUserFeatures();
  return (polish) => (storagePlaces ? (placeOfPolish(polish)?.name ?? null) : null);
}
