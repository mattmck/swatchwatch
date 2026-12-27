import type { Polish, PublicLookStep, PublicWishlistItem } from "swatchwatch-shared";

type Shared = Pick<PublicWishlistItem | PublicLookStep, "hex" | "finishes" | "estimated" | "topper">;

/** A polish from a share link, as `PolishSwatch` wants it, so a guess and a topper look here as they do in the app. */
export function sharedPolish({ hex, finishes, estimated, topper }: Shared): Pick<Polish, "vendorHex" | "nameHex" | "finishes" | "productCategory"> {
  return { [estimated ? "nameHex" : "vendorHex"]: hex ?? undefined, finishes, productCategory: topper ? "topper" : "color" };
}
