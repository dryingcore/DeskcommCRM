"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  isTrackReference,
  RoomAudioRenderer,
  useConnectionState,
  useAudioPlayback,
  useIsSpeaking,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
  VideoTrack,
} from "@livekit/components-react";
import type { TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { ConnectionState, RoomEvent, Track, type RemoteParticipant } from "livekit-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PortalScope } from "@/components/ui/portal-container";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import {
  ArrowsOutSimple,
  ChatsCircle,
  Gear,
  DotsThree,
  SpeakerHigh,
  Microphone,
  MicrophoneSlash,
  MonitorArrowUp,
  PaperPlaneTilt,
  PushPin,
  SignOut,
  Smiley,
  Users,
  VideoCamera,
  VideoCameraSlash,
  X,
} from "@/lib/ui/icons";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import { randomId } from "@/lib/random-id";
import { cn } from "@/lib/utils";
import {
  juntarMensagens,
  lerReacao,
  REACOES,
  type Mensagem,
  type RetratoReuniao,
} from "@/lib/reunioes/contratos";
import { chamar } from "./api";
import { useTranscricao, PainelTranscricao, SinalTranscricao } from "./Transcricao";
import { useApoioAutomatico } from "./ApoioAutomatico";
import { PainelInsights, useInsights } from "./Insights";
import { EmojiReuniao } from "./EmojiReuniao";
import { indisponibilidadeDaTela, mensagemDeErroDaTela } from "@/lib/reunioes/midia-browser";

interface ReacaoVisivel {
  id: string;
  nome: string;
  emoji: string;
}
function QuadroVideo({
  referencia,
  mao,
  fixado,
  onFixar,
}: {
  referencia: TrackReferenceOrPlaceholder;
  mao: boolean;
  fixado: boolean;
  onFixar: () => void;
}) {
  const t = useT();
  const p = referencia.participant;
  const falando = useIsSpeaking(p);
  const tela = referencia.source === Track.Source.ScreenShare;
  const mostra =
    isTrackReference(referencia) &&
    !referencia.publication.isMuted &&
    !!referencia.publication.track;
  return (
    <article
      className={cn(
        "group relative flex min-h-32 items-center justify-center overflow-hidden rounded-lg border bg-surface-elevated",
        mao && "border-accent ring-2 ring-accent/40",
        falando && "border-accent ring-2 ring-accent/40",
      )}
      aria-label={p.name || t("Participante")}
    >
      {mostra ? (
        <VideoTrack
          trackRef={referencia}
          className={cn(
            "absolute inset-0 h-full w-full",
            tela ? "object-contain" : "object-cover",
            p.isLocal && !tela && "-scale-x-100",
          )}
        />
      ) : (
        <div
          className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-soft text-2xl font-bold text-accent"
          aria-hidden
        >
          {(p.name || "?").slice(0, 2).toUpperCase()}
        </div>
      )}
      {mao && (
        <div className="absolute top-3 left-3 flex max-w-[calc(100%-4.5rem)] items-center gap-2 rounded-full border border-accent bg-background px-3 py-2 text-sm font-semibold shadow-sm">
          <EmojiReuniao emoji="✋" className="size-6" />
          <span className="truncate">{t("Mão levantada")}</span>
        </div>
      )}
      <Button
        variant="secondary"
        size="icon"
        className="absolute top-2 right-2"
        aria-label={fixado ? t("Desafixar participante") : t("Fixar participante")}
        aria-pressed={fixado}
        onClick={onFixar}
      >
        <PushPin />
      </Button>
      <div className="absolute right-2 bottom-2 left-2 flex min-w-0 items-center gap-2 rounded-sm bg-background/95 px-2 py-1 text-sm">
        <span className="min-w-0 flex-1 truncate">
          {p.name || t("Participante")}
          {p.isLocal ? ` · ${t("Você")}` : ""}
          {tela ? ` · ${t("Tela")}` : ""}
        </span>
        <span aria-label={p.isMicrophoneEnabled ? t("Microfone ligado") : t("Microfone desligado")}>
          {p.isMicrophoneEnabled ? <Microphone size={16} /> : <MicrophoneSlash size={16} />}
        </span>
      </div>
    </article>
  );
}
export function Chamada({
  titulo,
  base,
  convidado,
  participanteId,
  erroInicial,
  permitirInsights = false,
}: {
  titulo: string;
  base: string;
  convidado: boolean;
  participanteId: string;
  erroInicial: string | null;
  permitirInsights?: boolean;
}) {
  const t = useT();
  const room = useRoomContext();
  const conexao = useConnectionState();
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  const participantes = useParticipants().filter((p) => !p.identity.startsWith("stt-"));
  const transcricao = useTranscricao(base);
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  ).filter((r) => !r.participant.identity.startsWith("stt-"));
  const [painel, setPainel] = useState<"chat" | "pessoas" | "transcricao" | "insights" | null>(
    null,
  );
  const insights = useInsights(base, permitirInsights && !convidado && painel === "insights");
  const [retrato, setRetrato] = useState<RetratoReuniao | null>(null);
  const [temAnteriores, setTemAnteriores] = useState(false);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState(erroInicial);
  const [erroSincronia, setErroSincronia] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [naoLidas, setNaoLidas] = useState(0);
  const [fixado, setFixado] = useState<string | null>(null);
  const [conviteLink, setConviteLink] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  const [dispositivos, setDispositivos] = useState<MediaDeviceInfo[]>([]);
  const [carregandoDispositivos, setCarregandoDispositivos] = useState(false);
  const [erroDispositivos, setErroDispositivos] = useState(false);
  const leituraDispositivos = useRef(0);
  const [telaCheia, setTelaCheia] = useState(false);
  const [reacoes, setReacoes] = useState<ReacaoVisivel[]>([]);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mudou = () => setTelaCheia(document.fullscreenElement === container.current);
    document.addEventListener("fullscreenchange", mudou);
    return () => document.removeEventListener("fullscreenchange", mudou);
  }, []);
  const chatFim = useRef<HTMLDivElement>(null);
  const atualizar = useRef<() => Promise<void>>(async () => {});
  const ultimoId = useRef<string | undefined>(undefined);
  const painelAtual = useRef(painel);
  const identificador = useRef(randomId());
  const vivo = useRef(true);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const cooldown = useRef(new Map<string, number>());
  const leitorRolou = useRef(false);
  useEffect(() => {
    painelAtual.current = painel;
  }, [painel]);
  useEffect(() => {
    vivo.current = true;
    let rodando = false;
    const temporizadores = timers.current;
    const intervalos = cooldown.current;
    const abort = new AbortController();
    const ler = async () => {
      if (rodando || !vivo.current) return;
      rodando = true;
      try {
        const snapshot = await chamar<RetratoReuniao>(
          base,
          (convidado ? "/estado" : "") + (ultimoId.current ? `?depois=${ultimoId.current}` : ""),
          undefined,
          abort.signal,
        );
        if (!vivo.current) return;
        if (!ultimoId.current) setTemAnteriores(snapshot.tem_anteriores);
        setErroSincronia(null);
        setRetrato(snapshot);
        setMensagens((atuais) => juntarMensagens(atuais, snapshot.mensagens));
        if (ultimoId.current) {
          const recebidas = snapshot.mensagens.filter((m) => m.participante_id !== participanteId);
          if (painelAtual.current !== "chat") setNaoLidas((n) => n + recebidas.length);
        }
        const ultima = snapshot.mensagens.at(-1);
        if (ultima) ultimoId.current = ultima.id;
        if (
          snapshot.tem_anteriores &&
          snapshot.mensagens.length === 100 &&
          ultima &&
          ultima.id !== snapshot.mensagens[0]?.id
        ) {
          const timer = setTimeout(() => {
            temporizadores.delete(timer);
            void ler();
          }, 50);
          temporizadores.add(timer);
        }
        if (snapshot.reuniao.estado === "encerrada" || snapshot.reuniao.estado === "encerrando") {
          setErro(t("Esta reunião foi encerrada."));
          void room.disconnect();
        }
      } catch (e) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) void room.disconnect();
        if (!abort.signal.aborted && vivo.current)
          setErroSincronia(t("Não foi possível atualizar a reunião."));
      } finally {
        rodando = false;
      }
    };
    atualizar.current = ler;
    void ler();
    const poll = setInterval(() => void ler(), 5000);
    const sinais = (
      _bytes: Uint8Array,
      _autor: RemoteParticipant | undefined,
      _kind: unknown,
      topic?: string,
    ) => {
      if (topic === "crm.reunioes.sync") void ler();
    };
    // O SDK conserva as tracks na reconexão. A autoridade do CRM é revalidada
    // sem remontar a sala nem reaplicar as escolhas antigas de microfone/câmera.
    const revalidar = async () => {
      try {
        await chamar(
          base,
          "/entrar",
          convidado ? { nome: room.localParticipant.name || t("Participante") } : {},
          abort.signal,
        );
      } catch (e) {
        if (!abort.signal.aborted && vivo.current) {
          setErroSincronia(t("Não foi possível atualizar a reunião."));
          if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status))
            void room.disconnect();
        }
      }
    };
    room.on(RoomEvent.Reconnected, revalidar);
    room.on(RoomEvent.DataReceived, sinais);
    return () => {
      vivo.current = false;
      abort.abort();
      clearInterval(poll);
      room.off(RoomEvent.DataReceived, sinais);
      room.off(RoomEvent.Reconnected, revalidar);
      for (const timer of temporizadores) clearTimeout(timer);
      temporizadores.clear();
      intervalos.clear();
    };
  }, [base, convidado, participanteId, room, t]);
  useEffect(() => {
    if (painel === "chat" && !leitorRolou.current)
      chatFim.current?.scrollIntoView({ block: "nearest" });
  }, [mensagens, painel]);
  const avisar = async () => {
    await atualizar.current();
    if (room.state === ConnectionState.Connected)
      await localParticipant
        .publishData(new Uint8Array([1]), { reliable: true, topic: "crm.reunioes.sync" })
        .catch(() => {});
  };
  const operar = async (chave: string, funcao: () => Promise<void>) => {
    if (ocupado) return;
    setOcupado(chave);
    setErro(null);
    try {
      await funcao();
    } catch (e) {
      if (vivo.current)
        setErro(e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."));
    } finally {
      if (vivo.current) setOcupado(null);
    }
  };
  const minhaMao =
    retrato?.participantes.find((p) => p.id === participanteId)?.mao_levantada ?? false;
  const observarReacao = useCallback((emoji: string, id: string, nome: string) => {
    const agora = performance.now();
    if (agora - (cooldown.current.get(id) ?? -Infinity) < 1500) return;
    cooldown.current.set(id, agora);
    const evento = { id: randomId(), nome, emoji };
    setReacoes((r) => [...r.slice(-5), evento]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (vivo.current) setReacoes((r) => r.filter((x) => x.id !== evento.id));
    }, 3500);
    timers.current.add(timer);
  }, []);
  useEffect(() => {
    const receber = (
      bytes: Uint8Array,
      p: RemoteParticipant | undefined,
      _kind: unknown,
      topic?: string,
    ) => {
      if (topic !== "crm.reunioes.reacao" || !p) return;
      const emoji = lerReacao(bytes);
      if (emoji) observarReacao(emoji, p.identity, p.name || t("Participante"));
    };
    room.on(RoomEvent.DataReceived, receber);
    return () => {
      room.off(RoomEvent.DataReceived, receber);
    };
  }, [room, observarReacao, t]);
  const reagir = async (emoji: string) => {
    await localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ emoji })), {
      reliable: false,
      topic: "crm.reunioes.reacao",
    });
    observarReacao(emoji, localParticipant.identity, t("Você"));
  };
  const chaveTrack = (r: TrackReferenceOrPlaceholder) => `${r.participant.identity}:${r.source}`;
  const destaque =
    tracks.find((r) => chaveTrack(r) === fixado) ??
    tracks.find((r) => r.source === Track.Source.ScreenShare);
  const externos = new Set(retrato?.participantes.filter((p) => p.convidado).map((p) => p.id));
  const maos = new Set(retrato?.participantes.filter((p) => p.mao_levantada).map((p) => p.id));
  const maosVisiveis = participantes.filter((p) => maos.has(p.identity));
  const pessoasOrdenadas = [...participantes].sort(
    (a, b) => Number(maos.has(b.identity)) - Number(maos.has(a.identity)),
  );
  const dispositivosVisiveis = dispositivos.filter(
    (d) => d.deviceId && (d.kind !== "audiooutput" || "setSinkId" in HTMLMediaElement.prototype),
  );
  const carregarDispositivos = async () => {
    const leitura = ++leituraDispositivos.current;
    setCarregandoDispositivos(true);
    setErroDispositivos(false);
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error("indisponivel");
      const lista = await navigator.mediaDevices.enumerateDevices();
      if (vivo.current && leitura === leituraDispositivos.current) setDispositivos(lista);
    } catch {
      if (vivo.current && leitura === leituraDispositivos.current) setErroDispositivos(true);
    } finally {
      if (vivo.current && leitura === leituraDispositivos.current) setCarregandoDispositivos(false);
    }
  };
  const motivoTela =
    typeof window === "undefined"
      ? null
      : indisponibilidadeDaTela(
          window.isSecureContext,
          typeof navigator.mediaDevices?.getDisplayMedia === "function",
          t,
        );
  const enviar = async () => {
    const envio = texto.trim();
    if (!envio) return;
    await operar("mensagem", async () => {
      await chamar(base, "/mensagens", { texto: envio, chave: identificador.current });
      setTexto("");
      identificador.current = randomId();
      leitorRolou.current = false;
      await avisar();
    });
  };
  const sair = () => {
    void room.disconnect();
    // O callback de desconexão registra a saída uma única vez.
  };
  const anterior = async () => {
    const primeira = mensagens[0];
    if (!primeira) return;
    await operar("historico", async () => {
      const snapshot = await chamar<RetratoReuniao>(
        base,
        (convidado ? "/estado" : "") + `?antes=${primeira.id}`,
      );
      setMensagens((atuais) => juntarMensagens(atuais, snapshot.mensagens));
      setTemAnteriores(snapshot.tem_anteriores);
    });
  };
  const conectar = conexao === ConnectionState.Connected;
  const apoio = useApoioAutomatico(
    base,
    conectar && !convidado && permitirInsights && !!retrato?.pode_encerrar,
  );
  useEffect(() => {
    if (erroInicial) queueMicrotask(() => setErro(erroInicial));
  }, [erroInicial]);
  return (
    <PortalScope
      ref={container}
      data-reunioes-chamada
      className="relative flex h-[calc(100dvh-9rem)] min-h-80 flex-col overflow-hidden rounded-lg border bg-background text-foreground [&:fullscreen]:h-dvh [&:fullscreen]:rounded-none [&:fullscreen]:border-0"
    >
      <RoomAudioRenderer />
      {apoio.erro && (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3 text-sm"
        >
          <p className="min-w-0 flex-1">{apoio.erro}</p>
          <Button size="sm" variant="secondary" onClick={apoio.repetir}>
            {t("Tentar novamente")}
          </Button>
        </div>
      )}
      {conectar && !canPlayAudio && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b bg-accent-soft p-3 text-sm"
        >
          <p>{t("Ative o áudio para ouvir a reunião.")}</p>
          <Button onClick={() => void operar("ouvir", startAudio)}>
            <SpeakerHigh />
            {t("Ouvir reunião")}
          </Button>
        </div>
      )}
      <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{titulo}</h1>
          <p role="status" className="text-xs text-muted-foreground">
            {conexao === ConnectionState.Reconnecting
              ? t("Reconectando… seus dispositivos serão preservados.")
              : conectar
                ? `${participantes.length} · ${t("Na reunião")}`
                : t("Conectando à reunião…")}
          </p>
          <SinalTranscricao estado={transcricao} />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(telaCheia ? "Sair da tela cheia" : "Tela cheia")}
          aria-pressed={telaCheia}
          onClick={() =>
            void operar("tela-cheia", async () => {
              if (document.fullscreenElement === container.current) await document.exitFullscreen();
              else if (container.current?.requestFullscreen)
                await container.current.requestFullscreen();
              else throw new Error(t("Não foi possível abrir a tela cheia."));
            })
          }
        >
          <ArrowsOutSimple />
        </Button>
      </header>
      {maosVisiveis.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex shrink-0 items-center gap-3 border-b border-accent/40 bg-accent-soft px-4 py-2"
        >
          <EmojiReuniao emoji="✋" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold">
              {t("Mãos levantadas")} · {maosVisiveis.length}
            </p>
            <p className="truncate">
              {maosVisiveis.map((p) => p.name || t("Participante")).join(", ")}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setPainel("pessoas")}>
            {t("Ver participantes")}
          </Button>
        </div>
      )}
      {(erro || erroSincronia) && (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-3 border-b border-error/30 bg-error/10 px-4 py-2 text-sm text-error"
        >
          <p className="flex-1">{erro || erroSincronia}</p>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Fechar aviso")}
            onClick={() => setErro(null)}
          >
            <X />
          </Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col gap-3 p-3">
          {destaque ? (
            <>
              <div className="grid min-h-0 flex-1 grid-cols-1">
                <QuadroVideo
                  referencia={destaque}
                  mao={maos.has(destaque.participant.identity)}
                  fixado={chaveTrack(destaque) === fixado}
                  onFixar={() =>
                    setFixado(fixado === chaveTrack(destaque) ? null : chaveTrack(destaque))
                  }
                />
              </div>
              <div className="grid h-28 shrink-0 auto-cols-[10rem] grid-flow-col gap-2 overflow-x-auto">
                {tracks
                  .filter((r) => r !== destaque)
                  .map((r) => (
                    <QuadroVideo
                      key={chaveTrack(r)}
                      referencia={r}
                      mao={maos.has(r.participant.identity)}
                      fixado={false}
                      onFixar={() => setFixado(chaveTrack(r))}
                    />
                  ))}
              </div>
            </>
          ) : (
            <div
              className={cn(
                "grid min-h-0 flex-1 gap-3 overflow-y-auto",
                tracks.length <= 1
                  ? "grid-cols-1"
                  : tracks.length === 2
                    ? "grid-cols-1 sm:grid-cols-2"
                    : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3",
              )}
            >
              {tracks.map((r) => (
                <QuadroVideo
                  key={chaveTrack(r)}
                  referencia={r}
                  mao={maos.has(r.participant.identity)}
                  fixado={false}
                  onFixar={() => setFixado(chaveTrack(r))}
                />
              ))}
            </div>
          )}
          <div
            className="pointer-events-none absolute bottom-4 left-4 flex max-w-[calc(100%-2rem)] flex-col gap-2"
            aria-live="polite"
            aria-atomic="false"
          >
            {reacoes.map((r) => (
              <div
                key={r.id}
                role="img"
                aria-label={`${t("Reação de")} ${r.nome}: ${r.emoji}`}
                className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-2 shadow-sm"
              >
                <EmojiReuniao emoji={r.emoji} />
                <span className="truncate text-sm">{r.nome}</span>
              </div>
            ))}
          </div>
        </div>
        {painel && (
          <aside
            className={cn(
              "absolute inset-0 z-20 flex min-h-0 flex-col border-l bg-background sm:static sm:shrink-0",
              painel === "insights" ? "sm:w-[min(26rem,45vw)]" : "sm:w-80",
            )}
            aria-label={
              painel === "chat"
                ? t("Chat da reunião")
                : painel === "insights"
                  ? t("Insights")
                  : painel === "transcricao"
                    ? t("Transcrição")
                    : t("Participantes")
            }
          >
            <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
              <h2 className="font-semibold">
                {painel === "chat"
                  ? t("Chat da reunião")
                  : painel === "insights"
                    ? t("Insights")
                    : painel === "transcricao"
                      ? t("Transcrição")
                      : t("Participantes")}
              </h2>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("Fechar painel")}
                onClick={() => setPainel(null)}
              >
                <X />
              </Button>
            </div>
            {painel === "insights" && permitirInsights && !convidado ? (
              <PainelInsights
                key={base}
                estado={insights}
                base={base}
                falas={transcricao.dados?.trechos}
                transcricaoAtiva={transcricao.dados?.sessoes[0]?.estado === "ativa"}
                onAbrirTranscricao={() => setPainel("transcricao")}
              />
            ) : painel === "transcricao" ? (
              <PainelTranscricao
                estado={transcricao}
                onAnalisar={
                  permitirInsights && !convidado
                    ? (id) => {
                        setPainel("insights");
                        void insights.analisar(id);
                      }
                    : undefined
                }
              />
            ) : painel === "pessoas" ? (
              <ScrollArea className="min-h-0 flex-1">
                <ul className="space-y-2 p-3">
                  {pessoasOrdenadas.map((p) => (
                    <li
                      key={p.identity}
                      className={cn(
                        "flex items-center gap-3 rounded-md border p-3",
                        maos.has(p.identity)
                          ? "border-accent bg-accent-soft"
                          : "border-transparent bg-surface-elevated",
                      )}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
                        {(p.name || "?").slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {p.name || t("Participante")}
                          {p.isLocal ? ` · ${t("Você")}` : ""}
                          {externos.has(p.identity) ? ` · ${t("Convidado")}` : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {maos.has(p.identity)
                            ? t("Mão levantada")
                            : p.isMicrophoneEnabled
                              ? t("Microfone ligado")
                              : t("Microfone desligado")}
                        </p>
                      </div>
                      {maos.has(p.identity) && <EmojiReuniao emoji="✋" className="size-6" />}
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            ) : (
              <>
                <ScrollArea
                  className="min-h-0 flex-1"
                  onWheel={() => {
                    leitorRolou.current = true;
                  }}
                >
                  <div
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions"
                    className="space-y-3 p-3"
                  >
                    {temAnteriores && (
                      <Button
                        variant="ghost"
                        className="w-full"
                        onClick={() => void anterior()}
                        disabled={!!ocupado}
                      >
                        {t("Carregar mensagens anteriores")}
                      </Button>
                    )}
                    {mensagens.length === 0 && (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        {t("Comece a conversa. As mensagens ficam no histórico desta reunião.")}
                      </p>
                    )}
                    {mensagens.map((m) => (
                      <div
                        key={m.id}
                        className={cn(
                          "max-w-full space-y-1 rounded-lg p-3 text-sm",
                          m.participante_id === participanteId
                            ? "ml-4 bg-accent-soft"
                            : "mr-4 bg-surface-elevated",
                        )}
                      >
                        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                          <span className="min-w-0 truncate font-semibold">{m.nome}</span>
                          <time dateTime={m.criada_em}>
                            {new Date(m.criada_em).toLocaleTimeString(undefined, {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </time>
                        </div>
                        <p className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap">
                          {m.texto ?? t("Mensagem removida")}
                        </p>
                      </div>
                    ))}
                    <div ref={chatFim} />
                  </div>
                </ScrollArea>
                <form
                  className="flex shrink-0 gap-2 border-t p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void enviar();
                  }}
                >
                  <Label htmlFor="mensagem-reuniao" className="sr-only">
                    {t("Mensagem para todos")}
                  </Label>
                  <Input
                    id="mensagem-reuniao"
                    placeholder={t("Mensagem para todos")}
                    value={texto}
                    maxLength={4000}
                    onChange={(e) => {
                      setTexto(e.target.value);
                      identificador.current = randomId();
                    }}
                    disabled={!conectar || ocupado === "mensagem"}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    aria-label={t("Enviar mensagem")}
                    disabled={!texto.trim() || !conectar || !!ocupado}
                  >
                    <PaperPlaneTilt />
                  </Button>
                </form>
              </>
            )}
          </aside>
        )}
      </div>
      <footer className="z-30 flex shrink-0 flex-wrap items-center justify-center gap-2 border-t bg-background p-3">
        <Button
          variant={isMicrophoneEnabled ? "secondary" : "outline"}
          aria-pressed={isMicrophoneEnabled}
          disabled={!!ocupado || !conectar}
          onClick={() =>
            void operar("microfone", async () => {
              await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
            })
          }
        >
          {isMicrophoneEnabled ? <Microphone /> : <MicrophoneSlash />}
          <span className="hidden md:inline">
            {isMicrophoneEnabled ? t("Microfone ligado") : t("Microfone desligado")}
          </span>
          <span className="sr-only md:hidden">
            {isMicrophoneEnabled ? t("Microfone ligado") : t("Microfone desligado")}
          </span>
        </Button>
        <Button
          variant="secondary"
          aria-pressed={isCameraEnabled}
          disabled={!!ocupado || !conectar}
          onClick={() =>
            void operar("camera", async () => {
              await localParticipant.setCameraEnabled(!isCameraEnabled);
            })
          }
        >
          {isCameraEnabled ? <VideoCamera /> : <VideoCameraSlash />}
          <span className="hidden md:inline">
            {isCameraEnabled ? t("Câmera ligada") : t("Câmera desligada")}
          </span>
          <span className="sr-only md:hidden">
            {isCameraEnabled ? t("Câmera ligada") : t("Câmera desligada")}
          </span>
        </Button>
        <Button
          variant={isScreenShareEnabled ? "primary" : "secondary"}
          aria-pressed={isScreenShareEnabled}
          disabled={!!ocupado || !conectar || (!isScreenShareEnabled && !!motivoTela)}
          title={motivoTela || t("Compartilhar tela")}
          aria-describedby={motivoTela ? "tela-indisponivel" : undefined}
          aria-label={isScreenShareEnabled ? t("Parar compartilhamento") : t("Compartilhar tela")}
          onClick={() =>
            void operar("tela", async () => {
              try {
                // Sem consulta/await anterior à captura: preserva a ativação do clique.
                await localParticipant.setScreenShareEnabled(
                  !isScreenShareEnabled,
                  { audio: false },
                  { videoCodec: "vp8" },
                );
              } catch (e) {
                throw new Error(mensagemDeErroDaTela(e, t));
              }
            })
          }
        >
          <MonitorArrowUp />
          <span className="hidden xl:inline">
            {isScreenShareEnabled ? t("Parar compartilhamento") : t("Compartilhar tela")}
          </span>
          <span className="sr-only xl:hidden">
            {isScreenShareEnabled ? t("Parar compartilhamento") : t("Compartilhar tela")}
          </span>
        </Button>
        <Button
          variant={minhaMao ? "primary" : "secondary"}
          aria-pressed={minhaMao}
          disabled={!!ocupado || !conectar}
          onClick={() =>
            void operar("mao", async () => {
              await chamar(base, "/mao", { levantada: !minhaMao });
              await avisar();
            })
          }
        >
          <EmojiReuniao emoji="✋" className="size-5" />
          <span className={minhaMao ? "" : "sr-only md:not-sr-only"}>
            {minhaMao ? t("Abaixar a mão") : t("Levantar a mão")}
          </span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={t("Reações")} disabled={!conectar}>
              <Smiley />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="center"
            collisionPadding={12}
            className="grid min-w-0 grid-cols-3 gap-1 p-2"
            aria-label={t("Reações")}
          >
            {REACOES.map((emoji) => (
              <DropdownMenuItem
                key={emoji}
                onSelect={() => void operar("reacao", () => reagir(emoji))}
                aria-label={`${t("Reagir")} ${emoji}`}
                className="min-h-11 min-w-11 justify-center p-2"
              >
                <EmojiReuniao emoji={emoji} />
                <span className="sr-only">{t("Reagir")}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant={painel === "pessoas" ? "primary" : "secondary"}
          aria-pressed={painel === "pessoas"}
          onClick={() => setPainel((p) => (p === "pessoas" ? null : "pessoas"))}
        >
          <Users />
          <span className="sr-only">{t("Participantes")}</span>
          <span>{participantes.length}</span>
          {maosVisiveis.length > 0 && (
            <span
              className="rounded-full bg-accent-soft px-1 text-xs text-accent"
              aria-label={t("Mãos levantadas")}
            >
              {maosVisiveis.length}
            </span>
          )}
        </Button>
        {permitirInsights && !convidado && (
          <Button
            variant={painel === "insights" ? "primary" : "secondary"}
            aria-pressed={painel === "insights"}
            onClick={() => setPainel((p) => (p === "insights" ? null : "insights"))}
          >
            {t("Insights")}
          </Button>
        )}
        <Button
          variant={painel === "transcricao" ? "primary" : "secondary"}
          aria-pressed={painel === "transcricao"}
          onClick={() => setPainel((p) => (p === "transcricao" ? null : "transcricao"))}
        >
          {t("Transcrição")}
        </Button>
        <Button
          variant={painel === "chat" ? "primary" : "secondary"}
          aria-pressed={painel === "chat"}
          onClick={() => {
            setPainel((p) => (p === "chat" ? null : "chat"));
            setNaoLidas(0);
          }}
        >
          <ChatsCircle />
          <span className="sr-only">{t("Chat da reunião")}</span>
          {naoLidas > 0 && <span className="text-xs">{naoLidas}</span>}
        </Button>
        <DropdownMenu
          onOpenChange={(aberto) => {
            if (aberto) void carregarDispositivos();
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={t("Dispositivos")}>
              <Gear />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="end"
            collisionPadding={12}
            className="max-w-[calc(100vw-2rem)] min-w-64"
            aria-label={t("Dispositivos")}
          >
            {carregandoDispositivos ? (
              <DropdownMenuItem disabled>{t("Carregando dispositivos…")}</DropdownMenuItem>
            ) : erroDispositivos ? (
              <>
                <DropdownMenuItem disabled>
                  {t("Não foi possível listar os dispositivos.")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={(e) => {
                    e.preventDefault();
                    void carregarDispositivos();
                  }}
                >
                  {t("Tentar novamente")}
                </DropdownMenuItem>
              </>
            ) : dispositivosVisiveis.length === 0 ? (
              <DropdownMenuItem disabled>
                {t("Nenhum dispositivo disponível. Confira as permissões do navegador.")}
              </DropdownMenuItem>
            ) : (
              dispositivosVisiveis.map((d, i) => (
                <DropdownMenuItem
                  key={`${d.kind}:${d.deviceId}`}
                  disabled={!!ocupado}
                  className="whitespace-normal"
                  onSelect={() =>
                    void operar("dispositivo", async () => {
                      const mudou = await room.switchActiveDevice(
                        d.kind as "audioinput" | "videoinput" | "audiooutput",
                        d.deviceId,
                      );
                      if (mudou === false)
                        throw new Error(t("Não foi possível trocar o dispositivo."));
                    })
                  }
                >
                  {d.kind === "audioinput" ? (
                    <Microphone />
                  ) : d.kind === "audiooutput" ? (
                    <SpeakerHigh />
                  ) : (
                    <VideoCamera />
                  )}
                  {t(
                    d.kind === "audioinput"
                      ? "Microfone"
                      : d.kind === "videoinput"
                        ? "Câmera"
                        : "Saída de áudio",
                  )}
                  : {d.label || `${t("Dispositivo")} ${i + 1}`}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {retrato?.pode_encerrar && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" aria-label={t("Mais ações")}>
                <DotsThree />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" collisionPadding={12}>
              <DropdownMenuItem
                disabled={!!ocupado}
                onSelect={() =>
                  void operar("convite", async () => {
                    const c = await chamar<{ convite: string }>(base, "/convites", {});
                    setConviteLink(`${window.location.origin}/reunioes/convite/${c.convite}`);
                  })
                }
              >
                {t("Convidar")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setConfirmar(true)}>
                {t("Encerrar")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button variant="destructive" onClick={sair}>
          <SignOut />
          {t("Sair")}
        </Button>
        {motivoTela && (
          <p
            id="tela-indisponivel"
            role="status"
            className="basis-full text-center text-xs text-muted-foreground"
          >
            {motivoTela}
          </p>
        )}
      </footer>
      <Dialog
        open={!!conviteLink}
        onOpenChange={(aberto) => {
          if (!aberto) setConviteLink("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Convide para a reunião")}</DialogTitle>
            <DialogDescription>
              {t(
                "Quem receber este link poderá entrar enquanto o convite estiver válido. Ele expira em sete dias.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Input value={conviteLink} readOnly aria-label={t("Link do convite")} />
          {(erro || erroSincronia) && (
            <p role="alert" className="text-error">
              {erro}
            </p>
          )}
          <Button
            onClick={() =>
              void operar("copiar", async () => {
                if (!(await copyToClipboard(conviteLink)))
                  throw new Error(t("Selecione o link e copie manualmente."));
              })
            }
          >
            {t("Copiar link")}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmar} onOpenChange={setConfirmar}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Encerrar para todos?")}</DialogTitle>
            <DialogDescription>
              {t(
                "Todos serão desconectados. O chat continuará disponível no histórico da reunião.",
              )}
            </DialogDescription>
          </DialogHeader>
          {erro && (
            <p role="alert" className="text-sm text-error">
              {erro}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmar(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              variant="destructive"
              disabled={!!ocupado}
              onClick={() =>
                void operar("encerrar", async () => {
                  await chamar(base, "/encerrar", {});
                  sair();
                })
              }
            >
              {t("Encerrar reunião")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PortalScope>
  );
}
