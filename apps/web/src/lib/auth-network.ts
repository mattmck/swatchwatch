/**
 * How the sign-in library talks to the sign-in host, with a time limit.
 *
 * MSAL's own client has none. A host that accepted the connection and never answered left the token
 * renewal running for ever, and since MSAL and `createAccessTokenProvider` both share a renewal that
 * is under way, every API call and every "Try again" waited on that same one until a reload. The limit
 * ends the request itself, so the next call starts a fresh renewal. It fails as a network error, which
 * keeps the session (`isOfflineRenewalFailure` in `offline.ts`): a slow network never signs anyone out.
 */
import { BrowserAuthError, type INetworkModule, type NetworkRequestOptions, type NetworkResponse } from "@azure/msal-browser";

/** Shorter than the 30 s an account call may take, so that call can still say what happened. */
export const SIGN_IN_HOST_TIMEOUT_MS = 20_000;
const POST_RETRY_DELAY_MS = 100;

async function send<T>(
  method: "GET" | "POST",
  url: string,
  options: NetworkRequestOptions | undefined,
  signal: AbortSignal,
): Promise<NetworkResponse<T>> {
  const response = await fetch(url, { method, headers: options?.headers, body: options?.body, signal });
  return {
    headers: Object.fromEntries(response.headers),
    status: response.status,
    body: (await response.json()) as T,
  };
}

/** MSAL's own error codes, so its handling and `isOfflineRenewalFailure` read them as usual. */
function toAuthError(error: unknown, failedCode: string, options: NetworkRequestOptions | undefined): BrowserAuthError {
  const code =
    error instanceof SyntaxError
      ? "failed_to_parse_response"
      : navigator.onLine === false
        ? "no_network_connectivity"
        : failedCode;
  return new BrowserAuthError(code, options?.correlationId ?? "");
}

export const signInNetworkClient: INetworkModule = {
  async sendGetRequestAsync<T>(url: string, options?: NetworkRequestOptions) {
    try {
      return await send<T>("GET", url, { ...options, body: undefined }, AbortSignal.timeout(SIGN_IN_HOST_TIMEOUT_MS));
    } catch (error) {
      throw toAuthError(error, "get_request_failed", options);
    }
  },

  async sendPostRequestAsync<T>(url: string, options?: NetworkRequestOptions) {
    const signal = AbortSignal.timeout(SIGN_IN_HOST_TIMEOUT_MS);
    try {
      return await send<T>("POST", url, options, signal).catch(async (error: unknown) => {
        // One more try after a dropped connection, as MSAL's own client does. Not after the limit.
        if (signal.aborted || !(error instanceof TypeError) || navigator.onLine === false) throw error;
        await new Promise((resolve) => setTimeout(resolve, POST_RETRY_DELAY_MS));
        return send<T>("POST", url, options, signal);
      });
    } catch (error) {
      throw toAuthError(error, "post_request_failed", options);
    }
  },
};
