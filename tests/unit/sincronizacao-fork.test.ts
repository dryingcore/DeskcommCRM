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

it("o typecheck do módulo acompanha o orçamento do CI canônico", () => {
  const canonico = readFileSync(".github/workflows/ci.yml", "utf8");
  const modulo = readFileSync(".github/workflows/reunioes-transcricao.yml", "utf8");
  const tetoCanonico = canonico.match(
    /NODE_OPTIONS: --max-old-space-size=(\d+)\n\s+run: pnpm typecheck/,
  )?.[1];
  const tetoModulo = modulo.match(
    /run: pnpm typecheck[^\n]*\n\s+env:\n\s+NODE_OPTIONS: --max-old-space-size=(\d+)/,
  )?.[1];
  expect(tetoCanonico).toBeDefined();
  expect(tetoModulo).toBeDefined();
  expect(Number(tetoModulo)).toBeGreaterThanOrEqual(Number(tetoCanonico));
});
