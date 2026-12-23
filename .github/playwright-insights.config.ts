import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

if (!process.env.CI || !process.env.GITHUB_SHA)
  throw new Error("Esta configuração executa exclusivamente no CI remoto.");

/** Prova a imagem publicada do mesmo commit; não constrói nem sobe ambiente no notebook. */
export default defineConfig({
  ...base,
  testDir: new URL("../tests/e2e", import.meta.url).pathname,
  globalTeardown: undefined,
  retries: 0,
  use: { ...base.use, baseURL: "http://localhost:3001" },
  webServer: {
    command: `docker run --rm --name insights-qa-app --network host --memory 1024m --cpus 2 --env-file .env.e2e -e PORT=3001 -e NODE_OPTIONS=--max-old-space-size=768 ghcr.io/dryingcore/deskcommcrm-app:${process.env.GITHUB_SHA}`,
    url: "http://localhost:3001/login",
    reuseExistingServer: false,
    timeout: 120000,
  },
});
