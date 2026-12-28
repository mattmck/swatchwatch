import { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { internalServerError } from "./errors";
import { refreshRuntimeSettings } from "./runtime-settings";

type HttpHandler = (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit>;

const DEFAULT_ALLOWED_ORIGINS = ["http://localhost:3000", "https://*.azurestaticapps.net"];
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? DEFAULT_ALLOWED_ORIGINS.join(","))
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// traceparent/tracestate (W3C) and Request-Id/Request-Context (Application Insights)
// let the browser SDK correlate fetch calls with the Functions request telemetry.
const ALLOW_HEADERS =
  process.env.CORS_ALLOWED_HEADERS ??
  "Content-Type, Authorization, traceparent, tracestate, Request-Id, Request-Context";
const EXPOSE_HEADERS = "Request-Context";
const ALLOW_METHODS = process.env.CORS_ALLOWED_METHODS ?? "GET,POST,PUT,PATCH,DELETE,OPTIONS";
const SUPPORT_CREDENTIALS = process.env.CORS_SUPPORT_CREDENTIALS === "true";

// Matches `*` wildcards without building a RegExp from configured origins.
function originMatches(origin: string, pattern: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.includes("*")) return origin === pattern;
  const value = origin.toLowerCase();
  const parts = pattern.toLowerCase().split("*");
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!value.startsWith(first) || value.length < first.length + last.length) return false;
  if (!value.endsWith(last)) return false;
  let pos = first.length;
  const end = value.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const idx = value.indexOf(part, pos);
    if (idx === -1 || idx + part.length > end) return false;
    pos = idx + part.length;
  }
  return true;
}

function resolveAllowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  for (const pattern of allowedOrigins) {
    if (originMatches(origin, pattern)) {
      return pattern === "*" ? "*" : origin;
    }
  }
  return allowedOrigins.includes("*") ? "*" : null;
}

/** Adds EXPOSE_HEADERS to any list the handler already set, without duplicates. */
function mergeExposeHeaders(existing: string | null): string {
  if (!existing?.trim()) return EXPOSE_HEADERS;
  const present = new Set(existing.split(",").map((h) => h.trim().toLowerCase()));
  return present.has(EXPOSE_HEADERS.toLowerCase()) ? existing : `${existing}, ${EXPOSE_HEADERS}`;
}

/** Add `value` to the Vary header, keeping whatever the handler already set (e.g. Authorization). */
export function appendVary(headers: Headers, value: string) {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", value);
    return;
  }
  const tokens = existing.split(",").map((token) => token.trim().toLowerCase());
  if (tokens.includes("*") || tokens.includes(value.toLowerCase())) return;
  headers.set("Vary", `${existing}, ${value}`);
}

function applyCorsHeaders(headers: Headers, allowedOrigin: string) {
  headers.set("Access-Control-Allow-Origin", allowedOrigin);
  headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  headers.set("Access-Control-Expose-Headers", mergeExposeHeaders(headers.get("Access-Control-Expose-Headers")));
  appendVary(headers, "Origin");
  if (SUPPORT_CREDENTIALS && allowedOrigin !== "*") {
    headers.set("Access-Control-Allow-Credentials", "true");
  }
}

/**
 * The API's only CORS layer: the Function App has no App Service platform CORS (it would answer
 * preflights itself and drop these headers), so every browser-called route must list "OPTIONS"
 * in `methods` and wrap its handler here (tests/http-routes.unit.test.cjs checks both). Because
 * every route passes through it, it is also where a request picks up the runtime setting overrides.
 */
export function withCors(handler: HttpHandler): HttpHandler {
  return async (request, context) => {
    const origin = request.headers.get("origin");
    const allowedOrigin = resolveAllowedOrigin(origin);

    if (request.method?.toUpperCase() === "OPTIONS") {
      if (!allowedOrigin) {
        return { status: 204 };
      }
      const headers = new Headers();
      applyCorsHeaders(headers, allowedOrigin);
      return { status: 204, headers };
    }

    // Admin-set overrides of runtime settings (lib/runtime-settings.ts) apply from here on; a
    // check against a timestamp except once every half minute. Never throws.
    await refreshRuntimeSettings();

    let response: HttpResponseInit;
    try {
      response = await handler(request, context);
    } catch (error) {
      // A thrown error would become a host 500 without CORS headers, which the browser reports
      // as a CORS failure instead of the 500.
      response = internalServerError(context, error, "Internal server error", "withCors");
    }
    if (!allowedOrigin) return response;

    const headers = new Headers(response.headers ?? {});
    applyCorsHeaders(headers, allowedOrigin);
    return { ...response, headers };
  };
}

export type { HttpHandler };
