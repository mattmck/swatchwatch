"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { failedRename, type SavedLookReplaceOption } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { deleteSavedLook, listSavedLooks, renameSavedLook, saveLookToServer } from "@/lib/api";
import { readDeviceAccount } from "@/lib/device-account";
import {
  SAVED_LOOKS_CACHE_KEY,
  addSavedLook,
  looksToShow,
  looksToUpload,
  mergeSavedLooks,
  namesToSend,
  pendingAfter,
  pendingLooksKey,
  readLookList,
  removeSavedLook,
  renamePending,
  replaceSavedLook,
  saveFailure,
  writeLookList,
  type PendingLook,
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

export type RenameResult =
  | { kind: "renamed" }
  /** The account was not reached: the new name is on this device and is sent again. */
  | { kind: "waiting" }
  /** The look keeps the name it has. `message` says why. */
  | { kind: "failed"; message: string };

const OTHER_ACCOUNT = "Another account is signed in now. Reload the page.";
const NOT_STORED = "This browser wouldn't store the new name.";
const NOT_REACHED = "Check your connection and try again.";

/** The API's own words for why it does not take a name. */
const refusalOf = (error: unknown): string => (error instanceof Error && error.message) || "Try another name.";

interface Lists {
  /** The account's looks as last heard from the server (or the copy on this device). */
  server: SavedLook[];
  /** Saves, and new names, the server has not taken. */
  pending: PendingLook[];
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
  // to the shared list, and nothing is sent, which would go to whoever is signed in now.
  const stillSameAccount = useCallback(() => readDeviceAccount(safeLocalStorage()) === deviceAccount, [deviceAccount]);
  const [lists, setLists] = useState<Lists>(() => ({
    server: readLookList(SAVED_LOOKS_CACHE_KEY),
    pending: readLookList(pendingKey),
  }));
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<{ tick: number; ok: boolean } | null>(null);
  // Changes made while the list is loading win over what it brings back.
  const changes = useRef(0);
  // One name at a time, so an older one never arrives after a newer one.
  const nameQueue = useRef<Promise<unknown>>(Promise.resolve());
  const queueName = useCallback(<T,>(send: () => Promise<T>): Promise<T> => {
    const sent = nameQueue.current.then(send);
    nameQueue.current = sent.catch(() => undefined);
    return sent;
  }, []);

  /**
   * Sends the names waiting here for looks the account holds, each as it is by the time it goes. One that
   * is not taken stays on this device, where the Saved tab says so, and goes again next time. One that the
   * account refuses would be refused each time: it is dropped, and said once.
   */
  const sendNames = useCallback(
    async (account: readonly SavedLook[]): Promise<SavedLook[]> => {
      const taken: SavedLook[] = [];
      for (const { id } of namesToSend(readLookList(pendingKey), account)) {
        await queueName(async () => {
          const latest = namesToSend(readLookList(pendingKey), account).find((l) => l.id === id);
          if (!latest || !stillSameAccount()) return;
          try {
            taken.push(await renameSavedLook(id, latest.name));
          } catch (error) {
            if (failedRename(error) === "waiting") return;
            // Not a newer one, typed while this one was on its way.
            writeLookList(pendingKey, readLookList(pendingKey).filter((l) => l.id !== id || l.name !== latest.name));
            if (!stillSameAccount()) return;
            const oldName = account.find((l) => l.id === id)!.name;
            toast.error(`Couldn't rename ${oldName} to ${latest.name}`, { description: refusalOf(error) });
          }
        });
      }
      return taken;
    },
    [pendingKey, queueName, stillSameAccount]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const startedAt = changes.current;
        const server = await listSavedLooks();
        const uploaded: SavedLook[] = [];
        for (const look of looksToUpload(readLookList(pendingKey), server)) {
          // Signed out or switched meanwhile: the rest must not go up as someone else.
          if (!stillSameAccount()) return;
          try {
            uploaded.push(await saveLookToServer(look));
          } catch (error) {
            // It stays on this device, where the Saved tab says so. A full account takes none of the rest either.
            if (saveFailure(error).kind === "full") break;
          }
        }
        if (!stillSameAccount()) return;
        const renamed = await sendNames([...server, ...uploaded]);
        if (!stillSameAccount()) return;
        // Something was saved, renamed or removed meanwhile: ask again rather than undo it on screen.
        let current = server;
        for (let seen = renamed.length > 0 ? -1 : startedAt; seen !== changes.current; ) {
          seen = changes.current;
          current = await listSavedLooks();
        }
        if (!stillSameAccount()) return;
        const merged = mergeSavedLooks(current, uploaded);
        const pending = pendingAfter(readLookList(pendingKey), merged);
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
  }, [pendingKey, sendNames, stillSameAccount, tick]);

  const save = useCallback(
    async (look: SavedLook, options?: SaveLookOptions): Promise<SaveResult> => {
      if (!stillSameAccount()) return { kind: "failed" };
      try {
        let stored = await saveLookToServer(look, options);
        // Renamed here while it went up.
        stored = (await sendNames([stored])).at(-1) ?? stored;
        const pending = pendingAfter(readLookList(pendingKey), [stored]).filter((l) => l.id === stored.id);
        const withoutSent = (list: readonly PendingLook[]) => [...pending, ...removeSavedLook(list, stored.id)];
        changes.current += 1;
        const removeReplaced = (list: readonly SavedLook[]) => (options?.replace ? removeSavedLook(list, options.replace) : list);
        setLists((current) => ({
          server: addSavedLook(removeReplaced(current.server), stored),
          pending: withoutSent(current.pending),
        }));
        if (stillSameAccount()) {
          writeLookList(SAVED_LOOKS_CACHE_KEY, addSavedLook(removeReplaced(readLookList(SAVED_LOOKS_CACHE_KEY)), stored));
        }
        writeLookList(pendingKey, withoutSent(readLookList(pendingKey)));
        // The API replaces only when it has to; its list says what it did.
        if (options?.replace) retry();
        return { kind: "saved", look: stored };
      } catch (error) {
        const failure = saveFailure(error);
        if (failure.kind === "full") return failure;
        // A look waiting on this device goes up without the choice of what to replace, which a full
        // account refuses every time: a replace works now or not at all.
        if (failure.kind === "rejected" || options?.replace) return { kind: "failed" };
        // One that waits here already stays as it is by now: it may have been renamed since `look` was sent.
        const keep = (list: readonly PendingLook[]) => (list.some((l) => l.id === look.id) ? [...list] : addSavedLook(list, look));
        if (!writeLookList(pendingKey, keep(readLookList(pendingKey)))) return { kind: "failed" };
        setLists((current) => ({ ...current, pending: keep(current.pending) }));
        return { kind: "device" };
      }
    },
    [pendingKey, retry, sendNames, stillSameAccount]
  );

  /** Resolves false when the server could not be reached; the look is then still saved. */
  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      if (!stillSameAccount()) return false;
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

  const rename = useCallback(
    async (look: SavedLook, name: string): Promise<RenameResult> => {
      if (!stillSameAccount()) return { kind: "failed", message: OTHER_ACCOUNT };
      if (!lists.server.some((l) => l.id === look.id)) {
        // The copy on this device is the only one: a name that was not written is gone after a reload.
        if (!writeLookList(pendingKey, renamePending(readLookList(pendingKey), look.id, name))) return { kind: "failed", message: NOT_STORED };
        changes.current += 1;
        setLists((current) => ({ ...current, pending: renamePending(current.pending, look.id, name) }));
        return { kind: "renamed" };
      }
      // The name waits here while it is sent, in place of an older one that would otherwise be sent after it.
      const waiting = readLookList(pendingKey).find((l) => l.id === look.id);
      const wait = (entry: PendingLook | undefined) =>
        writeLookList(pendingKey, [...(entry ? [entry] : []), ...removeSavedLook(readLookList(pendingKey), look.id)]);
      const entry: PendingLook = { ...look, name, renamed: true, nameOnly: true };
      const isKept = wait(entry);
      let renamed: SavedLook;
      try {
        renamed = await queueName(async () => {
          if (!stillSameAccount()) throw new Error("Another account is signed in");
          return renameSavedLook(look.id, name);
        });
      } catch (error) {
        // A name that this browser would not keep is gone after a reload, so it is not said to wait.
        if (!isKept || !stillSameAccount() || failedRename(error) === "refused") {
          wait(waiting);
          const message = !stillSameAccount() ? OTHER_ACCOUNT : failedRename(error) === "refused" ? refusalOf(error) : NOT_REACHED;
          return { kind: "failed", message };
        }
        changes.current += 1;
        setLists((current) => ({ ...current, pending: [entry, ...removeSavedLook(current.pending, look.id)] }));
        return { kind: "waiting" };
      }
      changes.current += 1;
      // An older name that was still waiting to be sent is over.
      setLists((current) => ({ server: replaceSavedLook(current.server, renamed), pending: removeSavedLook(current.pending, look.id) }));
      if (stillSameAccount()) writeLookList(SAVED_LOOKS_CACHE_KEY, replaceSavedLook(readLookList(SAVED_LOOKS_CACHE_KEY), renamed));
      writeLookList(pendingKey, removeSavedLook(readLookList(pendingKey), look.id));
      return { kind: "renamed" };
    },
    [lists.server, pendingKey, queueName, stillSameAccount]
  );

  const looks = useMemo(() => looksToShow(lists.server, lists.pending), [lists]);
  const ids = useMemo(() => new Set(looks.map((l) => l.id)), [looks]);
  /** Looks that are only on this device. */
  const pendingIds = useMemo(() => {
    const onServer = new Set(lists.server.map((l) => l.id));
    return new Set(lists.pending.filter((l) => !onServer.has(l.id)).map((l) => l.id));
  }, [lists]);
  /** Looks of the account whose new name is only on this device. */
  const unsentNameIds = useMemo(() => new Set(namesToSend(lists.pending, lists.server).map((l) => l.id)), [lists]);
  const status: "loading" | "ready" | "error" = answer?.tick !== tick ? "loading" : answer.ok ? "ready" : "error";

  return { looks, ids, pendingIds, unsentNameIds, status, retry, save, rename, remove };
}
