import { route } from "./setup";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";
import { setDevSignedIn } from "@/auth/auth-token";
import { cacheStorageKey } from "@/lib/api-cache";
import { clearUserFeatures } from "@/lib/use-user-features";

export { route };

/** What the API answers, by "METHOD /path" prefix; the longest match wins. A function can fail or wait. */
export type Api = Record<string, unknown | ((url: URL) => unknown)>;

/** The request got no answer. */
export const offline = () => {
  throw new TypeError("Failed to fetch");
};
const waiting = new Set<() => void>();
/** The request is still on its way; it is let go when the screen is taken down. */
export const pending = () => new Promise((_, reject) => waiting.add(() => reject(new TypeError("Gone"))));

const requests: string[] = [];
let api: Api = {};

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const request = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/api/, "")}${url.search}`;
  requests.push(request);
  const key = Object.keys(api).filter((prefix) => request.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
  if (key === undefined) throw new Error(`Unexpected request: ${request}`);
  const answer = api[key];
  const body: unknown = typeof answer === "function" ? await answer(url) : answer;
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let mounted: { root: Root; host: HTMLElement } | null = null;

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

export interface Rendered {
  text: () => string;
  /** The button (or radio, tab) with this accessible name. */
  button: (name: string | RegExp) => HTMLElement | undefined;
  press: (name: string | RegExp) => Promise<void>;
  requests: string[];
}

export async function render(screen: ReactElement, options: { api: Api; saved?: Record<string, unknown>; params?: Record<string, string> }): Promise<Rendered> {
  await unmount();
  await AsyncStorage.clear();
  for (const [key, data] of Object.entries(options.saved ?? {})) {
    await AsyncStorage.setItem(cacheStorageKey("1", key), JSON.stringify({ data, savedAt: Date.now() }));
  }
  setDevSignedIn(true);
  api = options.api;
  requests.length = 0;
  route.params = { ...options.params };
  route.visited = [];

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  mounted = { root, host };
  await act(async () => root.render(screen));
  await settle();

  const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent ?? "";
  // The whole page: an open sheet is drawn outside the screen.
  const button = (name: string | RegExp) =>
    [...document.querySelectorAll<HTMLElement>("button,[role=button],[role=radio],[role=tab]")].find((el) =>
      typeof name === "string" ? nameOf(el) === name : name.test(nameOf(el)),
    );
  return {
    text: () => document.body.textContent ?? "",
    button,
    press: async (name) => {
      const target = button(name);
      if (!target) throw new Error(`No button ${name} in: ${document.body.textContent}`);
      await act(async () => target.click());
      await settle();
    },
    requests,
  };
}

export async function unmount(): Promise<void> {
  if (!mounted) return;
  const { root, host } = mounted;
  mounted = null;
  await act(async () => root.unmount());
  // As sign-out does: the answer outlives the screens.
  clearUserFeatures();
  for (const letGo of waiting) letGo();
  waiting.clear();
  host.remove();
}

/** Change what the API answers from now on. */
export function answerWith(next: Api): void {
  api = { ...api, ...next };
}

/** The `GET /config/flags` answer. */
export const flags = (features: Partial<UserFeatures> = {}) => ({ flags: {}, features: { ...allUserFeatures(true), ...features } });
