import { copyText } from "./clipboard";

/** Absolute URL of a public page, from the page's origin and the API's `path` (`/w/?token=…`, `/l/?token=…`). */
export function buildShareUrl(origin: string, path: string): string {
  return new URL(path, origin).toString();
}

/** Whether this browser has a share sheet (phones, and some desktop browsers). */
export function canUseShareSheet(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** Open the share sheet; if the browser refuses, copy the link instead. Closing the sheet is not a failure. */
export async function shareOrCopy(title: string, url: string): Promise<"shared" | "closed" | "copied" | "failed"> {
  try {
    await navigator.share({ title, url });
    return "shared";
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") return "closed";
    return (await copyText(url)) ? "copied" : "failed";
  }
}
