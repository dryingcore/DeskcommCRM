import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each(["e2e.yml", "perf.yml"])(
  "%s valida também PRs para a distribuição custom",
  (nome) => {
    const workflow = readFileSync(`.github/workflows/${nome}`, "utf8");
    const evento = workflow.match(/^  pull_request:\n((?: {4}.+\n)+)/m)?.[1];
    expect(evento).toBeDefined();
    expect(evento).toMatch(/branches:.*\bcustom\b/);
    expect(evento).toMatch(/branches:.*\bmain\b/);
  },
);
