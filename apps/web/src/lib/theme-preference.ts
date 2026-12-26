/**
 * The saved light / dark choice, as one store shared by every theme control on the page. The
 * inline script in `app/layout.tsx` sets the `dark` class before first paint; this only changes it
 * when the choice or the system setting changes, so a page load never flashes the other theme.
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
}

const STORAGE_KEY = "swatchwatch-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const SERVER_STATE: ThemeState = { preference: "system", resolved: "light" };

/** Anything but a known value counts as "system". */
export function parseThemePreference(saved: string | null): ThemePreference {
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function resolveTheme(preference: ThemePreference, systemIsDark: boolean): ResolvedTheme {
  if (preference === "system") return systemIsDark ? "dark" : "light";
  return preference;
}

const listeners = new Set<() => void>();
let current: ThemeState | null = null;
let unwatch: (() => void) | null = null;

function read(preference?: ThemePreference): ThemeState {
  let saved = preference;
  if (saved === undefined) {
    try {
      saved = parseThemePreference(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      saved = "system";
    }
  }
  return { preference: saved, resolved: resolveTheme(saved, window.matchMedia(DARK_QUERY).matches) };
}

function apply(next: ThemeState) {
  current = next;
  document.documentElement.classList.toggle("dark", next.resolved === "dark");
  listeners.forEach((listener) => listener());
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  if (!unwatch) {
    const media = window.matchMedia(DARK_QUERY);
    // Keep the choice made here even where storage is blocked; another tab's choice is re-read.
    const onSystemChange = () => apply(read(current?.preference));
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) apply(read());
    };
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    unwatch = () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      unwatch?.();
      unwatch = null;
      current = null;
    }
  };
}

export function getThemeState(): ThemeState {
  current ??= read();
  return current;
}

export function getServerThemeState(): ThemeState {
  return SERVER_STATE;
}

export function setThemePreference(preference: ThemePreference) {
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
  apply(read(preference));
}
