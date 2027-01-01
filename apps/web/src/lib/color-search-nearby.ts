/**
 * What `/polishes/search` asks the API about colors, and a loader that keeps the answers current while
 * the color moves (wheel hover, lightness slider, swatch hover) without a request per mouse move.
 *
 * Two questions, because one page of rows cannot answer both (#1040):
 * - the list: `GET /api/polishes?nearHex=` with exactly the colors the list is ranked by
 *   (`rankedColors`). Its rows are shown in the order they come; the page never sorts them again.
 * - each palette color on its own: `GET /api/catalog/nearest-colors` (`colorsToCheck` in
 *   `color-search-match.ts`).
 */

import type { NearestColorMatch, Undertone } from "swatchwatch-shared";

export function uniqueHexes(hexes: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const hex of hexes) {
    if (!hex) continue;
    const canonical = hex.toUpperCase();
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(canonical);
  }
  return result;
}

export interface RankedColorsInput {
  /** Color under the wheel cursor (only the Similar list follows it). */
  hoverHex: string | null;
  selectedHex: string | null;
  /** Hovered or locked harmony swatch: the list is then ranked by it alone. */
  focusedTargetHex: string | null;
  similarMode: boolean;
  /** The colors of the chosen recommended palette or harmony; `null` while they are not known yet. */
  paletteHexes: readonly string[] | null;
}

/**
 * The colors the list is ranked by, which are the colors the API is asked for. `null` while they are
 * not known yet (a harmony moved to polishes that are still loading): then nothing may be ranked.
 */
export function rankedColors(input: RankedColorsInput): string[] | null {
  if (input.focusedTargetHex) return uniqueHexes([input.focusedTargetHex]);
  if (input.similarMode) return uniqueHexes([input.hoverHex ?? input.selectedHex]);
  return input.paletteHexes && uniqueHexes(input.paletteHexes);
}

/** What the API said about colors, one by one, under one brand and finish filter. */
export interface NearestAnswers {
  filter: string;
  byHex: ReadonlyMap<string, NearestColorMatch | null>;
}

export interface NearestColorsQuery {
  hexes: string[];
  brand?: string;
  finish?: string;
}

/** Answers hold for a brand and finish filter only. */
export function nearestFilterKey(query: Pick<NearestColorsQuery, "brand" | "finish">): string {
  return JSON.stringify([query.brand ?? null, query.finish ?? null]);
}

/** One key per distinct question; `null` when every color is answered already. */
export function nearestColorsKey(query: NearestColorsQuery, answers: NearestAnswers): string | null {
  const filter = nearestFilterKey(query);
  if (query.hexes.every((hex) => answers.filter === filter && answers.byHex.has(hex))) return null;
  return `${filter} ${[...query.hexes].sort().join(",")}`;
}

export interface NearbyQuery {
  nearHex: string[];
  brand?: string;
  finish?: string;
  /** Undertone filter, so a tone is ranked over the whole catalog and not over the rows of another. */
  tone?: Undertone;
  /** The Wishlist filter: ranks the user's wishlist instead of the whole catalog. */
  wishlist?: boolean;
}

/** One key per distinct query; `null` when there is nothing to ask for. */
export function nearbyQueryKey(query: NearbyQuery): string | null {
  if (query.nearHex.length === 0) return null;
  return JSON.stringify([query.nearHex, query.brand ?? null, query.finish ?? null, query.tone ?? null, query.wishlist ?? false]);
}

export interface LatestLoaderOptions<P, T> {
  load: (params: P, signal: AbortSignal) => Promise<T>;
  /** A request starts, a retry included. */
  onStarted?: (key: string) => void;
  /** An answer newer than every one before it, and than the newest failure. */
  onLoaded: (key: string, value: T) => void;
  /** The newest request failed. */
  onFailed?: (key: string, error: unknown) => void;
  /** At most one request starts per interval; the latest key is always fetched in the end. */
  minIntervalMs: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Throttled "latest wins" loader. While the key keeps changing it starts a request at most
 * every `minIntervalMs` (leading and trailing), so the rows follow a moving color instead of
 * waiting for it to stop, also when an answer takes longer than the interval: earlier requests run
 * on, and each answer is applied until a newer request has settled. Settling, by an answer or a
 * failure, aborts the earlier ones, whose late answers then change nothing. So a slow older answer
 * never replaces a newer one, nor a newer failure and its Try again (#1040).
 * At most one result is ever held by the caller, so nothing grows with the number of colors.
 */
export class LatestLoader<P, T> {
  private readonly options: LatestLoaderOptions<P, T>;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private wantedKey: string | null = null;
  private wantedParams: P | null = null;
  private lastStartedKey: string | null = null;
  private lastStartAt = Number.NEGATIVE_INFINITY;
  private timer: unknown = null;
  private seq = 0;
  /** The newest request that answered or failed: nothing older is applied. */
  private settledSeq = 0;
  private readonly inFlight = new Map<number, AbortController>();
  private disposed = false;

  constructor(options: LatestLoaderOptions<P, T>) {
    this.options = options;
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /** Ask for `key`; `null` cancels everything pending. */
  request(key: string | null, params: P): void {
    if (this.disposed || key === this.wantedKey) return;
    this.wantedKey = key;
    this.wantedParams = params;
    if (key === null) {
      this.cancelTimer();
      this.abortBefore(Infinity);
      this.lastStartedKey = null;
      return;
    }
    if (key === this.lastStartedKey) {
      // Back to the request already running (or applied): nothing new to start.
      this.cancelTimer();
      return;
    }
    if (this.timer !== null) return; // the scheduled start picks up the latest key
    const delay = this.lastStartAt + this.options.minIntervalMs - this.now();
    if (delay <= 0) {
      this.start();
      return;
    }
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.start();
    }, delay);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
    this.abortBefore(Infinity);
  }

  /** Requests started and not yet settled (for tests). */
  get pendingCount(): number {
    return this.inFlight.size;
  }

  private start(): void {
    const key = this.wantedKey;
    const params = this.wantedParams;
    if (this.disposed || key === null || params === null || key === this.lastStartedKey) return;
    const seq = ++this.seq;
    const controller = new AbortController();
    this.inFlight.set(seq, controller);
    this.lastStartedKey = key;
    this.lastStartAt = this.now();
    this.options.onStarted?.(key);
    this.options.load(params, controller.signal).then(
      (value) => {
        if (controller.signal.aborted || seq < this.settledSeq) return;
        this.settle(seq);
        this.options.onLoaded(key, value);
      },
      (error: unknown) => {
        if (controller.signal.aborted || seq < this.settledSeq) return;
        // A newer request is on its way: its answer decides.
        if (seq !== this.seq) {
          this.inFlight.delete(seq);
          return;
        }
        this.settle(seq);
        // A failed request can be retried by asking for the same key again.
        this.lastStartedKey = null;
        if (this.wantedKey === key) this.wantedKey = null;
        this.options.onFailed?.(key, error);
      },
    );
  }

  private settle(seq: number): void {
    this.inFlight.delete(seq);
    this.settledSeq = seq;
    this.abortBefore(seq);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    this.clearTimer(this.timer);
    this.timer = null;
  }

  private abortBefore(seq: number): void {
    for (const [other, controller] of this.inFlight) {
      if (other >= seq) continue;
      controller.abort();
      this.inFlight.delete(other);
    }
  }
}
