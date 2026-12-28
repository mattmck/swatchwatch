/**
 * A Rapid Add API that lives in the browser (`page.route`), for the browser tests that need no
 * Functions host: the guided bottle sequence with a matched shade the user does not own.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

export const CAPTURE_ID = "11111111-1111-4111-8111-111111111111";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "*",
};
export const FRONT = { surface: "front", frameType: "label", prompt: "Show the front of the bottle", reason: "brand", optional: false };
export const BOTTOM = { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "need_name", optional: false };
export const MATCH = {
  entityType: "shade",
  entityId: "7",
  shadeId: "7",
  display: "E2E Smoke — Test Coral",
  confidence: 0.97,
  ownership: { relationship: "notOwned" },
  hex: "#FF7F6A",
};

export interface MockApiOptions {
  /** The first call of this name (`PUT 7` for one method only) is left open for good. */
  hangs?: string;
  /** Replaces the default answers, by call name (`GET 7` for one method only). */
  answers?: Record<string, unknown>;
  /** Calls the server refuses, by name. */
  refuses?: Record<string, { status: number; error: string }>;
}

/**
 * Answers every API call. A call's name is the last part of its path (`start`, `frame`, `check`,
 * `7` for `PUT /api/polishes/7`), and `create` for `POST /api/polishes`. Calls of a name put in
 * `offline` fail as they do with no connection, until it is taken out again. The signed-in request
 * for the user-facing features (#969) shares its path with `flags`; it is called `features`.
 */
export async function mockRapidAddApi(page: Page, options: MockApiOptions = {}) {
  const calls: string[] = [];
  const sent: { call: string; method: string; body: Record<string, unknown> | null }[] = [];
  const offline = new Set<string>();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const { pathname } = new URL(request.url());
    const last = pathname.split("/").pop() ?? "";
    const isFeatures = last === "flags" && request.headers().authorization !== undefined;
    const call = isFeatures ? "features" : last === "polishes" && request.method() === "POST" ? "create" : last;
    calls.push(call);
    const isJson = request.headers()["content-type"]?.includes("json") ?? false;
    const body = isJson ? request.postDataJSON() : null;
    sent.push({ call, method: request.method(), body });
    if (offline.has(call)) return route.abort("internetdisconnected");
    const isHanging = (c: (typeof sent)[number]) => options.hangs === c.call || options.hangs === `${c.method} ${c.call}`;
    if (isHanging(sent.at(-1)!) && sent.filter(isHanging).length === 1) return;
    const refused = options.refuses?.[call];
    if (refused) return route.fulfill({ status: refused.status, headers: CORS, json: { error: refused.error } });
    const bodies: Record<string, unknown> = {
      account: { userId: 1, email: null, displayName: "E2E" },
      features: { features: allUserFeatures(false) },
      flags: { flags: { bottleCapture: true, shareableWishlist: false, shareableLooks: false } },
      polishes: { polishes: [], total: 0, page: 1, pageSize: 250 },
      finishes: { finishes: [] },
      harmonies: { harmonies: [] },
      start: { captureId: CAPTURE_ID, status: "processing", uploadUrls: [], nextFrame: FRONT },
      frame: { received: true, captureId: CAPTURE_ID, frameId: "1", status: "processing", nextFrame: null },
      answer: { captureId: CAPTURE_ID, status: "processing", nextFrame: null },
      check: {
        captureId: CAPTURE_ID,
        status: "processing",
        outcome: "matched",
        confidence: 0.97,
        match: MATCH,
        candidates: [MATCH],
        nextFrame: null,
      },
      // Not the user's until it is saved.
      "GET 7": { id: "7", brand: "E2E Smoke", name: "Test Coral", status: null },
      // PUT /api/polishes/7
      "7": { id: "7", brand: "E2E Smoke", name: "Test Coral", status: body?.status ?? "owned", quantity: 1, inventoryItemId: "70" },
      dupes: { target: { shadeId: "7", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0, results: {} },
      ...options.answers,
    };
    return route.fulfill({ status: 200, headers: CORS, json: bodies[`${request.method()} ${call}`] ?? bodies[call] ?? {} });
  });
  return { count: (call: string) => calls.filter((c) => c === call).length, offline, sent };
}

/**
 * Polish 7 as the server keeps it, over the answers of `mockRapidAddApi`: a save with a name (`saveId`) counts
 * once, from what there is then, and a scan's undo takes one bottle back once. `lost`: the request that lands
 * with its answer lost, saves and undos counted together from 1. Returns the count after each request.
 */
export async function mockCountedPolish(
  page: Page,
  { status = "owned", quantity, lost }: { status?: string | null; quantity: number; lost?: number },
) {
  const counts: number[] = [];
  const saves = new Set<string>();
  const undone = new Set<string>();
  const row = { status, quantity };
  const polish = () => ({ id: "7", brand: "E2E Smoke", name: "Test Coral", ...row, inventoryItemId: "70" });
  await page.route(/\/api\/(polishes\/7|capture\/[^/]+\/undo)$/, async (route) => {
    const request = route.request();
    const isUndo = request.url().endsWith("/undo");
    if (request.method() === "OPTIONS") return route.fallback();
    if (request.method() === "GET") return route.fulfill({ headers: CORS, json: polish() });
    const body = request.postDataJSON();
    if (isUndo) {
      const scan = request.url().split("/").at(-2)!;
      if (!undone.has(scan)) row.quantity -= 1;
      undone.add(scan);
    } else if (!saves.has(body.saveId)) {
      saves.add(body.saveId);
      const held = row.status === "owned" ? row.quantity : 0;
      if (body.status === "owned") Object.assign(row, { status: "owned", quantity: body.addBottle ? held + 1 : Math.max(held, 1) });
      else if (row.status !== "owned") row.status = body.status;
    }
    counts.push(row.quantity);
    if (counts.length === lost) return route.abort("connectionreset");
    const undo = { captureId: CAPTURE_ID, shadeId: "7", restored: { ...row }, shadeDeleted: false };
    return route.fulfill({ headers: CORS, json: isUndo ? undo : polish() });
  });
  return counts;
}

/** Uploads the front-of-bottle drawing the way a user does. */
export async function uploadFrontPhoto(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload photo" }).click();
  await (await chooser).setFiles(path.join(__dirname, "fixtures", "bottle-front.jpg"));
}

/** The page's error messages (the empty route announcer is an alert too). */
export const alerts = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });
