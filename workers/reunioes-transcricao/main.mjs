import { createServer } from "node:http";
import { setTimeout as esperar } from "node:timers/promises";
import { Room, RoomEvent, AudioStream, TrackKind, TrackSource, dispose } from "@livekit/rtc-node";
import WebSocket from "ws";
import { executarSessao } from "./sessao.mjs";

const encerrar = new AbortController();
const segredo = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
const habilitado = process.env.REUNIOES_TRANSCRICAO_ENABLED === "true";
const endpoint = new URL(
  "/api/internal/reunioes-transcricao",
  process.env.REUNIOES_TRANSCRICAO_APP_URL || "http://app:3000",
);
if (
  habilitado &&
  (!segredo ||
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password)
)
  throw new Error("Configuração incompleta do serviço de transcrição.");
let saudavel = Date.now();
function log(codigo) {
  process.stdout.write(JSON.stringify({ servico: "transcricao", codigo }) + "\n");
}
async function api(dados, signal = encerrar.signal) {
  const resposta = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: `Bearer ${segredo}`, "Content-Type": "application/json" },
    body: JSON.stringify(dados),
    signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
  });
  if (!resposta.ok) {
    await resposta.body?.cancel();
    throw new Error("persistencia_indisponivel");
  }
  const body = await resposta.json();
  saudavel = Date.now();
  return body.data;
}

const health = createServer((_req, res) => {
  const ok = !habilitado || Date.now() - saudavel < 60000;
  res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok }));
});
health.listen(8788, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => encerrar.abort());
try {
  while (!encerrar.signal.aborted) {
    if (habilitado) {
      try {
        const { trabalho } = await api({ acao: "buscar" });
        if (trabalho)
          await executarSessao(trabalho, {
            rtc: { Room, RoomEvent, AudioStream, TrackKind, TrackSource },
            WebSocket,
            api,
            signal: encerrar.signal,
            log,
          });
      } catch {
        if (!encerrar.signal.aborted) log("conexao_crm_indisponivel");
      }
    }
    await esperar(2000, undefined, { signal: encerrar.signal }).catch(() => {});
  }
} finally {
  health.close();
  await dispose();
}
