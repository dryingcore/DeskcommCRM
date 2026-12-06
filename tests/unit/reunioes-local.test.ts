// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
const pastas: string[] = [];
const script = resolve("scripts/reunioes-local.mjs");
afterEach(() => {
  for (const pasta of pastas.splice(0)) rmSync(pasta, { recursive: true, force: true });
});
function ambiente(extra = "") {
  const pasta = mkdtempSync(join(tmpdir(), "reunioes-local-"));
  pastas.push(pasta);
  mkdirSync(join(pasta, "bin"));
  writeFileSync(join(pasta, ".env.local"), "DESKCOMM_ENV_MODE=local\n" + extra, { mode: 0o600 });
  writeFileSync(
    join(pasta, "bin/docker"),
    `#!/bin/sh
case "$*" in
 *"ps -q app"*) [ -e sem-app ] || echo app-local ;;
 *"ps -q livekit"*) echo midia-local ;;
 *"inspect"*"app-local"*) echo '{"crm_default":{}}' ;;
 *"inspect"*"midia-local"*) if [ -e conectou ]; then echo '{"crm_default":{}}'; else echo '{"crm-reunioes_default":{}}'; fi ;;
 *"network connect"*) touch conectou; echo conectado >> rede.log ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  return {
    pasta,
    opts: {
      cwd: pasta,
      env: { ...process.env, PATH: join(pasta, "bin") + ":" + process.env.PATH },
      encoding: "utf8" as const,
    },
  };
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
describe("LiveKit local: rede e credenciais", () => {
  it("conecta na rede do CRM e usa aliases internos sem publicar a sinalização na LAN", () => {
    const { pasta, opts } = ambiente();
    execFileSync(process.execPath, [script], opts);
    const env = readFileSync(join(pasta, ".env.local"), "utf8"),
      yaml = readFileSync(join(pasta, ".runtime/reunioes/livekit.yaml"), "utf8");
    expect(env.includes("REUNIOES_LIVEKIT_SERVER_URL=http://reunioes-livekit:7880")).toBe(true);
    expect(yaml.includes("http://app:3000/api/v1/webhooks/reunioes")).toBe(true);
    expect(yaml.includes("auto_create: false")).toBe(true);
    expect(statSync(join(pasta, ".runtime/reunioes/livekit.yaml")).mode & 0o777).toBe(0o600);
    const antes = hash(yaml);
    execFileSync(process.execPath, [script], opts);
    expect(hash(readFileSync(join(pasta, ".runtime/reunioes/livekit.yaml"), "utf8"))).toBe(antes);
    expect(readFileSync(join(pasta, "rede.log"), "utf8").trim()).toBe("conectado");
    expect(readFileSync("docker-compose.reunioes.yml", "utf8")).toContain("127.0.0.1:7880:7880");
  });
  it("não sobrescreve credenciais de uma conexão que já existia", () => {
    const { pasta, opts } = ambiente("REUNIOES_LIVEKIT_API_KEY=conexao-sintetica\n");
    const antes = hash(readFileSync(join(pasta, ".env.local"), "utf8"));
    const r = spawnSync(process.execPath, [script], opts);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("Já há credenciais");
    expect(hash(readFileSync(join(pasta, ".env.local"), "utf8"))).toBe(antes);
  });
  it("explica que a stack do CRM precisa iniciar primeiro", () => {
    const { pasta, opts } = ambiente();
    writeFileSync(join(pasta, "sem-app"), "");
    const r = spawnSync(process.execPath, [script], opts);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("pnpm local:up");
  });
});
