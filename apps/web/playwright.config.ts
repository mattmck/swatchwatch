import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const WEB_URL = "http://localhost:3000";

/**
 * What Chromium's fake camera shows: the barcode photo. A JPEG is a one-frame MJPEG video, which
 * Chromium plays in a loop; it only goes by the file extension.
 */
const cameraVideo = path.join(mkdtempSync(path.join(tmpdir(), "rapid-add-camera-")), "barcode.mjpeg");
copyFileSync(path.join(__dirname, "e2e/fixtures/bottle-bottom-barcode.jpg"), cameraVideo);

/**
 * Browser smoke tests (`npm run test:e2e --workspace=apps/web`) against a local Functions host.
 * Without a server on port 3000 they build the static export that ships to Azure Static Web Apps
 * and serve it. The build uses the same dev-bypass sign-in as local development: the web sends
 * `Bearer dev:1`, which the API accepts only with `AUTH_DEV_BYPASS=true` and never when hosted.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  // Every test signs in as the same dev user, so they share one collection.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  // CI splits the suite over runners and merges their blob reports into one HTML report (ci.yml, #1056).
  reporter: process.env.CI ? [["list"], ["blob"]] : "list",
  use: {
    baseURL: WEB_URL,
    browserName: "chromium",
    // Full Chromium in headless mode: the default headless shell has no camera support.
    channel: "chromium",
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
    // The PWA service worker would answer from its precache; these tests are about the pages.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${cameraVideo}`],
    },
  },
  webServer: {
    command: "npm run build && node e2e/serve-out.mjs",
    url: `${WEB_URL}/rapid-add/`,
    timeout: 300_000,
    stdout: "pipe",
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_PUBLIC_AUTH_DEV_BYPASS: "true",
      NEXT_PUBLIC_API_URL: process.env.E2E_API_BASE ?? "http://localhost:7071/api",
    },
  },
});
