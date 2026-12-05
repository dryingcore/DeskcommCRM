/** Provisiona somente o LiveKit local. Não imprime nem troca credenciais existentes. */
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
const arquivo = ".env.local";
if (!existsSync(arquivo)) throw new Error("Prepare primeiro o ambiente local com pnpm local:up.");
mkdirSync(".runtime/reunioes", { recursive: true, mode: 0o700 });
const yaml = ".runtime/reunioes/livekit.yaml";
const appId = execFileSync(
  "docker",
  ["compose", "-f", "docker-compose.local.yml", "--env-file", arquivo, "ps", "-q", "app"],
  { encoding: "utf8" },
).trim();
if (!appId) throw new Error("Inicie primeiro a stack local com pnpm local:up.");
const redesApp = JSON.parse(
  execFileSync("docker", ["inspect", "--format", "{{json .NetworkSettings.Networks}}", appId], {
    encoding: "utf8",
  }),
);
const rede = Object.keys(redesApp).find((nome) => nome.endsWith("_default"));
if (!rede) throw new Error("Não encontrei a rede padrão da stack local do CRM.");
if (!existsSync(yaml)) {
  const key = "local" + randomBytes(12).toString("hex"),
    secret = randomBytes(32).toString("hex");
  const original = readFileSync(arquivo, "utf8");
  if (/^REUNIOES_LIVEKIT_API_(KEY|SECRET)=.+/m.test(original))
    throw new Error(
      "Já há credenciais de reuniões. Preserve a conexão existente; este comando só cria uma instalação local nova.",
    );
  const envs = {
    REUNIOES_LIVEKIT_URL: "ws://localhost:7880",
    REUNIOES_LIVEKIT_SERVER_URL: "http://reunioes-livekit:7880",
    REUNIOES_LIVEKIT_API_KEY: key,
    REUNIOES_LIVEKIT_API_SECRET: secret,
  };
  let novo = original;
  for (const [nome, valor] of Object.entries(envs)) {
    novo = novo.replace(new RegExp(`^${nome}=.*$`, "gm"), "");
    novo += `\n${nome}=${valor}`;
  }
  writeFileSync(arquivo, novo + "\n", { mode: 0o600 });
  chmodSync(arquivo, 0o600);
  writeFileSync(
    yaml,
    `port: 7880\nbind_addresses: ["0.0.0.0"]\nrtc:\n  tcp_port: 7881\n  udp_port: 7882\n  node_ip: 127.0.0.1\n  use_external_ip: false\nkeys:\n  ${key}: ${secret}\nroom:\n  auto_create: false\nwebhook:\n  api_key: ${key}\n  urls: ["http://app:3000/api/v1/webhooks/reunioes"]\nlogging:\n  level: warn\n`,
    { mode: 0o600 },
  );
}
execFileSync(
  "docker",
  ["compose", "-p", "crm-reunioes", "-f", "docker-compose.reunioes.yml", "up", "-d"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      REUNIOES_LOCAL_UID: String(process.getuid()),
      REUNIOES_LOCAL_GID: String(process.getgid()),
    },
  },
);
const midiaId = execFileSync(
  "docker",
  ["compose", "-p", "crm-reunioes", "-f", "docker-compose.reunioes.yml", "ps", "-q", "livekit"],
  { encoding: "utf8" },
).trim();
const redesMidia = JSON.parse(
  execFileSync("docker", ["inspect", "--format", "{{json .NetworkSettings.Networks}}", midiaId], {
    encoding: "utf8",
  }),
);
if (!redesMidia[rede])
  execFileSync("docker", ["network", "connect", "--alias", "reunioes-livekit", rede, midiaId], {
    stdio: "inherit",
  });
// HTTP interno usa a rede do CRM; as portas públicas continuam em loopback.
const ambiente = readFileSync(arquivo, "utf8");
writeFileSync(
  arquivo,
  ambiente.replace(
    /^REUNIOES_LIVEKIT_SERVER_URL=.*$/m,
    "REUNIOES_LIVEKIT_SERVER_URL=http://reunioes-livekit:7880",
  ),
  { mode: 0o600 },
);
const configuracao = readFileSync(yaml, "utf8");
const atualizada = configuracao.replace(
  "http://host.docker.internal:3000/api/v1/webhooks/reunioes",
  "http://app:3000/api/v1/webhooks/reunioes",
);
if (atualizada !== configuracao) {
  writeFileSync(yaml, atualizada, { mode: 0o600 });
  execFileSync("docker", ["restart", midiaId], { stdio: "inherit" });
}
console.info(
  "LiveKit local preparado. Recrie o app local para carregar as variáveis, instale Reuniões em Administração › Módulos e ative na tela Reuniões › Configurar. Abra http://localhost:3000 para usar câmera e microfone.",
);
