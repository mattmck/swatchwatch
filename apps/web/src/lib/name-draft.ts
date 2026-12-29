/**
 * What was filled in on the screens before the app, kept for this tab so that a reload ("Update
 * available", a renewed sign-in) does not lose it: the name being typed, and that the box about email
 * was unticked (#1081; the choice only, never the address). Cleared together once saved, and on
 * sign-out or a change of account (`device-account.ts`).
 */
const NAME_DRAFT_KEY = "swatchwatch:name-draft";

type DraftStore = Pick<Storage, "getItem" | "setItem">;
type Draft = { name: string; noEmail: boolean };

function readDraft(storage: DraftStore | null | undefined, accountId: string): Draft {
  try {
    const draft = JSON.parse(storage?.getItem(NAME_DRAFT_KEY) || "null") as
      | { accountId?: unknown; name?: unknown; noEmail?: unknown }
      | null;
    if (draft?.accountId === accountId) {
      return { name: typeof draft.name === "string" ? draft.name : "", noEmail: draft.noEmail === true };
    }
  } catch {
    // Blocked storage, or something else in it: nothing was kept.
  }
  return { name: "", noEmail: false };
}

function writeDraft(storage: DraftStore | null | undefined, accountId: string, { name, noEmail }: Draft): void {
  try {
    const draft = { accountId, name, ...(noEmail ? { noEmail } : {}) };
    storage?.setItem(NAME_DRAFT_KEY, name || noEmail ? JSON.stringify(draft) : "");
  } catch {
    // Blocked storage: it is only kept on the screen.
  }
}

export function writeNameDraft(storage: DraftStore | null | undefined, accountId: string, name: string): void {
  writeDraft(storage, accountId, { ...readDraft(storage, accountId), name });
}

export function readNameDraft(storage: DraftStore | null | undefined, accountId: string): string {
  return readDraft(storage, accountId).name;
}

export function writeWantsEmailDraft(storage: DraftStore | null | undefined, accountId: string, wants: boolean): void {
  writeDraft(storage, accountId, { ...readDraft(storage, accountId), noEmail: !wants });
}

/** The box is ticked unless this person unticked it in this tab. */
export function readWantsEmailDraft(storage: DraftStore | null | undefined, accountId: string): boolean {
  return !readDraft(storage, accountId).noEmail;
}

export function clearNameDraft(storage: DraftStore | null | undefined): void {
  writeDraft(storage, "", { name: "", noEmail: false });
}
