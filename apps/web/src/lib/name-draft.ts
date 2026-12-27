/**
 * The name being typed on the first-run screen, kept for this tab so that a reload ("Update
 * available", a renewed sign-in) does not lose it. Cleared once saved, and on sign-out or a change of
 * account (`device-account.ts`).
 */
const NAME_DRAFT_KEY = "swatchwatch:name-draft";

type DraftStore = Pick<Storage, "getItem" | "setItem">;

export function writeNameDraft(storage: DraftStore | null | undefined, accountId: string, name: string): void {
  try {
    storage?.setItem(NAME_DRAFT_KEY, name ? JSON.stringify({ accountId, name }) : "");
  } catch {
    // Blocked storage: the name is only kept on the screen.
  }
}

export function readNameDraft(storage: DraftStore | null | undefined, accountId: string): string {
  try {
    const draft = JSON.parse(storage?.getItem(NAME_DRAFT_KEY) || "null") as { accountId?: unknown; name?: unknown } | null;
    return draft?.accountId === accountId && typeof draft.name === "string" ? draft.name : "";
  } catch {
    return "";
  }
}

export function clearNameDraft(storage: DraftStore | null | undefined): void {
  writeNameDraft(storage, "", "");
}
