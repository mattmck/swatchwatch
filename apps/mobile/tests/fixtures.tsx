/** What the screen tests share: the app around a screen, and rows as the API answers them. */
import { flags, offline, refusal, type Api } from "./render";
import { createElement, type ComponentType } from "react";
import { POLISH_DETAIL_KINDS, type Manicure, type Polish, type PolishDeleteRequest, type PolishDetailKind, type PolishExpectation, type PolishUpdateRequest } from "swatchwatch-shared";
import { useUserFeaturesLifecycle } from "@/lib/use-user-features";

/** The screen inside what `(app)/_layout` does: nothing is drawn before the features are known. */
export function inApp(Screen: ComponentType) {
  return createElement(function App() {
    return useUserFeaturesLifecycle("1") ? createElement(Screen) : null;
  });
}

export const polish = (id: string, vendorHex: string, extra: Partial<Polish> = {}): Polish =>
  ({ id, shadeId: id, userId: "1", brand: "Brand", name: `Shade ${id}`, status: "owned", quantity: 1, vendorHex, finishes: ["creme"], createdAt: "2026-01-01", updatedAt: "", ...extra }) as Polish;
export const page = (polishes: Polish[]) => ({ polishes, total: polishes.length, page: 1, pageSize: 250 });
export const OWNED = ["#D8BFAA", "#A8846A", "#C0392B", "#1F3A93", "#F4C2C2", "#111111"].map((hex, i) => polish(String(i + 1), hex));
export const mani = (id: string, wornOn: string, name: string): Manicure =>
  ({ id, wornOn, notes: null, photoImageId: null, photoUrl: null, polishes: [{ ...polish("1", "#C0392B"), name, role: "color", position: 0, inventoryItemId: "1" }], createdAt: "", updatedAt: "" }) as unknown as Manicure;

export const BASE: Api = { "GET /config/flags": flags(), "GET /storage-places": { places: [], withoutPlace: 0 } };

const holdsBottles = (status: unknown) => status === "owned" || status === "destash";

/** What the API's rows hold of the user's own, in its order (`SELECT_ROW_CONTENTS_SQL`). */
function detailsOf(row: Polish, photo: boolean): PolishDetailKind[] {
  const has: Record<PolishDetailKind, unknown> = {
    rating: row.rating != null,
    notes: row.notes != null,
    tags: row.tags?.length,
    size: row.size != null,
    price: row.purchasePrice != null,
    dates: row.purchaseDate ?? row.expirationDate,
    tried: row.triedAt,
    photo,
    worn: row.wearCount,
  };
  return POLISH_DETAIL_KINDS.filter((kind) => has[kind]);
}

/**
 * One polish on a server with the API's rules for `PUT` and `DELETE /polishes/{id}` (#1039): the condition,
 * one bottle out of the wishlist or the archive, where the ♡ puts a polish back, and what it asks about first.
 * `from`: where it was before the wishlist, when that was so already at the start. A move out of the collection or
 * Destash hides the place, and the Undo of an archive or the ♡ off brings it back (#1133).
 */
type Was = Pick<Polish, "status" | "quantity" | "storagePlace">;
export function collectionOf(first: Partial<Polish>, options: { id?: string; from?: Was; photo?: boolean } = {}) {
  const { id = "1" } = options;
  let photo = options.photo ?? false;
  const path = `/polishes/${id}`;
  let version = 1;
  const stamp = () => `2026-01-01T00:00:00.${String(version).padStart(3, "0")}Z`;
  let row = { ...polish(id, "#C0392B", { inventoryItemId: "1", quantity: 2 }), ...first, updatedAt: stamp() } as Polish;
  let from: Was | null = options.from ?? null;
  let archivedFrom: Was | null = null;
  /** Runs once, right before the next write is looked at: another device was in between. */
  const between: (() => void)[] = [];
  const answers: ("lost" | "offline")[] = [];
  const change = (next: Partial<Polish>) => {
    version += 1;
    row = { ...row, ...next, updatedAt: stamp() } as Polish;
  };
  const changed = () => refusal(409, { error: "This polish was changed somewhere else, so nothing was changed.", code: "polish_changed", polish: row })();
  const asExpected = (expected?: PolishExpectation) =>
    !expected ||
    ((row.status ?? null) === expected.status &&
      (!row.status || ((expected.quantity ?? row.quantity) === row.quantity && (expected.updatedAt ?? row.updatedAt) === row.updatedAt)));
  const answer = (write: () => unknown) => {
    const how = answers.shift();
    if (how === "offline") offline();
    between.shift()?.();
    const body = write();
    if (how === "lost") offline();
    return body;
  };

  const api: Api = {
    ...BASE,
    [`GET ${path}`]: () => row,
    [`GET ${path}/dupes`]: { dupeCount: 0, highCount: 0, dupes: [] },
    [`PUT ${path}`]: (_url: URL, sent: unknown) =>
      answer(() => {
        const { expected, quantityTyped, captureId: _captureId, undoArchive, undoAdd, ...patch } = sent as PolishUpdateRequest & { captureId?: string };
        if (!asExpected(expected)) return changed();
        if (undoArchive) {
          if (row.status === "archived") change(archivedFrom ?? patch);
          archivedFrom = null;
          return row;
        }
        const was: Was = { status: row.status, quantity: row.quantity, storagePlace: row.storagePlace };
        const comesBack = holdsBottles(patch.status) && (row.status === "wishlist" || row.status === "archived");
        const quantity = undoAdd ? patch.quantity : comesBack && (patch.quantity === undefined || (patch.quantity === row.quantity && !quantityTyped)) ? 1 : (patch.quantity ?? row.quantity);
        if (patch.status === "wishlist" && row.status && row.status !== "wishlist" && !undoAdd) from = was;
        if (patch.status === "archived" && holdsBottles(row.status)) archivedFrom = was;
        const movesOut = patch.status !== undefined && !(holdsBottles(patch.status) && holdsBottles(row.status));
        change({ ...patch, quantity, ...(movesOut ? { storagePlace: null } : {}) } as Partial<Polish>);
        return row;
      }),
    [`DELETE ${path}`]: (_url: URL, sent: unknown) =>
      answer(() => {
        const { expected, offWishlist = false, confirmed = false } = (sent ?? {}) as PolishDeleteRequest;
        if (!asExpected(expected)) return changed();
        if (offWishlist && row.status !== "wishlist") return changed();
        if (offWishlist && from) {
          change(from);
          from = null;
          return { message: "", id: "1", polish: row };
        }
        // Wears stay whatever happens, so a plain delete does not ask about them (`planRemoval`).
        const details = detailsOf(row, photo).filter((kind) => offWishlist || kind !== "worn");
        if (details.length > 0 && !confirmed) return refusal(409, { error: "Not removed.", code: "polish_has_details", details })();
        row = polish(id, "#C0392B", { status: null, quantity: 0, updatedAt: "2026-01-01" });
        return { message: "", id: "1", ...(offWishlist ? { polish: row } : {}) };
      }),
    "GET /manicures": { manicures: [], total: 0 },
    "GET /inventory/": () => ({ photo: photo ? { imageId: "9", url: null } : null }),
    "GET /polishes?category=color": page([]),
  };
  return {
    api,
    now: () => row,
    /** Another device changes it. */
    become: change,
    /** Another device adds or replaces its nail photo: nothing of the row but its timestamp shows it (#1051). */
    savePhoto: () => {
      photo = true;
      change({});
    },
    /** Another device does that right before the app's next write is looked at. */
    savePhotoBetween: () =>
      void between.push(() => {
        photo = true;
        change({});
      }),
    /** Another device changes it between the app's read and its next write; more than one: the writes after it. */
    meanwhile: (...changes: Partial<Polish>[]) => void between.push(...changes.map((next) => () => change(next))),
    /** What happens to the next writes: "lost" is carried out and nobody hears of it. */
    fail: (...how: ("lost" | "offline")[]) => void answers.push(...how),
  };
}
