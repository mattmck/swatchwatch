import { cacheWriter, currentSession, readCache } from "./api-cache";
import type { SavedLook } from "swatchwatch-shared";
import { LOOK_NAMES_CACHE_KEY, parseLookNames, type LookNames } from "./look-names";

/**
 * The look names waiting on this device, kept outside the screen: a rename can be answered after the
 * screen has gone. Everything here is one person's: after a sign-out nothing is read, written or sent.
 */
interface Kept {
  scope: string;
  sameSession: () => boolean;
  save: ReturnType<typeof cacheWriter>;
  names: LookNames;
}

const NONE: LookNames = {};
let kept: Kept | null = null;
const listeners = new Set<() => void>();
/** One name at a time, so an older one never arrives after a newer one. */
let queue: Promise<unknown> = Promise.resolve();

const tell = () => {
  for (const listener of [...listeners]) listener();
};

export const lookNameStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: (): LookNames => (kept?.sameSession() ? kept.names : NONE),
  /** Read what `scope` has waiting; at once when that is known already. */
  async open(scope: string): Promise<void> {
    if (kept?.scope === scope && kept.sameSession()) return;
    const next: Kept = { scope, sameSession: currentSession(), save: cacheWriter(), names: NONE };
    const names = parseLookNames((await readCache<unknown>(scope, LOOK_NAMES_CACHE_KEY, { keep: true }))?.data);
    if (!next.sameSession() || (kept?.scope === scope && kept.sameSession())) return;
    kept = { ...next, names };
    tell();
  },
  update(change: (names: LookNames) => LookNames): void {
    if (!kept?.sameSession()) return;
    kept = { ...kept, names: change(kept.names) };
    void kept.save(kept.scope, LOOK_NAMES_CACHE_KEY, kept.names);
    tell();
  },
};

const takenListeners = new Set<(look: SavedLook) => void>();
/** The account took a name: every screen with that look hears it, also one opened after the name was sent. */
export function onNameTaken(listener: (look: SavedLook) => void): () => void {
  takenListeners.add(listener);
  return () => void takenListeners.delete(listener);
}
export function nameTaken(look: SavedLook): void {
  for (const listener of [...takenListeners]) listener(look);
}

let onTheWay: ReadonlySet<string> = new Set();
/** Looks whose name is being sent. */
export const lookNamesOnTheWay = (): ReadonlySet<string> => onTheWay;

/** Runs `send`, for the look `id`, after the names sent before it, whether they were taken or not. */
export async function inNameOrder<T>(id: string, send: () => Promise<T>): Promise<T> {
  onTheWay = new Set(onTheWay).add(id);
  tell();
  const sent = queue.then(send, send);
  queue = sent.catch(() => undefined);
  try {
    return await sent;
  } finally {
    onTheWay = new Set([...onTheWay].filter((other) => other !== id));
    tell();
  }
}
