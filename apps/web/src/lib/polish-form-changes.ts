import type { PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";

/** The form fields each request field comes from; `status` and `quantity` are decided below. */
const SOURCES: Partial<Record<keyof PolishUpdateRequest, readonly string[]>> = {
  // The API reads a brand and a name only together.
  brand: ["brand", "name"],
  name: ["brand", "name"],
  color: ["color"],
  vendorHex: ["colorHex"],
  finish: ["finishes"],
  finishes: ["finishes"],
  collection: ["collection"],
  purchasePrice: ["purchasePrice", "purchaseCurrency"],
  purchaseCurrency: ["purchasePrice", "purchaseCurrency"],
  size: ["size"],
  rating: ["rating"],
  notes: ["notes"],
  tags: ["tags"],
};

/**
 * The part of an edit the user made. The rest is what the form loaded, perhaps long ago: sending it
 * back would undo a change saved on another device since.
 */
export function changedPolishFields<F extends { status: PolishStatus; quantity: string }>(
  loaded: F,
  form: F,
  payload: PolishUpdateRequest
): PolishUpdateRequest {
  const changed = (field: string) =>
    JSON.stringify(form[field as keyof F]) !== JSON.stringify(loaded[field as keyof F]);
  // The saved status, not the picked one: an owned polish saved with 0 bottles is archived.
  const statusChanged = payload.status !== loaded.status;
  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => {
      if (key === "status") return statusChanged;
      if (key === "quantity") return statusChanged || changed("quantity");
      return SOURCES[key as keyof PolishUpdateRequest]?.some(changed);
    })
  );
}
