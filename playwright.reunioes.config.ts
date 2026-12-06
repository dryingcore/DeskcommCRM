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
  use: {
    baseURL,
    browserName: "chromium",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      args: [
        "--no-sandbox",
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    },
  },
});
