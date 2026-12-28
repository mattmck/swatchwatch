import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as WebBrowser from "expo-web-browser";
import {
  AuthRequest,
  CodeChallengeMethod,
  exchangeCodeAsync,
  ResponseType,
  resolveDiscoveryAsync,
  type DiscoveryDocument,
} from "expo-auth-session";
import { AUTH_MODE, DEV_USER_ID, ENTRA_SETTINGS, isEntraConfigured, type AuthMode, type EntraSettings } from "@/config/env";
import { NO_ACCOUNT_CODE, normalizeDisplayName } from "swatchwatch-shared";
import { ApiError, errorMessage, startAccount, validateAuth, type AuthValidateResponse } from "@/api/client";
import {
  bearerFor,
  devBearer,
  isExpired,
  refreshTokens,
  setDevSignedIn,
  setSessionExpiredHandler,
  setSessionExtras,
  setTokens,
  tokensFromResponse,
} from "./auth-token";
import { clearStoredAuth, loadStoredAuth, saveStoredAuth, type StoredAuth, type StoredTokens } from "./token-store";
import { entraApiScopes, entraExtraParams, entraIssuer, entraLoginScopes, entraRedirectUri } from "./entra-config";
import { clearApiCache } from "@/lib/api-cache";
import { clearExportFiles } from "@/lib/share-export";
import { clearPrivateImages } from "@/lib/private-image-loader";
import { clearTempPhotos } from "@/lib/temp-photos";
import { clearQuickLogs } from "@/lib/quick-log";
import { clearPolishWrites } from "@/lib/use-polish-status";
import { clearUserFeatures } from "@/lib/use-user-features";
import { claimString, decodeJwtPayload, nameClaim } from "./jwt";

// Completes a pending auth popup when the web preview reloads on the redirect URI.
WebBrowser.maybeCompleteAuthSession();

export interface AuthUser {
  /** Internal SwatchWatch user id from `/api/auth/validate`. */
  userId: number;
  name: string;
  email?: string;
  role: "admin" | "user";
}

export type AuthStatus = "loading" | "signedOut" | "signedIn";

export interface AuthContextValue {
  mode: AuthMode;
  status: AuthStatus;
  user: AuthUser | null;
  /** Last sign-in / validation error, shown on the sign-in screen. */
  error: string | null;
  busy: boolean;
  /** A good sign-in without an account, waiting for the person to start one. `name` is a suggestion. */
  newAccount: { name: string } | null;
  signIn: () => Promise<void>;
  /** Starts the account `newAccount` offers, then signs in. */
  createAccount: (displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
}

/** Only an Entra sign-in can be without an account. */
const NO_NEW_ACCOUNT = { newAccount: null, createAccount: async () => {} };

const ACCOUNT_DELETED_MESSAGE = "Your account was deleted. If you sign in again, you can start a new, empty account.";

/**
 * Forget everything of the account that was signed in: a sign-out, an expired session, or an account that was
 * deleted elsewhere. All but the saved API responses are gone when this returns.
 */
function clearAccountData(): Promise<void> {
  clearPrivateImages();
  clearUserFeatures();
  clearQuickLogs();
  clearPolishWrites();
  clearTempPhotos();
  clearExportFiles();
  return clearApiCache();
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

/** Turn a validate response into a user, or an error string. */
export function userFromValidation(
  result: AuthValidateResponse,
  claims: { name?: string; email?: string } = {},
): AuthUser | string {
  if (!result.valid || typeof result.userId !== "number") {
    if (result.code === "account_suspended") return "This account is suspended. Contact SwatchWatch support.";
    return result.error || "Sign-in was not accepted by the API.";
  }
  const email = result.email ?? claims.email;
  return {
    userId: result.userId,
    name: claims.name ?? email ?? `User ${result.userId}`,
    email,
    role: result.role === "admin" ? "admin" : "user",
  };
}

/** Picks the provider for `AUTH_MODE` (a build-time constant), like the web's AuthProvider. */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (AUTH_MODE === "dev-bypass") return <DevBypassAuthProvider>{children}</DevBypassAuthProvider>;
  if (AUTH_MODE === "entra" && isEntraConfigured(ENTRA_SETTINGS)) {
    return <EntraAuthProvider settings={ENTRA_SETTINGS}>{children}</EntraAuthProvider>;
  }
  return <UnconfiguredAuthProvider>{children}</UnconfiguredAuthProvider>;
}

// ── Dev bypass ──────────────────────────────────────────────────────────────

function DevBypassAuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Validate `Bearer dev:<id>` against the API; only then count as signed in. */
  const validate = useCallback(async (): Promise<AuthUser | null> => {
    const result = await validateAuth(devBearer());
    const next = userFromValidation(result, { name: `Dev user ${DEV_USER_ID}` });
    if (typeof next === "string") {
      setError(`${next} Is the local Functions host running with AUTH_DEV_BYPASS=true?`);
      return null;
    }
    setDevSignedIn(true);
    setUser(next);
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadStoredAuth();
      if (stored?.mode === "dev-bypass") {
        try {
          if (await validate()) {
            if (!cancelled) setStatus("signedIn");
            return;
          }
        } catch (err) {
          if (stored.user) {
            // API unreachable: open the saved data; requests work again once it is back.
            setDevSignedIn(true);
            if (!cancelled) {
              setUser(stored.user);
              setStatus("signedIn");
            }
            return;
          }
          if (!cancelled) setError(errorMessage(err));
        }
      }
      if (!cancelled) setStatus("signedOut");
    })();
    return () => {
      cancelled = true;
    };
  }, [validate]);

  const signIn = useCallback(async () => {
    setBusy(true);
    try {
      const signedIn = await validate();
      if (signedIn) {
        await saveStoredAuth({ mode: "dev-bypass", user: signedIn }).catch(() => undefined);
        setStatus("signedIn");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [validate]);

  const signOut = useCallback(async () => {
    setDevSignedIn(false);
    setUser(null);
    await clearAccountData();
    // Last: this is the only step that can fail, and the saved data must be gone either way.
    await clearStoredAuth();
    setStatus("signedOut");
  }, []);

  // A 401 from the API: the local host lost dev bypass or the user; back to sign-in.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setError("The API stopped accepting the dev session. Sign in again.");
      void signOut();
    });
    return () => setSessionExpiredHandler(null);
  }, [signOut]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...NO_NEW_ACCOUNT, mode: "dev-bypass", status, user, error, busy, signIn, signOut }),
    [status, user, error, busy, signIn, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ── Entra External ID (authorization code + PKCE) ───────────────────────────

function EntraAuthProvider({ settings, children }: { settings: EntraSettings; children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Held in memory only: nothing is saved on the phone until the account exists. */
  const [pending, setPending] = useState<{ tokens: StoredTokens; name: string } | null>(null);
  const discoveryRef = useRef<DiscoveryDocument | null>(null);

  const redirectUri = useMemo(() => entraRedirectUri(), []);
  const extraParams = useMemo(() => entraExtraParams(settings), [settings]);

  const loadDiscovery = useCallback(async (): Promise<DiscoveryDocument> => {
    if (!discoveryRef.current) {
      discoveryRef.current = await resolveDiscoveryAsync(entraIssuer(settings));
    }
    return discoveryRef.current;
  }, [settings]);

  /** Adopt a token set: validate it with the API, then persist it and mark signed in. */
  const adopt = useCallback(
    async (tokens: StoredTokens, knownTokenEndpoint?: string, restoring = false): Promise<boolean> => {
      const tokenEndpoint = knownTokenEndpoint ?? (await loadDiscovery()).tokenEndpoint ?? "";
      setTokens(tokens, {
        clientId: settings.clientId,
        tokenEndpoint,
        scopes: entraApiScopes(settings),
        extraParams,
      });
      const result = await validateAuth(bearerFor(tokens.accessToken));
      const claims = decodeJwtPayload(tokens.idToken);
      if (result.code === NO_ACCOUNT_CODE) {
        setTokens(null);
        // A saved session had an account; a new sign-in is asked whether to start one.
        if (restoring) {
          await clearAccountData();
          setError(ACCOUNT_DELETED_MESSAGE);
        } else setPending({ tokens, name: normalizeDisplayName(nameClaim(claims)) ?? "" });
        return false;
      }
      const next = userFromValidation(result, {
        name: nameClaim(claims),
        email: claimString(claims, "email", "emails", "preferred_username"),
      });
      if (typeof next === "string") {
        setTokens(null);
        setError(next);
        return false;
      }
      setSessionExtras({ user: next, tokenEndpoint });
      // Persisting can fail on a device (e.g. a rejected oversized value); the session still
      // works for this run, the next launch just asks to sign in again.
      await saveStoredAuth({ mode: "entra", tokens, user: next, tokenEndpoint }).catch((err: unknown) => {
        console.warn("[Auth] Couldn't save the session", err);
      });
      setUser(next);
      setPending(null);
      setError(null);
      setStatus("signedIn");
      return true;
    },
    [extraParams, loadDiscovery, settings],
  );

  // Restore a stored session on launch (refreshing it when the access token expired).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let stored: StoredAuth | null = null;
      try {
        stored = await loadStoredAuth();
        if (stored?.mode === "entra" && stored.tokens) {
          const tokenEndpoint = stored.tokenEndpoint ?? (await loadDiscovery()).tokenEndpoint ?? "";
          setTokens(stored.tokens, {
            clientId: settings.clientId,
            tokenEndpoint,
            scopes: entraApiScopes(settings),
            extraParams,
          });
          // Before any refresh: it re-saves the session and must keep the saved identity.
          setSessionExtras({ user: stored.user, tokenEndpoint });
          const fresh = isExpired(stored.tokens) ? await refreshTokens() : stored.tokens;
          if (fresh && (await adopt(fresh, tokenEndpoint, true))) return;
          await clearStoredAuth();
        }
      } catch (err) {
        if (stored?.mode === "entra" && stored.tokens && stored.user) {
          // Offline or the identity service is unreachable: keep the session and open the
          // saved data. Requests refresh the token themselves once the connection is back.
          setSessionExtras({ user: stored.user, tokenEndpoint: stored.tokenEndpoint });
          if (!cancelled) {
            setUser(stored.user);
            setStatus("signedIn");
          }
          return;
        }
        if (!cancelled) setError(errorMessage(err));
      }
      if (!cancelled) setStatus((current) => (current === "signedIn" ? current : "signedOut"));
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt, extraParams, loadDiscovery, settings]);

  const signIn = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const discovery = await loadDiscovery();
      const request = new AuthRequest({
        clientId: settings.clientId,
        redirectUri,
        scopes: entraLoginScopes(settings),
        responseType: ResponseType.Code,
        usePKCE: true,
        codeChallengeMethod: CodeChallengeMethod.S256,
        extraParams,
      });
      const result = await request.promptAsync(discovery);
      if (result.type !== "success") {
        if (result.type === "error") setError(result.error?.message ?? "Sign-in failed.");
        return;
      }
      const code = result.params.code;
      if (!code || !request.codeVerifier) {
        setError("Sign-in returned no authorization code.");
        return;
      }
      const response = await exchangeCodeAsync(
        {
          clientId: settings.clientId,
          code,
          redirectUri,
          scopes: entraLoginScopes(settings),
          extraParams: { ...extraParams, code_verifier: request.codeVerifier },
        },
        discovery,
      );
      await adopt(tokensFromResponse(response));
    } catch (err) {
      setError(errorMessage(err, "Sign-in failed."));
    } finally {
      setBusy(false);
    }
  }, [adopt, extraParams, loadDiscovery, redirectUri, settings]);

  const createAccount = useCallback(
    async (displayName: string) => {
      if (!pending) return;
      setBusy(true);
      setError(null);
      try {
        await startAccount(bearerFor(pending.tokens.accessToken), displayName);
        await adopt(pending.tokens);
      } catch (err) {
        // The held sign-in expired while the name screen was open: offer the sign-in button again.
        if (err instanceof ApiError && err.status === 401) setPending(null);
        setError(errorMessage(err, "We couldn't start your account."));
      } finally {
        setBusy(false);
      }
    },
    [adopt, pending],
  );

  const signOut = useCallback(async () => {
    const idToken = pending?.tokens.idToken ?? (await loadStoredAuth())?.tokens?.idToken;
    setPending(null);
    setError(null);
    setTokens(null);
    setUser(null);
    await clearAccountData();
    // Last: this is the only step that can fail, and the saved data must be gone either way.
    await clearStoredAuth();
    setStatus("signedOut");
    // Best effort: end the Entra browser session too, so the next sign-in can pick an account.
    const endSession = discoveryRef.current?.endSessionEndpoint;
    if (endSession) {
      const params = new URLSearchParams({ post_logout_redirect_uri: redirectUri });
      if (idToken) params.set("id_token_hint", idToken);
      await WebBrowser.openAuthSessionAsync(`${endSession}?${params.toString()}`, redirectUri).catch(() => undefined);
    }
  }, [pending, redirectUri]);

  // Refresh token rejected or a 401 mid-session: clear it and return to sign-in.
  useEffect(() => {
    setSessionExpiredHandler((reason) => {
      setTokens(null);
      setUser(null);
      void clearAccountData();
      setError(reason === "no_account" ? ACCOUNT_DELETED_MESSAGE : "Your session expired. Sign in again.");
      setStatus("signedOut");
      void clearStoredAuth();
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      mode: "entra",
      status,
      user,
      error,
      busy,
      newAccount: pending && { name: pending.name },
      signIn,
      createAccount,
      signOut,
    }),
    [status, user, error, busy, pending, signIn, createAccount, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ── Not configured ──────────────────────────────────────────────────────────

function UnconfiguredAuthProvider({ children }: { children: ReactNode }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      ...NO_NEW_ACCOUNT,
      mode: "unconfigured",
      status: "signedOut",
      user: null,
      error: null,
      busy: false,
      signIn: async () => {
        console.warn("[Auth] Cannot sign in: sign-in is not configured for this build");
      },
      signOut: async () => {},
    }),
    [],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
