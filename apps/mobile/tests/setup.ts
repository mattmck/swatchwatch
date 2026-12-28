/**
 * Renders the app's own screens in plain Node (#1071): React Native Web on happy-dom, with the real API
 * client and rules; only `fetch`, navigation and native modules are stand-ins. Import this first in a
 * screen test. It says nothing about layout, native controls or a real phone.
 */
import { Window } from "happy-dom";
import { createElement, type ReactNode } from "react";

process.env.EXPO_PUBLIC_API_URL = "http://api.test/api";
process.env.EXPO_PUBLIC_AUTH_DEV_BYPASS = "true";

const window = new Window({ url: "http://app.test/", width: 375, height: 812 });
const globals = globalThis as unknown as Record<string, unknown>;
Object.assign(globals, { window, document: window.document, __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true });
for (const name of ["HTMLElement", "HTMLInputElement", "HTMLIFrameElement", "Element", "ShadowRoot", "Node", "Event", "MouseEvent", "localStorage", "getComputedStyle", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame"]) {
  if (!(name in globals)) globals[name] = (window as unknown as Record<string, unknown>)[name];
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });

/** Route params of the screen under test. */
export const route = { params: {} as Record<string, string> };

const nothing = () => null;
const Stack = Object.assign(({ children }: { children?: ReactNode }) => children, { Screen: nothing });

const STAND_INS: Record<string, unknown> = {
  "expo-router": { router: { push: nothing, replace: nothing, back: nothing }, useLocalSearchParams: () => route.params, Stack },
  "expo-image": { Image: ({ accessibilityLabel }: { accessibilityLabel?: string }) => createElement("img", { alt: accessibilityLabel ?? "" }) },
  "@expo/vector-icons/Ionicons": { __esModule: true, default: nothing },
  "react-native-safe-area-context": { SafeAreaView: ({ children }: { children?: ReactNode }) => children },
  "@/auth/auth-provider": { useAuth: () => ({ user: { userId: 1, name: "Test", role: "user" }, signOut: nothing }) },
  "expo-auth-session": { TokenError: class extends Error {} },
  "expo-secure-store": {},
  "expo-image-picker": {},
  "expo-image-manipulator": { SaveFormat: { JPEG: "jpeg" }, ImageManipulator: {} },
};

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the loader has to be patched before any screen is required
const Module = require("node:module") as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = Module._load;
Module._load = function (request, ...rest) {
  if (Object.hasOwn(STAND_INS, request)) return STAND_INS[request];
  return load.call(this, request === "react-native" ? "react-native-web" : request, ...rest);
};
