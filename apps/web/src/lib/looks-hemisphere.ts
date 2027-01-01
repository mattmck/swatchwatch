import { hemisphereOfTimeZone, type Hemisphere } from "swatchwatch-shared";

/**
 * Whose seasons "Trending now" follows (#999): the browser's time zone decides, and the toggle on the
 * tab overrides it on this device. A device setting, not an account one, and nothing is sent anywhere.
 */
export const HEMISPHERE_KEY = "swatchwatch-looks-hemisphere";

export function readHemisphere(storage: Pick<Storage, "getItem"> | null, timeZone: string | undefined): Hemisphere {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(HEMISPHERE_KEY) ?? null;
  } catch {
    // Blocked storage: the time zone decides.
  }
  return stored === "north" || stored === "south" ? stored : hemisphereOfTimeZone(timeZone);
}

export function writeHemisphere(storage: Pick<Storage, "setItem"> | null, hemisphere: Hemisphere): void {
  try {
    storage?.setItem(HEMISPHERE_KEY, hemisphere);
  } catch {
    // Blocked storage: the choice lasts until the page is left.
  }
}
