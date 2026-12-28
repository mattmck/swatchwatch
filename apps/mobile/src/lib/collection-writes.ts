/**
 * The one step after every inventory or mani-log write (#991): drop the saved copies that no longer
 * hold, then tell the mounted screens. When no answer came, the write may or may not have been carried
 * out: the screens ask again, but the saved copies stay, since offline they are all there is. The API client wraps each write in it, so a screen cannot
 * forget; a new write function there goes through `collectionWrite` too. A write that was refused because
 * the polish is not as the app read it changed nothing, but its answer holds the polish as it is (#1051):
 * the saved copies are old then, and every screen shows it as it is.
 */
import type { Polish, PolishChangedResponse } from "swatchwatch-shared";
import { currentSession, invalidateInventoryCaches } from "./api-cache";
import { notifyCollectionChanged, type CollectionChange } from "./collection-events";

export interface CollectionWriteOptions<T> {
  /** The write is to the mani log. */
  manis?: boolean;
  /** The polish the answer holds. */
  polish?: (result: T) => Polish | undefined;
  /** For a request that does not always write; default: a success did. */
  wrote?: (result: T) => boolean;
}

/** The request may have been carried out although no answer came: only a 4xx says that nothing was written. */
export function outcomeUnknown(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status !== "number" || status === 0 || status >= 500;
}

/** The body of a 409 with this `code`; null for any other failure. */
export function conflictBody<T extends { code: string }>(error: unknown, code: T["code"]): Partial<T> | null {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: Partial<T> | null };
  return status === 409 && body?.code === code ? body : null;
}

/** The polish as it is now, when the API refused a write because it is not as it was read. */
export const changedPolish = (error: unknown): Polish | null => conflictBody<PolishChangedResponse>(error, "polish_changed")?.polish ?? null;

export function createCollectionWrite(steps: {
  invalidate: (change: CollectionChange) => Promise<void>;
  notify: (change: CollectionChange) => void;
  /** Taken when the request is sent; false once someone else may be signed in. */
  session: () => () => boolean;
}) {
  return async function collectionWrite<T>(request: Promise<T>, options: CollectionWriteOptions<T> = {}): Promise<T> {
    const manis = options.manis ?? false;
    const sameSession = steps.session();
    const tell = async (change: CollectionChange) => {
      // An answer from before a sign-out is about somebody else's collection.
      if (!sameSession()) return;
      // In this order: a screen that refetches writes a fresh copy, which must not be dropped after.
      await steps.invalidate(change).catch(() => undefined);
      if (sameSession()) steps.notify(change);
    };
    let result: T;
    try {
      result = await request;
    } catch (error) {
      const polish = changedPolish(error);
      if (polish) await tell({ manis, polish });
      else if (outcomeUnknown(error)) steps.notify({ manis });
      throw error;
    }
    if (options.wrote?.(result) ?? true) await tell({ manis, polish: options.polish?.(result) });
    return result;
  };
}

/**
 * The log may not be as the screens show it although this app wrote nothing: a mani changed or deleted
 * elsewhere, or a save given up on after its answer was lost. Worth another look.
 */
export const lookAtManisAgain = (): void => notifyCollectionChanged({ manis: true });

export const collectionWrite = createCollectionWrite({ invalidate: invalidateInventoryCaches, notify: notifyCollectionChanged, session: currentSession });
