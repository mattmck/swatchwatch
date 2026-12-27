/**
 * The camera, the photo picker and the re-encoder each leave the photo as a file in the app's cache.
 * Nail, mani and match photos are private and are kept in memory only, so those files are deleted as
 * soon as the photo is prepared, and whatever is left goes on sign-out.
 *
 * Not yet seen on a device (#991): only the choice of files is tested (`temp-photo-paths.ts`).
 */
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { isTempPhoto, TEMP_PHOTO_FOLDERS } from "./temp-photo-paths";

export function deleteTempPhoto(uri: string | null | undefined): void {
  if (Platform.OS === "web" || !uri) return;
  try {
    if (!isTempPhoto(uri, Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Sign-out tries again, and the system clears the cache eventually.
  }
}

/** Every photo file the app left behind, on sign-out. */
export function clearTempPhotos(): void {
  if (Platform.OS === "web") return;
  for (const name of TEMP_PHOTO_FOLDERS) {
    try {
      const folder = new Directory(Paths.cache, name);
      if (folder.exists) folder.delete();
    } catch {
      // As above.
    }
  }
}
