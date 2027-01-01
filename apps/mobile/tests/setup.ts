/**
 * Renders the app's own screens in plain Node (#991): React Native Web on happy-dom, with the real
 * API client, saved copies and rules; only `fetch`, navigation and native modules are stand-ins.
 * Import this first in a screen test. It says nothing about layout, native controls or a real phone.
 */
import { Window } from "happy-dom";
import { createElement, useEffect, useSyncExternalStore, type ReactNode } from "react";

process.env.EXPO_PUBLIC_API_URL = "http://api.test/api";
process.env.EXPO_PUBLIC_AUTH_DEV_BYPASS = "true";

const window = new Window({ url: "http://app.test/", width: 375, height: 812 });
const globals = globalThis as unknown as Record<string, unknown>;
Object.assign(globals, { window, document: window.document, __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true });
for (const name of ["HTMLElement", "HTMLInputElement", "HTMLIFrameElement", "Element", "ShadowRoot", "Node", "Event", "MouseEvent", "localStorage", "getComputedStyle", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame"]) {
  if (!(name in globals)) globals[name] = (window as unknown as Record<string, unknown>)[name];
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });

/** Route params of the screen under test, and where it went. */
export const route = {
  params: {} as Record<string, string | undefined>,
  visited: [] as unknown[],
  listeners: new Set<() => void>(),
  /** As the router's: the screen is drawn again with the new ones. */
  setParams(params: Record<string, string | undefined>) {
    route.params = { ...route.params, ...params };
    for (const listener of [...route.listeners]) listener();
  },
};
const watchRoute = (listener: () => void) => {
  route.listeners.add(listener);
  return () => void route.listeners.delete(listener);
};
const go = (to: unknown) => void route.visited.push(to);

/** Whether the screen under test is in front, or behind another one (it stays mounted). */
export const focus = {
  inFront: true,
  listeners: new Set<() => void>(),
  set(inFront: boolean) {
    focus.inFront = inFront;
    for (const listener of [...focus.listeners]) listener();
  },
};
const watchFocus = (listener: () => void) => {
  focus.listeners.add(listener);
  return () => void focus.listeners.delete(listener);
};
function useFocusEffect(effect: () => void | (() => void)) {
  const inFront = useSyncExternalStore(watchFocus, () => focus.inFront);
  useEffect(() => (inFront ? effect() : undefined), [effect, inFront]);
}

/** The sheet the document picker gives. */
export const importFile = { picked: null as { name: string; text: string } | null };

/** What was copied, in order. */
export const clipboard: string[] = [];

const nothing = () => null;
const Screen = ({ options }: { options?: { headerRight?: () => ReactNode } }) => options?.headerRight?.() ?? null;
const Stack = Object.assign(({ children }: { children?: ReactNode }) => children, { Screen });

const router = { push: go, navigate: go, replace: go, dismissTo: go, back: nothing, setParams: route.setParams };

const STAND_INS: Record<string, unknown> = {
  "expo-router": {
    router,
    useRouter: () => router,
    useLocalSearchParams: () => useSyncExternalStore(watchRoute, () => route.params),
    useFocusEffect,
    usePreventRemove: nothing,
    Stack,
  },
  "expo-image": { Image: ({ accessibilityLabel }: { accessibilityLabel?: string }) => createElement("img", { alt: accessibilityLabel ?? "" }) },
  "@expo/vector-icons/Ionicons": { __esModule: true, default: nothing },
  "react-native-safe-area-context": { SafeAreaView: ({ children }: { children?: ReactNode }) => children },
  "@/auth/auth-provider": { useAuth: () => ({ user: { userId: 1, name: "Test", role: "user" }, signOut: nothing }) },
  "expo-auth-session": { TokenError: class extends Error {} },
  "expo-secure-store": {},
  "expo-clipboard": { setStringAsync: async (text: string) => (clipboard.push(text), true) },
  // Rapid Add on the web preview: no camera, a hint or a chosen photo starts a scan.
  "expo-camera": { CameraView: nothing, useCameraPermissions: () => [{ granted: false, canAskAgain: true }, nothing] },
  "expo-haptics": { notificationAsync: async () => undefined, impactAsync: async () => undefined, NotificationFeedbackType: {}, ImpactFeedbackStyle: {} },
  "expo-crypto": { randomUUID: () => crypto.randomUUID() },
  "expo-file-system": { Directory: class {}, File: class {}, Paths: { cache: { uri: "" } } },
  "expo-sharing": {},
  "@/lib/read-import-file": { pickImportFile: async () => importFile.picked },
  "expo-image-picker": {
    launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: "blob:photo", width: 10, height: 10 }] }),
    requestCameraPermissionsAsync: async () => ({ granted: false }),
  },
  "expo-image-manipulator": {
    SaveFormat: { JPEG: "jpeg" },
    ImageManipulator: { manipulate: () => ({ renderAsync: async () => ({ saveAsync: async () => ({ uri: "", base64: "AAAA", width: 10, height: 10 }) }) }) },
  },
};

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the loader has to be patched before any screen is required
const Module = require("node:module") as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = Module._load;
Module._load = function (request, ...rest) {
  if (Object.hasOwn(STAND_INS, request)) return STAND_INS[request];
  return load.call(this, request === "react-native" ? "react-native-web" : request, ...rest);
};
