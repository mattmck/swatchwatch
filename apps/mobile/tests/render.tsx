import { clipboard, focus, route } from "./setup";
import { mock } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";
import { setDevSignedIn } from "@/auth/auth-token";
import { cacheStorageKey, clearApiCache } from "@/lib/api-cache";
import { clearUserFeatures, refreshUserFeatures } from "@/lib/use-user-features";

export { clipboard, route };

/** What the API answers, by "METHOD /path" prefix; the longest match wins. A function can fail, wait, or give a `refusal`. */
export type Api = Record<string, unknown | ((url: URL, body?: unknown) => unknown)>;

/** The request got no answer. */
export const offline = () => {
  throw new TypeError("Failed to fetch");
};
/** The API said no. */
export const refusal = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });
const waiting = new Set<() => void>();
/** The request is still on its way; it is let go when the screen is taken down. */
export const pending = () => new Promise((_, reject) => waiting.add(() => reject(new TypeError("Gone"))));

/** A request that is answered when the test says so. */
export function later(body: unknown): { answer: () => Promise<unknown>; arrive: () => Promise<void> } {
  const arrivals: (() => void)[] = [];
  return {
    answer: () => new Promise((resolve) => arrivals.push(() => resolve(body))),
    arrive: async () => {
      if (arrivals.length === 0) throw new Error("Nothing asked for it");
      for (const resolve of arrivals) resolve();
      await settle();
    },
  };
}

const requests: string[] = [];
/** Everything that was sent, answered or not. */
const sent: { request: string; body: unknown }[] = [];
let api: Api = {};

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const request = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/api/, "")}${url.search}`;
  requests.push(request);
  const payload: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  sent.push({ request, body: payload });
  const key = Object.keys(api).filter((prefix) => request.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
  if (key === undefined) throw new Error(`Unexpected request: ${request}`);
  const answer = api[key];
  const body: unknown = typeof answer === "function" ? await answer(url, payload) : answer;
  if (body instanceof Response) return body;
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let mounted: { root: Root; host: HTMLElement } | null = null;

/** Let answers arrive and timers of a few ms run; `ms` for a longer one (a debounce). */
export const settle = (ms = 20) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

export interface Rendered {
  text: () => string;
  /** The button (or radio, tab) with this accessible name. */
  button: (name: string | RegExp) => HTMLElement | undefined;
  press: (name: string | RegExp) => Promise<void>;
  type: (label: string, text: string) => Promise<void>;
  valueOf: (label: string) => string | undefined;
  requests: string[];
  /** The bodies of the requests that start so, in the order they were sent. */
  bodies: (request: string) => Record<string, unknown>[];
}

export async function render(screen: ReactElement, options: { api: Api; saved?: Record<string, unknown>; savedAt?: number; params?: Record<string, string> }): Promise<Rendered> {
  await unmount();
  await AsyncStorage.clear();
  for (const [key, data] of Object.entries(options.saved ?? {})) {
    await AsyncStorage.setItem(cacheStorageKey("1", key), JSON.stringify({ data, savedAt: options.savedAt ?? Date.now() }));
  }
  setDevSignedIn(true);
  api = options.api;
  requests.length = 0;
  sent.length = 0;
  clipboard.length = 0;
  route.params = { ...options.params };
  route.visited = [];
  focus.set(true);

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
  const field = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
  return {
    text: () => document.body.textContent ?? "",
    button,
    press: async (name) => {
      const target = button(name);
      if (!target) throw new Error(`No button ${name} in: ${document.body.textContent}`);
      await act(async () => target.click());
      await settle();
    },
    type: async (label, text) => {
      const input = field(label);
      if (!input) throw new Error(`No field ${label}`);
      // Past React's own setter, so that it sees a change.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, text);
      await act(async () => void input.dispatchEvent(new window.Event("input", { bubbles: true })));
    },
    valueOf: (label) => field(label)?.value,
    requests,
    bodies: (request) => sent.filter((one) => one.request.startsWith(request)).map((one) => one.body as Record<string, unknown>),
  };
}

/**
 * How the test answers the app's questions (the web preview's `confirm`), one answer per question and the
 * last one for the rest; returns what was asked. Put back with `mock.restoreAll()`.
 */
export function answerQuestions(...answers: boolean[]): string[] {
  const asked: string[] = [];
  const page = globalThis as { confirm?: (text: string) => boolean };
  page.confirm ??= () => false;
  mock.method(page as { confirm: (text: string) => boolean }, "confirm", (text: string) => answers[Math.min(asked.push(text), answers.length) - 1]);
  return asked;
}

/** Another screen comes in front, something happens there, and the user goes back. */
export async function behindAnotherScreen(happens: () => Promise<unknown>): Promise<void> {
  await act(async () => focus.set(false));
  await act(async () => void (await happens()));
  await act(async () => focus.set(true));
  await settle();
}

/** What the auth provider does on sign-out: the data goes first, then the screens. */
export async function signOut(): Promise<void> {
  clearUserFeatures();
  setDevSignedIn(false);
  await clearApiCache();
  await unmount();
}

/** Everything the app keeps on the device now. */
export const kept = async (): Promise<string[]> => [...(await AsyncStorage.getAllKeys())];

/** An admin changed the switches, and the app asks again. */
export async function switchFeatures(features: Partial<UserFeatures>): Promise<void> {
  answerWith({ "GET /config/flags": flags(features) });
  await act(async () => refreshUserFeatures());
  await settle();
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
