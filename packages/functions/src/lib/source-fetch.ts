/**
 * Bounded downloads of store-supplied URLs.
 *
 * - `fetchSourceUrl`: one GET of an image URL a store lists (lib/blob-storage, lib/detection-image).
 *   http(s) on the default port, public addresses only, a few redirects each checked the same way,
 *   and one deadline over the headers and the body.
 * - `fetchStoreFeed`: the feed and catalog requests of the connectors that do not follow redirects
 *   themselves (WooCommerce and the sitemap connector do); every redirect is checked the same way.
 * - `readResponseCapped` / `readTextCapped`: a response body, never buffering more than a cap (also
 *   every connector's feed, catalog and page downloads).
 *
 * The app's own Blob Storage calls (lib/storage-http, Azurite on 127.0.0.1 in local dev) do not go
 * through here. Requests use the `undici` package's own `fetch` with its own Agent, for the reason
 * given in lib/storage-http.
 */
import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

/** Largest feed, sitemap or catalog JSON body a connector reads. */
export const SOURCE_FEED_MAX_BYTES = 50 * 1024 * 1024;
/** Largest single page (product page, robots.txt, store settings) a connector reads. */
export const SOURCE_PAGE_MAX_BYTES = 10 * 1024 * 1024;
/** Redirect hops followed per download; one more fails it. */
export const SOURCE_FETCH_MAX_REDIRECTS = 3;

const CONNECT_TIMEOUT_MS = 10_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** A store URL we do not download; never retried. */
export class SourceUrlRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceUrlRefusedError";
  }
}

/** Address ranges that are not public internet hosts. IPv4 rules also match IPv4-mapped IPv6. */
const NON_PUBLIC_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["168.63.129.16", 32], // Azure platform address
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96], // unspecified, loopback, IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32], // Teredo
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

/** True for an IP address (v4, v6 or IPv4-mapped v6) of a public internet host. */
export function isPublicAddress(address: string): boolean {
  const ip = address.split("%")[0];
  const family = isIP(ip);
  return family !== 0 && !NON_PUBLIC_ADDRESSES.check(ip, family === 6 ? "ipv6" : "ipv4");
}

/** `value` as a URL we may download: http(s), no credentials, default port, not a non-public IP literal. */
export function assertSourceUrlAllowed(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SourceUrlRefusedError("Source URL is not valid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SourceUrlRefusedError(`Source URL must be http(s), not ${url.protocol}`);
  }
  if (url.username || url.password) throw new SourceUrlRefusedError("Source URL must not carry credentials");
  if (url.port) throw new SourceUrlRefusedError(`Source URL must use the default port, not ${url.port}`);
  // The connection's own lookup never runs for an IP literal, so those are checked here.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    throw new SourceUrlRefusedError(`Source host ${host} is not a public address`);
  }
  return url;
}

/** A socket `lookup` that fails when any address the host resolves to is not public. */
export function createPublicLookup(resolve: LookupFunction = dnsLookup as LookupFunction): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, options, (error, address, family) => {
      if (error) return callback(error, address, family);
      const resolved = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
      if (resolved.length === 0 || !resolved.every(isPublicAddress)) {
        return callback(
          new SourceUrlRefusedError(`Source host ${hostname} does not resolve to a public address`),
          address,
          family
        );
      }
      callback(null, address, family);
    });
  };
}

/** Agent whose connections only go to public addresses: the address checked is the one connected to. */
export function createSourceFetchDispatcher(resolve?: LookupFunction): Agent {
  return new Agent({ connect: { timeout: CONNECT_TIMEOUT_MS, lookup: createPublicLookup(resolve) } });
}

let dispatcher: Agent | null = null;

/** How store URLs are requested; unit tests point `fetch` at their `global.fetch` stub (no network). */
export const sourceFetchTransport: {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
} = {
  fetch: (url, init) => {
    dispatcher ??= createSourceFetchDispatcher();
    return undiciFetch(url, {
      ...(init as unknown as Parameters<typeof undiciFetch>[1]),
      dispatcher,
    }) as unknown as Promise<Response>;
  },
};

function refusalIn(error: unknown): SourceUrlRefusedError | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (current instanceof SourceUrlRefusedError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export interface FetchSourceUrlOptions {
  /** Deadline for the whole download: every hop, the headers and whatever `read` reads. */
  timeoutMs: number;
  /** Names the download in the timeout error. */
  label: string;
  headers?: Record<string, string>;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * GET a store-supplied URL and hand the final (non-redirect) response to `read`. The request is
 * aborted at `timeoutMs`, also while `read` is still reading the body, so `read` must consume or
 * cancel it.
 *
 * @throws SourceUrlRefusedError when the URL, a redirect target or a resolved address is not allowed.
 */
export async function fetchSourceUrl<T>(
  sourceUrl: string,
  options: FetchSourceUrlOptions,
  read: (response: Response) => Promise<T>
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? sourceFetchTransport.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    let url = assertSourceUrlAllowed(sourceUrl);
    for (let hops = 0; ; hops += 1) {
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: options.headers,
        signal: controller.signal,
        redirect: "manual",
      });
      const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get("location") : null;
      if (!location) return await read(response);
      await response.body?.cancel().catch(() => undefined);
      if (hops >= SOURCE_FETCH_MAX_REDIRECTS) {
        throw new SourceUrlRefusedError(`Source URL redirects more than ${SOURCE_FETCH_MAX_REDIRECTS} times`);
      }
      if (!URL.canParse(location, url)) throw new SourceUrlRefusedError("Source URL redirects to an invalid URL");
      url = assertSourceUrlAllowed(new URL(location, url));
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`${options.label} timed out`);
    // undici wraps a failed lookup in `TypeError: fetch failed`, which callers would retry.
    throw refusalIn(error) ?? error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A drop-in `fetch` for a store's feed, catalog or settings request. The URL itself is the one an
 * admin configured; a redirect is the store's to choose, so each one is followed by hand, at most
 * `SOURCE_FETCH_MAX_REDIRECTS` times, under the rules of `fetchSourceUrl` (public addresses only).
 * A redirect off https is refused, and credentials never follow one to another origin. The
 * response's `url` is the last one requested.
 *
 * @throws SourceUrlRefusedError for a redirect that is not allowed.
 */
export async function fetchStoreFeed(sourceUrl: string, init: RequestInit): Promise<Response> {
  let url = sourceUrl;
  let headers = init.headers;
  let response = await globalThis.fetch(url, { ...init, redirect: "manual" });
  for (let hops = 0; REDIRECT_STATUSES.has(response.status); hops += 1) {
    const location = response.headers?.get("location");
    if (!location) return response;
    await response.body?.cancel().catch(() => undefined);
    if (hops >= SOURCE_FETCH_MAX_REDIRECTS) {
      throw new SourceUrlRefusedError(`Source URL redirects more than ${SOURCE_FETCH_MAX_REDIRECTS} times`);
    }
    if (!URL.canParse(location, url)) throw new SourceUrlRefusedError("Source URL redirects to an invalid URL");
    const from = new URL(url);
    const next = assertSourceUrlAllowed(new URL(location, url));
    if (from.protocol === "https:" && next.protocol !== "https:") {
      throw new SourceUrlRefusedError("Source URL redirects from https to http");
    }
    if (next.origin !== from.origin) {
      const kept = new Headers(headers);
      kept.delete("authorization");
      kept.delete("cookie");
      headers = Object.fromEntries(kept.entries());
    }
    url = next.toString();
    try {
      response = await sourceFetchTransport.fetch(url, { ...init, headers, redirect: "manual" });
    } catch (error) {
      throw refusalIn(error) ?? error;
    }
  }
  return response;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function downloadTooLarge(sizeBytes: number | null, maxBytes: number): Error {
  const size = sizeBytes === null ? `more than ${formatMb(maxBytes)}MB` : `${formatMb(sizeBytes)}MB`;
  return new Error(`Response too large to download: ${size} exceeds ${formatMb(maxBytes)}MB download limit`);
}

/** The `Response` fields the capped readers use. */
interface CappedResponse {
  headers?: { get(name: string): string | null } | null;
  body?: ReadableStream<Uint8Array> | null;
}

/**
 * Read a fetch response body, never buffering more than `maxBytes`: a declared Content-Length
 * over the cap is refused without reading, and a streamed body is cancelled once it passes it.
 */
export async function readResponseCapped(
  response: CappedResponse & { arrayBuffer(): Promise<ArrayBuffer | Uint8Array> },
  maxBytes: number
): Promise<Buffer> {
  const declared = Number(response.headers?.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw downloadTooLarge(declared, maxBytes);
  }
  // No stream: an empty response, or a fetch stand-in without one.
  if (typeof response.body?.getReader !== "function") {
    const bytes = Buffer.from((await response.arrayBuffer()) as ArrayBuffer);
    if (bytes.length > maxBytes) throw downloadTooLarge(bytes.length, maxBytes);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw downloadTooLarge(null, maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

/** `response.text()` with the cap of `readResponseCapped`. */
export async function readTextCapped(
  response: CappedResponse & { text(): Promise<string> },
  maxBytes: number
): Promise<string> {
  const bytes = await readResponseCapped(
    {
      headers: response.headers,
      body: response.body,
      arrayBuffer: async () => Buffer.from(await response.text()),
    },
    maxBytes
  );
  return new TextDecoder().decode(bytes);
}
