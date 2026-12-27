"use client";

import { createContext, useContext } from "react";

/**
 * False on a public page until the sign-in library has started and it is known whether someone is
 * signed in. `AuthProvider` sets it. Ask before showing "Sign In" or "Open App" (`useAuth()` says
 * "not signed in" until then), and before asking the library itself for an account: it throws.
 */
export const SignInKnownContext = createContext(true);

export function useSignInKnown(): boolean {
  return useContext(SignInKnownContext);
}
