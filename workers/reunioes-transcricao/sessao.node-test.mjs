import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { executarSessao } from "./sessao.mjs";

const turno = () => new Promise((resolve) => setImmediate(resolve));
function preparar(autorizado = true, revogarAoConectar = false) {
  const signal = new AbortController(),
    adapters = [],
    streams = [];
  const salas = [];
  let sequencia = 0,
    soltarAntiga;
  const fimAntiga = new Promise((resolve) => {
    soltarAntiga = resolve;
  });
  const pub = {
    sid: "microfone",
    source: "mic",
    kind: "audio",
    muted: false,
    subscribed: false,
    track: null,
    setSubscribed(valor) {
      if (this.subscribed === valor) return;
      this.subscribed = valor;
      if (valor) {
        this.track = { id: ++sequencia, kind: "audio" };
        salas[0].emit("subscribed", this.track, this, participante);
      }
    },
  };
  const participante = { identity: "pessoa", trackPublications: new Map([[pub.sid, pub]]) };
  class Room extends EventEmitter {
    remoteParticipants = new Map([["pessoa", participante]]);
    constructor() {
      super();
      salas.push(this);
    }
    async connect() {
      this.emit("published", pub, participante);
    }
    async disconnect() {}
  }
  class AudioStream extends ReadableStream {
    constructor(track) {
      let controller;
      super({
        start(c) {
          controller = c;
        },
      });
      streams.push({ track, controller });
    }
  }
  const rtc = {
    Room,
    AudioStream,
    RoomEvent: {
      TrackPublished: "published",
      TrackMuted: "muted",
      TrackUnmuted: "unmuted",
      TrackSubscribed: "subscribed",
      TrackUnsubscribed: "unsubscribed",
      Disconnected: "disconnected",
    },
    TrackKind: { KIND_AUDIO: "audio" },
    TrackSource: { SOURCE_MICROPHONE: "mic" },
  };
  let pulsos = 0;
  const api = async (evento) =>
    evento.acao === "pulso"
      ? {
          continuar: !(revogarAoConectar && ++pulsos > 1),
          participantes: autorizado ? ["pessoa"] : [],
        }
      : { ok: true };
  const abrir = async () => {
    const indice = adapters.length;
    const adapter = {
      audios: 0,
      fechada: false,
      audio() {
        this.audios++;
      },
      async fechar() {
        this.fechada = true;
        if (indice === 0) await fimAntiga;
      },
    };
    adapters.push(adapter);
    return adapter;
  };
  const trabalho = executarSessao(
    {
      sessao_id: "sessao",
      concessao: "concessao",
      participantes: autorizado ? ["pessoa"] : [],
      stt: {},
    },
    { rtc, api, abrir, signal: signal.signal, log: () => {}, pulsoMs: 100000 },
  );
  return { trabalho, signal, pub, participante, adapters, streams, room: () => salas[0], soltarAntiga };
}
test("mic desligado e religado: fechamento atrasado da faixa antiga preserva a nova", async () => {
  const x = preparar();
  try {
    await turno();
    assert.equal(x.adapters.length, 1);
    assert.equal(x.streams.length, 1);
    const antiga = x.pub.track;
    x.pub.muted = true;
    x.room().emit("muted", x.pub, x.participante);
    x.pub.muted = false;
    x.room().emit("unmuted", x.pub, x.participante);
    await turno();
    // O unsubscribe da faixa antiga pode chegar depois do novo subscribe.
    x.room().emit("unsubscribed", antiga, x.pub, x.participante);
    x.soltarAntiga();
    await turno();
    assert.equal(x.adapters.length, 2);
    assert.equal(x.adapters[1].fechada, false);
    assert.equal(x.streams.length, 2);
    x.streams[1].controller.enqueue({ data: new Int16Array([1, 2]) });
    await turno();
    assert.equal(x.adapters[1].audios, 1);
  } finally {
    x.soltarAntiga();
    x.signal.abort();
    await x.trabalho;
  }
});
test("faixa sem autorização não abre stream nem envia áudio ao provedor", async () => {
  const x = preparar(false);
  try {
    await turno();
    assert.equal(x.pub.subscribed, false);
    assert.equal(x.adapters.length, 0);
    assert.equal(x.streams.length, 0);
  } finally {
    x.soltarAntiga();
    x.signal.abort();
    await x.trabalho;
  }
});

test("conexão lenta exige autorização nova antes de assinar microfones", async () => {
  const x = preparar(true, true);
  try {
    await x.trabalho;
    assert.equal(x.pub.subscribed, false);
    assert.equal(x.adapters.length, 0);
    assert.equal(x.streams.length, 0);
  } finally {
    x.soltarAntiga();
    x.signal.abort();
  }
});
