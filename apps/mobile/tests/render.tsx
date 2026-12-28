import { route } from "./setup";
import { mock } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setDevSignedIn } from "@/auth/auth-token";

/** What the API answers, by "METHOD /path" prefix; the longest match wins. A function gets the body that was sent. */
export type Api = Record<string, unknown | ((body: unknown) => unknown)>;

/** The API said no. */
export const refusal = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const sent: { request: string; body: unknown }[] = [];
let api: Api = {};

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const request = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/api/, "")}${url.search}`;
  const payload: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  sent.push({ request, body: payload });
  const key = Object.keys(api).filter((prefix) => request.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
  if (key === undefined) throw new Error(`Unexpected request: ${request}`);
  const answer = api[key];
  const body: unknown = typeof answer === "function" ? answer(payload) : answer;
  if (body instanceof Response) return body;
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let mounted: { root: Root; host: HTMLElement } | null = null;

/** Let answers arrive. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

export async function render(screen: ReactElement, options: { api: Api; params?: Record<string, string> }) {
  await unmount();
  setDevSignedIn(true);
  api = options.api;
  sent.length = 0;
  route.params = { ...options.params };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  mounted = { root, host };
  await act(async () => root.render(screen));
  await settle();

  const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent ?? "";
  const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=button]")].find((el) => nameOf(el) === name);
  return {
    text: () => document.body.textContent ?? "",
    button,
    press: async (name: string) => {
      const target = button(name);
      if (!target) throw new Error(`No button ${name} in: ${document.body.textContent}`);
      await act(async () => target.click());
      await settle();
    },
    /** The bodies of the requests that start so, in the order they were sent. */
    bodies: (request: string) => sent.filter((one) => one.request.startsWith(request)).map((one) => one.body),
  };
}

/** How the test answers the app's questions (the web preview's `confirm`); returns what was asked. Put back with `mock.restoreAll()`. */
export function answerQuestions(answer: boolean): string[] {
  const asked: string[] = [];
  const page = globalThis as { confirm?: (text: string) => boolean };
  page.confirm ??= () => false;
  mock.method(page as { confirm: (text: string) => boolean }, "confirm", (text: string) => (asked.push(text), answer));
  return asked;
}

export async function unmount(): Promise<void> {
  if (!mounted) return;
  const { root, host } = mounted;
  mounted = null;
  await act(async () => root.unmount());
  host.remove();
}
