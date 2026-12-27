"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SavedLookReplaceOption } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { deleteSavedLook, listSavedLooks, renameSavedLook, saveLookToServer } from "@/lib/api";
import { readDeviceAccount } from "@/lib/device-account";
import {
  SAVED_LOOKS_CACHE_KEY,
  addSavedLook,
  looksToUpload,
  mergeSavedLooks,
  pendingLooksKey,
  readLookList,
  removeSavedLook,
  replaceSavedLook,
  saveFailure,
  writeLookList,
  type SavedLook,
} from "@/lib/looks-saved";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

export type SaveResult =
  | { kind: "saved"; look: SavedLook }
  /** Not reached: kept on this device and sent on a later visit. */
  | { kind: "device" }
  /** The account is full: nothing was saved. */
  | { kind: "full"; options: SavedLookReplaceOption[] }
  | { kind: "failed" };

export interface SaveLookOptions {
  /** Key of the look the user chose to remove for this one. */
  replace?: string;
  /** The user agreed to end that look's share link. */
  endShare?: boolean;
}

/**
 * A look can be renamed on this device while it is being uploaded: the account has the name that was
 * sent, so it is told the new one. When that fails the look keeps the name the account has.
 */
async function sendLatestName(pendingKey: string, sent: SavedLook, stored: SavedLook): Promise<SavedLook> {
  const local = readLookList(pendingKey).find((l) => l.id === sent.id);
  return local && local.name !== sent.name ? renameSavedLook(sent.id, local.name).catch(() => stored) : stored;
}

interface Lists {
  /** The account's looks as last heard from the server (or the copy on this device). */
  server: SavedLook[];
  /** Saves the server has not taken. */
  pending: SavedLook[];
}

/**
 * The account's saved looks plus the ones still waiting on this device (`lib/looks-saved.ts`). Starts
 * from the copy on this device; `status` says whether the server has answered, so the page never
 * takes a failed request for an empty list.
 */
export function useSavedLooks() {
  // The account this page was opened for: a save that finishes after sign-out stays with it (#682).
  const [deviceAccount] = useState(() => readDeviceAccount(safeLocalStorage()));
  const pendingKey = pendingLooksKey(deviceAccount);
  // False once this account has signed out, here or in another tab: nothing more is written for it
  // to the shared list, and nothing is uploaded.
  const stillSameAccount = useCallback(() => readDeviceAccount(safeLocalStorage()) === deviceAccount, [deviceAccount]);
  const [lists, setLists] = useState<Lists>(() => ({
    server: readLookList(SAVED_LOOKS_CACHE_KEY),
    pending: readLookList(pendingKey),
  }));
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<{ tick: number; ok: boolean } | null>(null);
  // Changes made while the list is loading win over what it brings back.
  const changes = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const startedAt = changes.current;
        const server = await listSavedLooks();
        const uploads: { sent: SavedLook; stored: SavedLook }[] = [];
        for (const look of looksToUpload(readLookList(pendingKey), server)) {
          // Signed out or switched meanwhile: the rest must not go up as someone else.
          if (!stillSameAccount()) return;
          try {
            uploads.push({ sent: look, stored: await saveLookToServer(look) });
          } catch (error) {
            // It stays on this device, where the Saved tab says so. A full account takes none of the rest either.
            if (saveFailure(error).kind === "full") break;
          }
        }
        const uploaded: SavedLook[] = [];
        for (const { sent, stored } of uploads) {
          if (!stillSameAccount()) return;
          uploaded.push(await sendLatestName(pendingKey, sent, stored));
        }
        if (!stillSameAccount()) return;
        // Something was saved or removed meanwhile: ask again rather than undo it on screen.
        const current = changes.current === startedAt ? server : await listSavedLooks();
        const merged = mergeSavedLooks(current, uploaded);
        const pending = looksToUpload(readLookList(pendingKey), merged).reverse();
        writeLookList(pendingKey, pending);
        writeLookList(SAVED_LOOKS_CACHE_KEY, merged);
        if (cancelled) return;
        setLists({ server: merged, pending });
        setAnswer({ tick, ok: true });
      } catch {
        // Offline or an API without /api/looks: keep showing the lists on this device, and say so.
        if (!cancelled) setAnswer({ tick, ok: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingKey, stillSameAccount, tick]);

  const save = useCallback(
    async (look: SavedLook, options?: SaveLookOptions): Promise<SaveResult> => {
      try {
        const saved = await saveLookToServer(look, options);
        // After a sign-out the new name must not go up as someone else's.
        const stored = stillSameAccount() ? await sendLatestName(pendingKey, look, saved) : saved;
        changes.current += 1;
        const removeReplaced = (list: readonly SavedLook[]) => (options?.replace ? removeSavedLook(list, options.replace) : list);
        setLists((current) => ({
          server: addSavedLook(removeReplaced(current.server), stored),
          pending: removeSavedLook(current.pending, stored.id),
        }));
        if (stillSameAccount()) {
          writeLookList(SAVED_LOOKS_CACHE_KEY, addSavedLook(removeReplaced(readLookList(SAVED_LOOKS_CACHE_KEY)), stored));
        }
        writeLookList(pendingKey, removeSavedLook(readLookList(pendingKey), stored.id));
        // The API replaces only when it has to; its list says what it did.
        if (options?.replace) retry();
        return { kind: "saved", look: stored };
      } catch (error) {
        const failure = saveFailure(error);
        if (failure.kind === "full") return failure;
        // A look waiting on this device goes up without the choice of what to replace, which a full
        // account refuses every time: a replace works now or not at all.
        if (failure.kind === "rejected" || options?.replace) return { kind: "failed" };
        if (!writeLookList(pendingKey, addSavedLook(readLookList(pendingKey), look))) return { kind: "failed" };
        setLists((current) => ({ ...current, pending: addSavedLook(current.pending, look) }));
        return { kind: "device" };
      }
    },
    [pendingKey, retry, stillSameAccount]
  );

  /** Resolves false when the server could not be reached; the look is then still saved. */
  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const onlyHere = !lists.server.some((l) => l.id === id);
      try {
        if (!onlyHere) await deleteSavedLook(id);
      } catch {
        return false;
      }
      changes.current += 1;
      setLists((current) => ({ server: removeSavedLook(current.server, id), pending: removeSavedLook(current.pending, id) }));
      if (stillSameAccount()) writeLookList(SAVED_LOOKS_CACHE_KEY, removeSavedLook(readLookList(SAVED_LOOKS_CACHE_KEY), id));
      writeLookList(pendingKey, removeSavedLook(readLookList(pendingKey), id));
      return true;
    },
    [lists.server, pendingKey, stillSameAccount]
  );

  /** Resolves false when the name was not taken; the look then keeps the one it has. */
  const rename = useCallback(
    async (look: SavedLook, name: string): Promise<boolean> => {
      let renamed: SavedLook = { ...look, name };
      if (lists.server.some((l) => l.id === look.id)) {
        try {
          renamed = await renameSavedLook(look.id, name);
        } catch {
          return false;
        }
      } else if (!writeLookList(pendingKey, replaceSavedLook(readLookList(pendingKey), renamed))) {
        // The copy on this device is the only one: a name that was not written is gone after a reload.
        return false;
      }
      changes.current += 1;
      setLists((current) => ({ server: replaceSavedLook(current.server, renamed), pending: replaceSavedLook(current.pending, renamed) }));
      if (stillSameAccount()) writeLookList(SAVED_LOOKS_CACHE_KEY, replaceSavedLook(readLookList(SAVED_LOOKS_CACHE_KEY), renamed));
      writeLookList(pendingKey, replaceSavedLook(readLookList(pendingKey), renamed));
      return true;
    },
    [lists.server, pendingKey, stillSameAccount]
  );

  const looks = useMemo(() => mergeSavedLooks(lists.server, lists.pending), [lists]);
  const ids = useMemo(() => new Set(looks.map((l) => l.id)), [looks]);
  /** Looks that are only on this device. */
  const pendingIds = useMemo(() => {
    const onServer = new Set(lists.server.map((l) => l.id));
    return new Set(lists.pending.filter((l) => !onServer.has(l.id)).map((l) => l.id));
  }, [lists]);
  const status: "loading" | "ready" | "error" = answer?.tick !== tick ? "loading" : answer.ok ? "ready" : "error";

  return { looks, ids, pendingIds, status, retry, save, rename, remove };
}
