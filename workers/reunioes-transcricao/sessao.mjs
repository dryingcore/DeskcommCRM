import { randomUUID } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import { abrirStt } from "./provedores.mjs";

export async function executarSessao(
  job,
  { rtc, WebSocket, api, signal, log, abrir = abrirStt, pulsoMs = 2000 },
) {
  const { Room, RoomEvent, AudioStream, TrackKind, TrackSource } = rtc;
  const room = new Room(),
    faixas = new Map();
  let permitidos = new Set(job.participantes),
    conectado = false,
    parado = false,
    erro,
    pendentes = Promise.resolve(),
    tamanho = 0;
  let liberar;
  const terminou = new Promise((resolve) => {
    liberar = resolve;
  });
  const falhar = (codigo) => {
    if (!parado) {
      erro = codigo;
      parado = true;
      liberar();
    }
  };
  const comando = (acao) => ({ acao, sessao_id: job.sessao_id, concessao: job.concessao });
  function enviar(participante, fluxo, r) {
    if (!permitidos.has(participante)) return;
    if (tamanho >= 64) {
      falhar("persistencia_indisponivel");
      return;
    }
    tamanho++;
    pendentes = pendentes
      .then(async () => {
        if (!permitidos.has(participante)) return;
        // Finais são idempotentes: uma repetição não duplica a fala.
        for (let tentativa = 0; tentativa < 2; tentativa++) {
          try {
            await api({
              ...comando("trecho"),
              fluxo_id: fluxo,
              participante_id: participante,
              ...r,
            });
            return;
          } catch {
            if (!r.final || tentativa === 1) {
              falhar("persistencia_indisponivel");
              return;
            }
          }
        }
      })
      .finally(() => {
        tamanho--;
      });
  }
  async function remover(sid, flush = false, esperada) {
    const f = faixas.get(sid);
    if (!f || (esperada && f !== esperada)) return;
    faixas.delete(sid);
    f.cancelado = true;
    f.publicacao.setSubscribed(false);
    if (f.reader) await f.reader.cancel().catch(() => {});
    await f.adapter?.fechar(flush);
  }
  async function ouvir(track, pub, p) {
    if (
      parado ||
      !conectado ||
      !permitidos.has(p.identity) ||
      pub.source !== TrackSource.SOURCE_MICROPHONE ||
      track.kind !== TrackKind.KIND_AUDIO ||
      faixas.has(pub.sid)
    )
      return;
    if (faixas.size >= 16) {
      falhar("limite_participantes");
      return;
    }
    const f = {
      cancelado: false,
      track,
      publicacao: pub,
      participante: p.identity,
      adapter: null,
      reader: null,
    };
    faixas.set(pub.sid, f);
    const fluxo = randomUUID();
    let parcialEm = 0;
    try {
      const adapter = await abrir(job.stt, {
        WebSocket,
        falhar,
        trecho: (r) => {
          if (!permitidos.has(p.identity)) return;
          if (!r.final && (parado || Date.now() - parcialEm < 750 || tamanho > 0)) return;
          if (!r.final) parcialEm = Date.now();
          enviar(p.identity, fluxo, r);
        },
      });
      f.adapter = adapter;
      if (parado || f.cancelado) {
        await adapter.fechar(false);
        return;
      }
      const stream = new AudioStream(track, { sampleRate: 16000, numChannels: 1, frameSizeMs: 20 });
      f.reader = stream.getReader();
      while (!parado && !f.cancelado && permitidos.has(p.identity)) {
        const { done, value } = await f.reader.read();
        if (done) break;
        if (!parado && !f.cancelado && permitidos.has(p.identity)) adapter.audio(value);
      }
    } catch {
      if (!parado && !f.cancelado) falhar("provedor_indisponivel");
    } finally {
      await remover(pub.sid, !erro, f);
    }
  }
  function assinar(pub, p) {
    if (
      !parado &&
      conectado &&
      permitidos.has(p.identity) &&
      pub.source === TrackSource.SOURCE_MICROPHONE &&
      pub.kind === TrackKind.KIND_AUDIO &&
      !pub.muted
    )
      pub.setSubscribed(true);
  }
  room.on(RoomEvent.TrackPublished, assinar);
  room.on(RoomEvent.TrackMuted, (pub) => {
    void remover(pub.sid, true);
  });
  room.on(RoomEvent.TrackUnmuted, assinar);
  room.on(RoomEvent.TrackSubscribed, (track, pub, p) => {
    void ouvir(track, pub, p);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track, pub) => {
    const f = faixas.get(pub.sid);
    if (f?.track === track) void remover(pub.sid, false, f);
  });
  room.on(RoomEvent.Disconnected, () => falhar("conexao_perdida"));
  const abortar = () => {
    parado = true;
    liberar();
  };
  signal.addEventListener("abort", abortar, { once: true });
  let pulso;
  try {
    const primeiro = await api(comando("pulso"));
    if (!primeiro.continuar) return;
    permitidos = new Set(primeiro.participantes);
    await room.connect(job.url, job.token, { autoSubscribe: false, dynacast: true });
    // A conexão pode demorar mais que a concessão inicial; só então assina áudio.
    const conectadoAgora = await api(comando("pulso"));
    if (!conectadoAgora.continuar || parado) return;
    permitidos = new Set(conectadoAgora.participantes);
    conectado = true;
    for (const p of room.remoteParticipants.values())
      for (const pub of p.trackPublications.values()) assinar(pub, p);
    let pulsando = false;
    pulso = setInterval(async () => {
      if (pulsando || parado) return;
      pulsando = true;
      try {
        const d = await api(comando("pulso"));
        if (!d.continuar) {
          abortar();
          return;
        }
        permitidos = new Set(d.participantes);
        for (const [sid, f] of faixas) if (!permitidos.has(f.participante)) void remover(sid);
        for (const p of room.remoteParticipants.values())
          for (const pub of p.trackPublications.values()) assinar(pub, p);
      } catch {
        falhar("persistencia_indisponivel");
      } finally {
        pulsando = false;
      }
    }, pulsoMs);
    await terminou;
  } catch {
    erro ??= "conexao_perdida";
  } finally {
    parado = true;
    clearInterval(pulso);
    // Interrompe áudio antes de aguardar o último resultado ou a persistência.
    await Promise.allSettled(
      [...faixas.keys()].map((sid) => remover(sid, !erro && !signal.aborted)),
    );
    await Promise.race([pendentes, esperar(4000)]);
    await room.disconnect().catch(() => {});
    signal.removeEventListener("abort", abortar);
    await api(
      { ...comando("finalizar"), ...(erro ? { erro } : {}) },
      AbortSignal.timeout(3500),
    ).catch(() => log("finalizacao_pendente"));
    log(erro || "sessao_encerrada");
  }
}
