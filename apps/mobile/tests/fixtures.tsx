/** What the screen tests share: the app around a screen, and rows as the API answers them. */
import { flags, type Api } from "./render";
import { createElement, type ComponentType } from "react";
import type { Manicure, Polish } from "swatchwatch-shared";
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

export const BASE: Api = { "GET /config/flags": flags() };
