import { decodeHeic, HEIC_EXTENSIONS, isHeicFile } from "./heic-convert";
import { downscaleImageFile, encodeScaledImage, MATCH_IMAGE_MAX_EDGE, type DownscaledImage } from "./image-downscale";
import { validateNailPhotoFile } from "./nail-photo";

/** `accept` for the photo inputs; the extensions let pickers that don't know HEIC offer iPhone photos. */
export const MATCH_PHOTO_ACCEPT = ["image/*", ...HEIC_EXTENSIONS].join(",");

/** Browser steps of `prepareMatchPhoto`, injectable for tests. */
export interface MatchPhotoDeps {
  isHeicFile: (file: File) => Promise<boolean>;
  downscale: (file: File) => Promise<DownscaledImage>;
  convertHeic: (file: File) => Promise<DownscaledImage>;
}

const browserDeps: MatchPhotoDeps = {
  isHeicFile,
  downscale: (file) => downscaleImageFile(file),
  convertHeic: async (file) => encodeScaledImage(await decodeHeic(file), MATCH_IMAGE_MAX_EDGE, 0.85, "image/jpeg"),
};

/**
 * Turns a chosen photo into the small copy that is matched, in the browser. A HEIC photo this
 * browser cannot read itself (all but Safari) goes through the lazily loaded converter that nail
 * photos use (#318). Throws an Error with a message for the user when the photo cannot be read.
 */
export async function prepareMatchPhoto(file: File, deps: MatchPhotoDeps = browserDeps): Promise<DownscaledImage> {
  const heic = await deps.isHeicFile(file);
  const problem = validateNailPhotoFile(file, heic);
  if (problem) throw new Error(problem);
  try {
    return await deps.downscale(file);
  } catch {
    if (!heic) throw new Error("This photo couldn’t be read. Try another one, or save it as a JPEG first.");
  }
  return deps.convertHeic(file);
}
