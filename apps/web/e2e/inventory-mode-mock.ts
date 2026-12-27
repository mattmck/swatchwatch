/**
 * For the inventory mode tests (#533): a camera the test can hold bottles up to, and an API in the
 * browser (`page.route`) that keeps a collection, so a bottle counted twice would show.
 *
 * The camera is a canvas in place of `getUserMedia`. `showBottle(n)` brings a drawing into the
 * outline and holds it still, which is what the auto-shutter waits for; nothing on the page is
 * tapped to take a photo. No real camera, photo or reader is involved: the API answers by the order
 * the bottles were scanned in.
 */
import { randomUUID } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";
import { FRONT } from "./rapid-add-mock-api";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "*",
};

export interface MockRow {
  status: "owned" | "wishlist" | "archived" | "destash";
  quantity: number;
}

/** What the check says about a bottle. A shade's ownership comes from the collection at that moment. */
export type Bottle =
  | { shade: string; dupe?: boolean; /** The save lands, and its answer is lost this many times. */ lostAnswers?: number }
  | { pick: string[] }
  | { create: { brand: string; name: string } }
  | { unknown: true }
  /** The lookup fails until it is asked again after the run. */
  | { checkFails: string }
  /** On the list as `row` by the time the add arrives, although the check said it was not. */
  | { shade: string; appears: MockRow };

const SHADE_HEX = "#FF7F6A";
export const nameOf = (shade: string) => `Shade ${shade}`;

export async function mockInventoryApi(
  page: Page,
  options: { bottles: Bottle[]; rows?: Record<string, MockRow>; feature?: boolean },
) {
  const inventory = new Map(Object.entries(options.rows ?? {}));
  const scans: { id: string; bottle: Bottle; added?: string; undone?: boolean; failedOnce?: boolean; lost: number }[] = [];
  const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  /** Photos the server still takes this hour; the next one is refused with `retryAfterSeconds`. */
  const cap = { left: Infinity, retryAfterSeconds: 1200 };

  const polish = (id: string) => ({
    id,
    brand: "E2E",
    name: nameOf(id),
    ...(inventory.has(id) ? { ...inventory.get(id), inventoryItemId: `i${id}` } : {}),
  });
  const candidate = (id: string) => {
    const row = inventory.get(id);
    const relationship = row?.status === "owned" ? "owned" : row?.status === "wishlist" ? "wishlisted" : "notOwned";
    return {
      entityType: "shade",
      entityId: id,
      shadeId: id,
      display: `E2E — ${nameOf(id)}`,
      confidence: 0.97,
      ownership: { relationship, ...(relationship === "owned" ? { quantity: row?.quantity } : {}) },
      hex: SHADE_HEX,
    };
  };
  const read = (brand: string | null, shadeName: string | null) => ({
    gtin: null,
    brand: brand ? { name: brand, source: "read", catalogMatch: false } : null,
    shadeName,
    shadeNameListed: null,
    hex: "#336699",
    finish: null,
    newFields: [],
  });

  function check(scan: (typeof scans)[number]) {
    const base = { captureId: scan.id, status: "processing", confidence: 0.9, candidates: [] as unknown[], nextFrame: null };
    const { bottle } = scan;
    const matched = (id: string) => ({ ...base, outcome: "matched", match: candidate(id), candidates: [candidate(id)] });
    if ("shade" in bottle) return matched(bottle.shade);
    if ("checkFails" in bottle) return scan.failedOnce ? matched(bottle.checkFails) : null;
    const suggestedShade = { brandId: null, brandName: "Tiny Brand", brandSource: "read", hex: null, finish: null, gtin: null };
    if ("pick" in bottle) {
      return {
        ...base,
        outcome: "needs_question",
        questionKey: "candidate_select",
        candidates: bottle.pick.map(candidate),
        suggestedShade: { ...suggestedShade, shadeName: "Read name" },
        readSoFar: read("E2E", "Read name"),
      };
    }
    if ("create" in bottle) {
      return {
        ...base,
        outcome: "unmatched",
        suggestedShade: { ...suggestedShade, brandName: bottle.create.brand, shadeName: bottle.create.name },
        readSoFar: read(bottle.create.brand, bottle.create.name),
      };
    }
    return { ...base, outcome: "unmatched", readSoFar: read("Smudged", null) };
  }

  async function answer(route: Route, path: string, method: string, body: Record<string, unknown> | null, signedIn: boolean) {
    const ok = (json: unknown) => route.fulfill({ status: 200, headers: CORS, json });
    const capture = /^\/capture\/([^/]+)\/(\w[\w-]*)$/.exec(path);
    if (path === "/capture/start") {
      const id = randomUUID();
      scans.push({ id, bottle: options.bottles[scans.length] ?? { unknown: true }, lost: 0 });
      return ok({ captureId: id, status: "processing", uploadUrls: [], nextFrame: FRONT });
    }
    if (capture) {
      const scan = scans.find((s) => s.id === capture[1]);
      if (!scan) return route.fulfill({ status: 404, headers: CORS, json: { error: "Capture session not found" } });
      const { bottle } = scan;
      switch (capture[2]) {
        case "frame":
          if (cap.left <= 0) {
            const json = {
              error: "That's a lot of photos in one hour. Try again in about 20 minutes.",
              code: "capture_rate_limited",
              limit: 300,
              retryAfterSeconds: cap.retryAfterSeconds,
            };
            return route.fulfill({ status: 429, headers: CORS, json });
          }
          cap.left -= 1;
          return ok({ received: true, captureId: scan.id, frameId: "1", status: "processing", nextFrame: null });
        case "check": {
          const json = check(scan);
          if (json) return ok(json);
          scan.failedOnce = true;
          return route.fulfill({ status: 500, headers: CORS, json: { error: "Failed to check capture" } });
        }
        case "auto-add": {
          if (method === "DELETE") {
            const { added } = scan;
            const row = added ? inventory.get(added) : undefined;
            if (added && !scan.undone && row) {
              if (row.quantity > 1) row.quantity -= 1;
              else inventory.delete(added);
            }
            scan.undone = true;
            return ok({ captureId: scan.id, result: added ? "removed" : "nothing" });
          }
          const shade = String(body?.shadeId);
          if ("appears" in bottle) inventory.set(shade, { ...bottle.appears });
          const row = inventory.get(shade);
          if (scan.undone) return ok({ captureId: scan.id, result: "undone" });
          if (!scan.added && row) return ok({ captureId: scan.id, result: "exists", ...row });
          if (!scan.added) inventory.set(shade, { status: "owned", quantity: 1 });
          scan.added = shade;
          if ("lostAnswers" in bottle && scan.lost < (bottle.lostAnswers ?? 0)) {
            scan.lost += 1;
            return route.abort("connectionreset");
          }
          return ok({ captureId: scan.id, result: "added", status: "owned", quantity: 1 });
        }
        default:
          return ok({ captureId: scan.id, outcome: "dismissed" });
      }
    }
    if (path === "/polishes/dupes" || /^\/polishes\/\d+\/dupes$/.test(path)) {
      const id = path.split("/")[2];
      const close = options.bottles.some((b) => "dupe" in b && b.dupe && b.shade === id);
      const dupe = {
        shadeId: "900",
        brand: "OPI",
        name: "Cajun Shrimp",
        finishes: [],
        displayHex: SHADE_HEX,
        displayHexSource: "vendor",
        distance: 0.01,
        colorGrade: "high",
        grade: "high",
        finishCompatibility: "same",
      };
      const dupes = close ? [dupe] : [];
      return ok({ target: { shadeId: id, finishes: [] }, dupes, dupeCount: dupes.length, highCount: dupes.length, candidateCount: 1, results: {} });
    }
    const one = /^\/polishes\/(\d+)$/.exec(path)?.[1];
    if (one) {
      if (method === "DELETE") inventory.delete(one);
      if (method === "PUT") {
        const status = (body?.status as MockRow["status"]) ?? inventory.get(one)?.status ?? "owned";
        inventory.set(one, { status, quantity: Number(body?.quantity ?? inventory.get(one)?.quantity ?? 0) });
      }
      return ok(polish(one));
    }
    if (path === "/polishes" && method === "POST") {
      inventory.set("500", { status: body?.status as MockRow["status"], quantity: 1 });
      return ok({ ...polish("500"), brand: body?.brand, name: body?.name });
    }
    const last = path.split("/").pop() ?? "";
    const rest: Record<string, unknown> = {
      account: { userId: 1, email: null, displayName: "E2E" },
      flags: signedIn
        ? { features: { ...allUserFeatures(false), inventoryMode: options.feature ?? true } }
        : { flags: { bottleCapture: true, shareableWishlist: false, shareableLooks: false } },
      polishes: { polishes: [], total: 0, page: 1, pageSize: 250 },
      finishes: { finishes: [] },
      harmonies: { harmonies: [] },
    };
    return ok(rest[last] ?? {});
  }

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(request.url()).pathname.replace(/^.*\/api/, "").replace(/\/$/, "");
    const body = request.headers()["content-type"]?.includes("json") ? request.postDataJSON() : null;
    sent.push({ method: request.method(), path, body });
    return answer(route, path, request.method(), body, request.headers().authorization !== undefined);
  });

  return {
    inventory,
    scans,
    sent,
    cap,
    count: (method: string, path: RegExp) => sent.filter((call) => call.method === method && path.test(call.path)).length,
  };
}

/** Puts a canvas in place of the camera. Call before `page.goto`. */
export async function installFakeCamera(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext("2d")!;
    let bottle = 0;
    let shownAt = 0;
    const draw = () => {
      context.fillStyle = "#d5d8dc";
      context.fillRect(0, 0, 1280, 720);
      if (bottle > 0) {
        // It comes in from the side for half a second, then is held still in the outline.
        const away = Math.max(0, 1 - (performance.now() - shownAt) / 500);
        const x = 640 + away * 700;
        // Greens to blues: a reddish one is taken for a hand and never photographed.
        context.fillStyle = `hsl(${140 + ((bottle * 47) % 110)} 30% 25%)`;
        context.fillRect(x - 130, 100, 260, 520);
        context.fillStyle = "#ffffff";
        context.font = "bold 44px sans-serif";
        context.textAlign = "center";
        for (let line = 0; line < 9; line += 1) context.fillText(`E2E ${bottle}${line}${bottle * 7}`, x, 160 + line * 52);
      }
    };
    setInterval(draw, 40);
    draw();
    const camera = window as unknown as { showBottle: (n: number) => void };
    camera.showBottle = (n) => {
      bottle = n;
      shownAt = performance.now();
    };
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(25);
    // The page asks before it starts a camera by itself.
    navigator.permissions.query = async () => ({ state: "granted", addEventListener() {}, removeEventListener() {} }) as never;
  });
}

/** Holds bottle `n` up. The shutter wants to see it arrive, so it waits a moment for the empty view (or the last bottle) first. */
export async function showBottle(page: Page, n: number) {
  await page.waitForTimeout(700);
  await page.evaluate((bottle) => (window as unknown as { showBottle: (n: number) => void }).showBottle(bottle), n);
}
