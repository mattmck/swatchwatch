/**
 * One call to Resend's send endpoint and what its answer means (#1081). The codes it returns are
 * safe to store and log: Resend's error name or `http_<status>`, never its message, which can hold
 * an address.
 */

const SEND_URL = "https://api.resend.com/emails";
/** Covers the whole call, the body included. */
const SEND_TIMEOUT_MS = 10_000;

export interface OutgoingEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  idempotencyKey: string;
}

/**
 * - `unclear`: it may have been sent; ask again with the same key.
 * - `over_limit`: not sent, try later.
 * - `misconfigured`: not sent, our key or sender is wrong.
 * - `refused`: not sent, and never will be.
 */
export type SendResult =
  | { outcome: "sent"; providerId: string | null }
  | { outcome: "unclear" | "over_limit" | "misconfigured" | "refused"; code: string };

function classify(status: number): "unclear" | "over_limit" | "misconfigured" | "refused" {
  if (status === 429) return "over_limit";
  if (status === 401 || status === 403) return "misconfigured";
  if (status === 400 || status === 422) return "refused";
  // 409 and 5xx, and any answer we do not know: asking again with the same key cannot send twice.
  return "unclear";
}

/**
 * Resend also answers 400 and 422 when our key or sender is malformed, under the same error names as
 * a bad recipient; only the message tells them apart. Gives a fixed code, so the message goes no
 * further. A message that names the `to` field is about the recipient, whatever else it says.
 */
function ourFault(message: unknown): "invalid_api_key" | "invalid_from" | null {
  if (typeof message !== "string") return null;
  if (/\bAPI key\b/i.test(message)) return "invalid_api_key";
  if (/[`'"]to[`'"]|\bto field\b/i.test(message)) return null;
  return /[`'"]from[`'"]|\bfrom field\b|\b(the|invalid) from address\b/i.test(message) ? "invalid_from" : null;
}

export async function sendWithResend(
  message: OutgoingEmail,
  deps: { apiKey: string; fetch: typeof fetch }
): Promise<SendResult> {
  // `fetch` throws on a key that cannot go in a header, which would look like a network error.
  if (!/^[\x21-\x7e]+$/.test(deps.apiKey)) return { outcome: "misconfigured", code: "invalid_api_key" };

  const { idempotencyKey, ...email } = message;
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);

  let status: number;
  let body = null as { id?: unknown; name?: unknown; message?: unknown } | null;
  try {
    const response = await deps.fetch(SEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deps.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        // Resend answers 403 to a request without one.
        "User-Agent": "SwatchWatch/1.0",
      },
      body: JSON.stringify(email),
      signal,
    });
    status = response.status;
    try {
      body = (await response.json()) as typeof body;
    } catch (error) {
      // An unreadable body leaves the status to go by; running out of time does not.
      if (signal.aborted) throw error;
    }
  } catch {
    return { outcome: "unclear", code: signal.aborted ? "timeout" : "network_error" };
  }

  if (status >= 200 && status < 300) {
    return { outcome: "sent", providerId: typeof body?.id === "string" ? body.id : null };
  }
  const name = body?.name;
  const code = typeof name === "string" && /^\w{1,64}$/.test(name) ? name : `http_${status}`;
  // The key was used before with another body (the name changed, say): that attempt was accepted.
  if (status === 409 && code === "invalid_idempotent_request") return { outcome: "sent", providerId: null };
  const outcome = classify(status);
  const fault = outcome === "refused" ? ourFault(body?.message) : null;
  return fault ? { outcome: "misconfigured", code: fault } : { outcome, code };
}
