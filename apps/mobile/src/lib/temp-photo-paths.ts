/** Folders in the app's cache where the camera, the photo picker and the re-encoder leave their files. */
export const TEMP_PHOTO_FOLDERS = ["ImagePicker", "ImageManipulator", "Camera"] as const;

/** One folder has two names on each system: `/private/var` on iOS, `/data/data/<app>` on Android. */
function normalize(uri: string): string {
  return uri.replace(/^file:\/\//, "").replace(/^\/private(?=\/)/, "").replace(/^\/data\/data\//, "/data/user/0/");
}

/** True only for a file of one of those folders: a photo in the user's library is never the app's to delete. */
export function isTempPhoto(uri: string, cacheUri: string): boolean {
  const cache = normalize(cacheUri).replace(/\/*$/, "/");
  const path = normalize(uri);
  if (!uri.startsWith("file://") || cache === "/" || !path.startsWith(cache) || path.split("/").includes("..")) return false;
  const [folder, ...rest] = path.slice(cache.length).split("/");
  return (TEMP_PHOTO_FOLDERS as readonly string[]).includes(folder) && rest.length > 0 && rest[rest.length - 1] !== "";
}
