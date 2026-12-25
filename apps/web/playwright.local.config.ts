// Local run only, never committed: my own port and the Chromium already on this Mac.
import base from "./playwright.config";

export default {
  ...base,
  use: {
    ...base.use,
    baseURL: "http://localhost:3417",
    launchOptions: {
      ...base.use!.launchOptions,
      executablePath: `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
    },
  },
  webServer: undefined,
};
