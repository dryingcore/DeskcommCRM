import { defineConfig } from "@playwright/test";
process.env.REUNIOES_QA = "1";
const baseURL = process.env.REUNIOES_QA_BASE_URL ?? "http://localhost:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname))
  throw new Error("QA de reuniões exige app local.");
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "reunioes-livekit.spec.ts",
  timeout: 240000,
  workers: 1,
  retries: 0,
  outputDir: "test-results/reunioes",
  reporter: "list",
  expect: { timeout: 20000 },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: {
          args: [
            "--no-sandbox",
            "--renderer-process-limit=2",
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--auto-select-desktop-capture-source=Entire screen",
            "--enable-usermedia-screen-capturing",
          ],
        },
      },
    },
    {
      name: "firefox",
      use: {
        browserName: "firefox",
        launchOptions: {
          firefoxUserPrefs: {
            "media.navigator.streams.fake": true,
            "media.navigator.permission.disabled": true,
          },
        },
      },
    },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: {
    baseURL,
    headless: true,
    actionTimeout: 20000,
    navigationTimeout: 30000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
