import type { Polish, PolishCreateResponse, PolishSaved, PolishStatus } from "swatchwatch-shared";
import { normalizeHexColor } from "swatchwatch-shared";

/**
 * The rules of the manual add form (`/polishes/new`): what is wrong with a field, in a sentence a
 * person can act on, and which field an answer of the API is about. Pure.
 */

export interface ManualAddFields {
  brand: string;
  name: string;
  color: string;
  colorHex: string;
  collection: string;
  /** As typed; empty while the number is being replaced. */
  quantity: string;
  size: string;
  purchasePrice: string;
  purchaseCurrency: string;
  notes: string;
  /** Comma-separated. */
  tags: string;
}

export type ManualAddField = keyof ManualAddFields;
export type ManualAddErrors = Partial<Record<ManualAddField, string>>;

/** In the order they are on the page: focus goes to the first one with an error. */
export const MANUAL_ADD_FIELDS: readonly ManualAddField[] = [
  "brand", "name", "color", "colorHex", "collection", "quantity", "size", "purchasePrice", "purchaseCurrency", "notes", "tags",
];

/** Fields about the shade itself, not asked for when the polish is the catalog's. */
const SHADE_FIELDS: ReadonlySet<ManualAddField> = new Set(["brand", "name", "color", "colorHex", "collection"]);
/** Fields inside the folded "More details". */
const MORE_FIELDS: ReadonlySet<ManualAddField> = new Set([
  "collection", "quantity", "size", "purchasePrice", "purchaseCurrency", "notes", "tags",
]);

// The API's own limits (`packages/functions/src/lib/polish-request.ts`, `inventory.ts`).
const MAX_TEXT = 200;
const MAX_NOTES = 10_000;
const MAX_TAGS = 100;
const MAX_TAG = 100;
const MAX_QUANTITY = 9_999;
const MAX_PRICE = 99_999_999.99;

const LABELS: Record<ManualAddField, string> = {
  brand: "brand",
  name: "name",
  color: "color",
  colorHex: "color code",
  collection: "collection",
  quantity: "quantity",
  size: "size",
  purchasePrice: "purchase price",
  purchaseCurrency: "currency",
  notes: "notes",
  tags: "tags",
};

export function parseTags(tags: string): string[] {
  return tags.split(",").map((tag) => tag.trim()).filter(Boolean);
}

/** The typed price as a number, null when empty, NaN when it is not one. "12,50" is 12.5. */
export function parsePrice(price: string): number | null {
  const text = price.trim().replace(",", ".");
  if (!text) return null;
  const value = /^-?\d*\.?\d+$|^-?\d+\.$/.test(text) ? Number(text) : Number.NaN;
  return Math.round(value * 100) / 100;
}

/** A count that can be saved as typed; an empty box counts as the smallest one. */
export function isQuantity(quantity: string, min: number): boolean {
  const value = quantity.trim() === "" ? min : Number(quantity);
  return Number.isInteger(value) && value >= min && value <= MAX_QUANTITY;
}

/** What is wrong, by field; empty when the form can be sent. */
export function validateManualAdd(
  form: ManualAddFields,
  options: { catalogPolish: boolean; minQuantity: number }
): ManualAddErrors {
  const errors: ManualAddErrors = {};
  if (!form.brand.trim()) errors.brand = "Enter the brand, such as OPI.";
  if (!form.name.trim()) errors.name = "Enter the name on the bottle.";
  if (!form.color.trim()) errors.color = "Enter the color in a word, such as Red or Teal.";
  if (form.colorHex.trim() && !normalizeHexColor(form.colorHex)) {
    errors.colorHex = "The color code must look like #C2185B. Pick a color, or clear the box.";
  }
  for (const field of ["brand", "name", "color", "collection", "size"] as const) {
    if (form[field].length > MAX_TEXT) errors[field] = `This is too long: ${MAX_TEXT} characters at most.`;
  }
  if (form.notes.length > MAX_NOTES) errors.notes = `The notes are too long: ${MAX_NOTES.toLocaleString("en-US")} characters at most.`;
  if (!isQuantity(form.quantity, options.minQuantity)) {
    errors.quantity = `Enter a whole number from ${options.minQuantity} to ${MAX_QUANTITY.toLocaleString("en-US")}.`;
  }

  const price = parsePrice(form.purchasePrice);
  if (price !== null && !(price >= 0 && price <= MAX_PRICE)) errors.purchasePrice = "Enter the price as a number, such as 12.50.";
  const currency = form.purchaseCurrency.trim();
  if (currency && !/^[A-Za-z]{3}$/.test(currency)) errors.purchaseCurrency = "Enter a 3-letter code, such as USD.";

  const tags = parseTags(form.tags);
  if (tags.length > MAX_TAGS) errors.tags = `Use at most ${MAX_TAGS} tags.`;
  else if (tags.some((tag) => tag.length > MAX_TAG)) errors.tags = `A tag can be at most ${MAX_TAG} characters. Separate tags with commas.`;

  if (options.catalogPolish) for (const field of SHADE_FIELDS) delete errors[field];
  return errors;
}

export function firstInvalidField(errors: ManualAddErrors): ManualAddField | null {
  return MANUAL_ADD_FIELDS.find((field) => errors[field]) ?? null;
}

export function isFoldedField(field: ManualAddField): boolean {
  return MORE_FIELDS.has(field);
}

/**
 * The field a refusal of the API is about, with the message in the form's words, or null when it is
 * about none of them. The API's validation messages start with the request field's name
 * ("purchasePrice must be a number"); renaming one's own polish to a taken name has a code.
 */
export function serverFieldError(error: { status?: number; message?: string; body?: unknown }): ManualAddErrors | null {
  if ((error.body as { code?: string } | null | undefined)?.code === "shade_identity_taken") {
    return { name: "There is already a polish with this brand and name. Use another name." };
  }
  if (error.status !== 400 || !error.message) return null;
  const [word] = error.message.split(" ", 1);
  const field = word === "vendorHex" ? "colorHex" : MANUAL_ADD_FIELDS.find((name) => name === word);
  if (!field) return null;
  return { [field]: `The ${LABELS[field]}${error.message.slice(word.length).replace(/\.?$/, ".")}` };
}

/** `saved` of a create's answer. An API from before it had none still says whose the polish is. */
export function savedOf(created: Polish & Partial<Pick<PolishCreateResponse, "saved">>): PolishSaved {
  return created.saved ?? { as: created.ownSubmitted ? "private" : "catalog", alreadyHeld: false };
}

const WHERE: Record<PolishStatus, string> = {
  owned: "in your collection",
  wishlist: "on your wishlist",
  destash: "on your destash list",
  archived: "in your archive",
};
const LIST: Record<PolishStatus, string> = {
  owned: "collection",
  wishlist: "wishlist",
  destash: "destash list",
  archived: "archive",
};

const bottles = (count: number) => (count === 1 ? "1 bottle" : `${count} bottles`);

export interface SaveAsked {
  /** The brand and name were typed, not chosen from the catalog. */
  typedByHand: boolean;
  /** The list the save asked for. */
  asked?: PolishStatus | null;
  /** The save was "Add another bottle", sent for the first time: a repeat may have added none. */
  addedBottle?: boolean;
}

/** What the page says after a save, from what the API answered (`saved`). */
export function savedMessage(
  polish: Pick<Polish, "brand" | "name" | "status" | "quantity">,
  saved: PolishSaved,
  options: SaveAsked
): { title: string; text: string } {
  const label = `${polish.brand} ${polish.name}`;
  const status = polish.status ?? "owned";
  const where = `${label} is ${WHERE[status]}.`;
  // Only these two lists hold bottles; the others may still carry an old count.
  const held = (status === "owned" || status === "destash") && polish.quantity ? polish.quantity : 0;

  if (!saved.alreadyHeld) {
    return saved.as === "private"
      ? { title: "Saved as your own polish", text: `${where} This is your own private polish, not the catalog’s: only you can see it.` }
      : {
          title: "Added from the catalog",
          text: options.typedByHand
            ? `${where} The catalog has this polish, so its name, color and finish are the catalog’s, not the ones you typed.`
            : `${where} Its name, color and finish come from the catalog.`,
        };
  }
  if (saved.movedFrom && saved.movedFrom !== status) {
    return {
      title: `Moved from your ${LIST[saved.movedFrom]}`,
      text: `${where}${held ? ` You have ${bottles(held)} of it.` : ""}`,
    };
  }
  if (status === "owned" && options.asked && options.asked !== "owned") {
    // The API never takes a polish out of the collection because it was named again.
    return {
      title: "Already in your collection",
      text: `${label} stays in your collection${held ? ` with ${bottles(held)}` : ""}: it was not moved to your ${LIST[options.asked]}, and no bottle was added. To move it, open the polish.`,
    };
  }
  if (saved.anotherBottle || options.addedBottle) {
    return {
      title: `You now have ${bottles(polish.quantity ?? 1)}`,
      text: `${label} was in your collection already, so this was added as another bottle.${options.typedByHand ? " What you had written on it was kept." : ""}`,
    };
  }
  const kept = options.typedByHand ? "" : " Your details were saved to it.";
  return status === "owned"
    ? { title: "You had this polish already", text: `${where} No bottle was added${held ? `: you have ${bottles(held)} of it` : ""}.${kept} If one is missing, open the polish to add it.` }
    : { title: `Already ${WHERE[status]}`, text: `${label} was there before, so nothing was added twice.${kept}` };
}
