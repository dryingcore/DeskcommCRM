import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

if (!process.env.CI || !process.env.GITHUB_SHA)
  throw new Error("Esta configuração executa exclusivamente no CI remoto.");
const imagem = process.env.INSIGHTS_QA_IMAGE_SHA || process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(imagem)) throw new Error("A prova exige uma imagem identificada pelo commit.");

/** Prova a imagem publicada do mesmo commit; não constrói nem sobe ambiente no notebook. */
export default defineConfig({
  ...base,
  testDir: "../tests/e2e",
  globalTeardown: undefined,
  retries: 0,
  use: { ...base.use, baseURL: "http://localhost:3001" },
  webServer: {
    cwd: process.cwd(),
    command: `docker run --rm --name insights-qa-app --network host --memory 1024m --cpus 2 --env-file .env.e2e -e PORT=3001 -e NODE_OPTIONS=--max-old-space-size=768 ghcr.io/dryingcore/deskcommcrm-app:${imagem}`,
    url: "http://localhost:3001/login",
    reuseExistingServer: false,
    timeout: 120000,
  },
});
