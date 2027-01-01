import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { addSavedLook, failedRename, type SavedLook, type SavedLookInput } from "swatchwatch-shared";
import { deleteSavedLook, errorMessage, listSavedLooks, renameSavedLook, saveLook } from "@/api/client";
import { currentSession } from "./api-cache";
import { inNameOrder, lookNamesOnTheWay, lookNameStore, nameTaken, onNameTaken } from "./look-name-store";
import { namesToSend, withName, withNames, withoutName } from "./look-names";
import { SIGNED_OUT } from "./polish-write";
import { useIsMounted } from "./use-is-mounted";

export type RenameOutcome =
  | { kind: "renamed" }
  /** The account could not be reached: the name waits on this device and is sent again. */
  | { kind: "waiting" }
  /** The account said no; the look keeps the name it has. */
  | { kind: "refused"; message: string };

/**
 * The account's saved looks (`/api/looks`) under their latest names, one that the account has not taken
 * yet included (`look-names.ts`). `looks` is null until the account has answered: a failed request is
 * never an empty list.
 */
export function useSavedLooks(scope: string | null) {
  const [account, setAccount] = useState<SavedLook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useSyncExternalStore(lookNameStore.subscribe, lookNameStore.get, lookNameStore.get);
  const sending = useSyncExternalStore(lookNameStore.subscribe, lookNamesOnTheWay, lookNamesOnTheWay);
  const [sameSession] = useState(() => currentSession());
  const isMounted = useIsMounted();
  /** A waiting name the account refused, by look: nobody was there to hear it, so its card says so (#1127). */
  const [refusedNames, setRefusedNames] = useState<Readonly<Record<string, string>>>({});
  /** Only the latest load may show its answer, and only when nothing was changed here since it was sent. */
  const loads = useRef(0);
  const changes = useRef(0);

  const changed = useCallback(
    (change: (looks: SavedLook[]) => SavedLook[]) => {
      changes.current += 1;
      if (isMounted()) setAccount((looks) => looks && change(looks));
    },
    [isMounted],
  );

  /** Send the name that waits for `id`, as it is by the time it goes. */
  const sendName = useCallback(
    (id: string): Promise<RenameOutcome> =>
      inNameOrder(id, async () => {
        if (!sameSession()) return { kind: "refused", message: SIGNED_OUT };
        const name = lookNameStore.get()[id];
        // Sent already, together with an earlier one.
        if (name === undefined) return { kind: "renamed" };
        const over = () => lookNameStore.update((waiting) => (waiting[id] === name ? withoutName(waiting, id) : waiting));
        try {
          const renamed = await renameSavedLook(id, name);
          // Before the waiting name goes, so that no screen shows the old one in between.
          nameTaken(renamed);
          over();
          return { kind: "renamed" };
        } catch (err) {
          if (failedRename(err) === "waiting") return { kind: "waiting" };
          over();
          return { kind: "refused", message: errorMessage(err, "Try again.") };
        }
      }),
    [sameSession],
  );
  const forgetRefusal = useCallback(
    (id: string) => setRefusedNames((refused) => Object.fromEntries(Object.entries(refused).filter(([other]) => other !== id))),
    [],
  );
  /** Send a name that waited, and remember a refusal: no rename is waiting for the answer. */
  const sendWaiting = useCallback(
    async (id: string): Promise<void> => {
      const name = lookNameStore.get()[id];
      const outcome = await sendName(id);
      if (outcome.kind !== "refused" || !sameSession() || !isMounted()) return;
      setRefusedNames((refused) => ({ ...refused, [id]: `The new name “${name}” wasn't saved. ${outcome.message}` }));
    },
    [sendName, sameSession, isMounted],
  );
  // Not only for a name sent from this screen: one sent before it was opened can be answered now.
  useEffect(() => onNameTaken((renamed) => changed((looks) => looks.map((look) => (look.id === renamed.id ? renamed : look)))), [changed]);

  /** The list as it is once nothing was changed here while it was on its way; null when it is not wanted any more. */
  const ask = useCallback(async (): Promise<{ looks: SavedLook[] } | { error: string } | null> => {
    const version = ++loads.current;
    const isCurrent = () => version === loads.current && isMounted() && sameSession();
    try {
      if (scope) await lookNameStore.open(scope);
      for (;;) {
        const before = changes.current;
        const looks = await listSavedLooks();
        if (!isCurrent()) return null;
        if (before === changes.current) return { looks };
      }
    } catch (err) {
      return isCurrent() ? { error: errorMessage(err, "Couldn't load your saved looks.") } : null;
    }
  }, [scope, isMounted, sameSession]);

  const load = useCallback(
    () =>
      ask().then((answer) => {
        if (!answer) return;
        if ("error" in answer) return setError(answer.error);
        lookNameStore.update((waiting) => namesToSend(waiting, answer.looks));
        setAccount(answer.looks);
        setError(null);
        for (const id of Object.keys(lookNameStore.get())) void sendWaiting(id);
      }),
    [ask, sendWaiting],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** Rejects when the account did not take the look. */
  const save = useCallback(
    async (look: SavedLookInput): Promise<void> => {
      const stored = await saveLook(look);
      changed((looks) => addSavedLook(looks, stored));
      // While the list is not known, the look is not put in one that would seem complete.
      if (!account) void load();
    },
    [account, changed, load],
  );

  /** Rejects when the account still has the look. */
  const remove = useCallback(
    async (id: string): Promise<void> => {
      await deleteSavedLook(id);
      changed((looks) => looks.filter((look) => look.id !== id));
      lookNameStore.update((waiting) => withoutName(waiting, id));
    },
    [changed],
  );

  const rename = useCallback(
    (id: string, name: string): Promise<RenameOutcome> => {
      // It waits here while it is sent, in place of an older one that would otherwise go after it.
      lookNameStore.update((waiting) => withName(waiting, id, name));
      forgetRefusal(id);
      return sendName(id);
    },
    [sendName, forgetRefusal],
  );

  return { looks: account && withNames(account, names), waitingNames: names, sending, error, load, save, remove, rename, refusedNames, forgetRefusal, sendWaiting };
}
