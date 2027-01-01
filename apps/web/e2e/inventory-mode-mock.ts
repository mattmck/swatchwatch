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
import { BOTTOM, FRONT } from "./rapid-add-mock-api";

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
  | {
      shade: string;
      dupe?: boolean;
      /** The add lands, and its answer is lost this many times. */
      lostAnswers?: number;
      /** The add fails this many times before it reaches anything. */
      neverArrives?: number;
      /** Two: the server asks for the bottom after the front. */
      photos?: 1 | 2;
      conflict?: boolean;
    }
  /** A barcode product no shade belongs to. */
  | { sku: string; owned?: boolean; conflict?: boolean }
  | { pick: string[]; conflict?: boolean }
  | { create: { brand: string; name: string }; conflict?: boolean }
  | { unknown: true }
  /** The lookup fails until it is asked again after the run. */
  | { checkFails: string }
  /** On the list as `row` by the time the add arrives, although the check said it was not. */
  | { shade: string; appears: MockRow };

const SHADE_HEX = "#FF7F6A";
export const nameOf = (shade: string) => `Shade ${shade}`;

export async function mockInventoryApi(
  page: Page,
  options: {
    bottles: Bottle[];
    rows?: Record<string, MockRow>;
    feature?: boolean;
    /** Shades that are only similar to this many owned polishes. */
    similar?: Record<string, number>;
  },
) {
  const inventory = new Map(Object.entries(options.rows ?? {}));
  const scans: { id: string; bottle: Bottle; added?: { shade: string; rev: number }; undone?: boolean; failedOnce?: boolean; lost: number; frames: number; review?: { id: string; shade: string; rev: number; before?: MockRow }; refused?: string }[] = [];
  const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  /** Photos the server still takes this hour; the next one is refused with `retryAfterSeconds`. */
  const cap = { left: Infinity, retryAfterSeconds: 1200 };
  /** This many of the next `PUT /api/polishes/{id}` land with their answer lost. */
  const losing = { saves: 0 };

  /** Each write of a row gives it a new number, as `updated_at` does on the server. */
  const revs = new Map<string, number>();
  let rev = 0;
  const write = (id: string, row: MockRow | undefined) => {
    rev += 1;
    revs.set(id, rev);
    if (row) inventory.set(id, { ...row });
    else inventory.delete(id);
    return rev;
  };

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
    const conflict =
      "conflict" in bottle && bottle.conflict
        ? {
            brandConflict: {
              hinted: { brandId: "1", name: "Typed Brand", source: "hint" },
              read: { brandId: null, name: "Read Brand", source: "read" },
            },
          }
        : {};
    if ("sku" in bottle) {
      const match = {
        ...candidate("sku"),
        entityType: "sku",
        shadeId: null,
        display: bottle.sku,
        ownership: inventory.has("sku") ? { relationship: "owned", quantity: inventory.get("sku")!.quantity } : { relationship: "notOwned" },
      };
      return { ...base, ...conflict, outcome: "matched", match, candidates: [match] };
    }
    const matched = (id: string) => ({ ...base, outcome: "matched", match: candidate(id), candidates: [candidate(id)], ...conflict });
    if ("shade" in bottle) return matched(bottle.shade);
    if ("checkFails" in bottle) return scan.failedOnce ? matched(bottle.checkFails) : null;
    const suggestedShade = { brandId: null, brandName: "Tiny Brand", brandSource: "read", hex: null, finish: null, gtin: null };
    if ("pick" in bottle) {
      return {
        ...base,
        outcome: "needs_question",
        questionKey: "candidate_select",
        candidates: bottle.pick.map(candidate),
        ...conflict,
        suggestedShade: { ...suggestedShade, shadeName: "Read name" },
        readSoFar: read("E2E", "Read name"),
      };
    }
    if ("create" in bottle) {
      return {
        ...base,
        outcome: "unmatched",
        ...conflict,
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
      scans.push({ id, bottle: options.bottles[scans.length] ?? { unknown: true }, lost: 0, frames: 0 });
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
          scan.frames += 1;
          return ok({
            received: true,
            captureId: scan.id,
            frameId: String(scan.frames),
            status: "processing",
            nextFrame: "photos" in bottle && scan.frames < (bottle.photos ?? 1) ? BOTTOM : null,
          });
        case "check": {
          const json = check(scan);
          if (json) return ok(json);
          scan.failedOnce = true;
          return route.fulfill({ status: 500, headers: CORS, json: { error: "Failed to check capture" } });
        }
        case "auto-add": {
          if (method === "DELETE") {
            const { added } = scan;
            if (!added) return ok({ captureId: scan.id, result: "nothing" });
            const row = inventory.get(added.shade);
            if (scan.undone || !row) return ok({ captureId: scan.id, result: "removed" });
            if (revs.get(added.shade) === added.rev) {
              scan.undone = true;
              write(added.shade, undefined);
              return ok({ captureId: scan.id, result: "removed" });
            }
            if (row.quantity < 2) return ok({ captureId: scan.id, result: "kept", quantity: row.quantity });
            scan.undone = true;
            write(added.shade, { ...row, quantity: row.quantity - 1 });
            return ok({ captureId: scan.id, result: "one_less", quantity: row.quantity - 1 });
          }
          if ("neverArrives" in bottle && scan.lost < (bottle.neverArrives ?? 0)) {
            scan.lost += 1;
            return route.abort("connectionreset");
          }
          const shade = String(body?.shadeId);
          const match = (check(scan) as { match?: { shadeId: string } } | null)?.match;
          if (match?.shadeId !== shade) {
            return route.fulfill({ status: 409, headers: CORS, json: { error: "No", code: "no_confident_match" } });
          }
          if ("appears" in bottle) write(shade, bottle.appears);
          const row = inventory.get(shade);
          if (scan.undone) return ok({ captureId: scan.id, result: "undone" });
          if (!scan.added && row) return ok({ captureId: scan.id, result: "exists", ...row });
          scan.added ??= { shade, rev: write(shade, { status: "owned", quantity: 1 }) };
          if ("lostAnswers" in bottle && scan.lost < (bottle.lostAnswers ?? 0)) {
            scan.lost += 1;
            return route.abort("connectionreset");
          }
          return ok({ captureId: scan.id, result: "added", status: "owned", quantity: 1 });
        }
        case "take-back": {
          const { review } = scan;
          const saveId = String(body?.saveId);
          if (review?.id !== saveId) {
            scan.refused = saveId;
            return ok({ captureId: scan.id, result: "nothing" });
          }
          if (revs.get(review.shade) !== review.rev) return ok({ captureId: scan.id, result: "kept" });
          write(review.shade, review.before);
          scan.review = undefined;
          return ok({ captureId: scan.id, result: "restored" });
        }
        case "finalize":
          if ("sku" in bottle && !scan.added) {
            const quantity = (inventory.get("sku")?.quantity ?? 0) + 1;
            scan.added = { shade: "sku", rev: write("sku", { status: "owned", quantity }) };
          }
          return ok({ captureId: scan.id, status: "sku" in bottle ? "matched" : "unmatched" });
        case "status":
          return ok({ captureId: scan.id, status: scan.added ? "matched" : "processing" });
        default:
          return ok({ captureId: scan.id, outcome: "dismissed" });
      }
    }
    if (path === "/polishes/dupes" || /^\/polishes\/\d+\/dupes$/.test(path)) {
      const isClose = (id: string) => options.bottles.some((b) => "dupe" in b && b.dupe && b.shade === id);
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
      const answerFor = (id: string) => {
        const similar = options.similar?.[id] ?? 0;
        const best = isClose(id) ? dupe : similar ? { ...dupe, distance: 0.06, colorGrade: "medium", grade: "medium" } : null;
        return { best, dupeCount: similar + (isClose(id) ? 1 : 0), highCount: isClose(id) ? 1 : 0 };
      };
      if (path === "/polishes/dupes") {
        const ids = (body?.shadeIds ?? []) as string[];
        return ok({ results: Object.fromEntries(ids.map((id) => [id, { shadeId: id, ...answerFor(String(id)) }])), candidateCount: 1 });
      }
      const id = path.split("/")[2];
      const { best, dupeCount, highCount } = answerFor(id);
      return ok({ target: { shadeId: id, finishes: [] }, dupes: best ? [best] : [], dupeCount, highCount, candidateCount: 1 });
    }
    const one = /^\/polishes\/(\d+)$/.exec(path)?.[1];
    if (one) {
      if (method === "PUT") {
        const before = inventory.get(one);
        const scan = scans.find((s) => s.id === body?.captureId);
        const id = body?.saveId as string | undefined;
        // A save of the review is known by its name: a repeat writes nothing.
        if (!id || scan?.review?.id !== id) {
          const status = (body?.status as MockRow["status"]) ?? before?.status ?? "owned";
          const had = before?.quantity ?? 0;
          const count =
            id && body?.addBottle ? had + 1 : (body?.quantity ?? (status === "owned" ? Math.max(had, 1) : had));
          const next = write(one, { status, quantity: Number(count) });
          if (scan && id) scan.review = { id, shade: one, rev: next, before };
        }
        if (losing.saves > 0) {
          losing.saves -= 1;
          return route.abort("connectionreset");
        }
      }
      return ok(polish(one));
    }
    if (path === "/polishes" && method === "POST") {
      write("500", { status: body?.status as MockRow["status"], quantity: 1 });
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
    /** The user changes a polish somewhere else in the app. */
    write,
    losing,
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
    let nudgedAt = -Infinity;
    const draw = () => {
      context.fillStyle = "#d5d8dc";
      context.fillRect(0, 0, 1280, 720);
      if (bottle > 0) {
        // The last bottle is put down; a second later this one comes in from the side, and is held
        // still in the outline.
        const away = Math.max(0, 1 - (performance.now() - shownAt - 1000) / 500);
        // A hand that moves: out of the outline and back within a moment.
        const swing = Math.max(0, 1 - Math.abs((performance.now() - nudgedAt) / 300 - 1));
        const x = 640 + Math.min(1, away) * 900 + swing * 260;
        // Greens to blues: a reddish one is taken for a hand and never photographed.
        // From 100 on it is the bottom of a bottle: dark print on a light sticker, unlike any front.
        const bottom = bottle >= 100;
        context.fillStyle = bottom ? "#f4f6f8" : `hsl(${140 + ((bottle * 47) % 110)} 30% 25%)`;
        context.fillRect(x - 130, 100, 260, 520);
        context.fillStyle = bottom ? "#1b2a33" : "#ffffff";
        context.font = "bold 44px sans-serif";
        context.textAlign = "center";
        for (let line = 0; line < 9; line += 1) context.fillText(`E2E ${bottle}${line}${bottle * 7}`, x, 160 + line * 52);
      }
    };
    setInterval(draw, 40);
    draw();
    const camera = window as unknown as { showBottle: (n: number) => void; nudgeBottle: () => void };
    camera.nudgeBottle = () => {
      nudgedAt = performance.now();
    };
    camera.showBottle = (n) => {
      bottle = n;
      shownAt = performance.now();
    };
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(25);
    // The page asks before it starts a camera by itself.
    navigator.permissions.query = async () => ({ state: "granted", addEventListener() {}, removeEventListener() {} }) as never;
  });
}

/** Puts the last bottle down and holds bottle `n` up (`n` + 100: the bottom of it). The first one waits a moment for the empty view. */
export async function showBottle(page: Page, n: number) {
  await page.waitForTimeout(700);
  await page.evaluate((bottle) => (window as unknown as { showBottle: (n: number) => void }).showBottle(bottle), n);
}

/** The bottle in view moves in the hand and is held still again. */
export const nudgeBottle = (page: Page) =>
  page.evaluate(() => (window as unknown as { nudgeBottle: () => void }).nudgeBottle());
