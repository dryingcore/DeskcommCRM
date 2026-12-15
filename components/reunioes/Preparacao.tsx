"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Microphone,
  MicrophoneSlash,
  VideoCamera,
  VideoCameraSlash,
  SpeakerHigh,
  ShieldCheck,
  ArrowRight,
} from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

export interface EscolhasMidia {
  microfone: boolean;
  camera: boolean;
  audioId: string;
  videoId: string;
}
export function Preparacao({
  titulo,
  convidado,
  pendente,
  erro,
  onEntrar,
}: {
  titulo: string;
  convidado: boolean;
  pendente: boolean;
  erro: string | null;
  onEntrar: (nome: string, escolhas: EscolhasMidia) => void;
}) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [nome, setNome] = useState("");
  const [escolhas, setEscolhas] = useState<EscolhasMidia>({
    microfone: false,
    camera: false,
    audioId: "",
    videoId: "",
  });
  const [dispositivos, setDispositivos] = useState<MediaDeviceInfo[]>([]);
  const [falha, setFalha] = useState<string | null>(null);
  const [nivel, setNivel] = useState(0);
  useEffect(() => {
    let ativo = true;
    let captura: MediaStream | null = null;
    let contexto: AudioContext | null = null;
    let frame = 0;
    const elemento = video.current;
    if ((escolhas.microfone || escolhas.camera) && !navigator.mediaDevices?.getUserMedia) {
      queueMicrotask(() => {
        if (ativo) setFalha(t("Use HTTPS ou localhost para acessar câmera e microfone."));
      });
    } else if (escolhas.microfone || escolhas.camera) {
      void navigator.mediaDevices
        ?.getUserMedia({
          audio: escolhas.microfone
            ? { deviceId: escolhas.audioId ? { exact: escolhas.audioId } : undefined }
            : false,
          video: escolhas.camera
            ? { deviceId: escolhas.videoId ? { exact: escolhas.videoId } : undefined }
            : false,
        })
        .then(async (media) => {
          if (!ativo) {
            media.getTracks().forEach((track) => track.stop());
            return;
          }
          captura = media;
          stream.current = media;
          if (elemento) elemento.srcObject = media;
          setFalha(null);
          if (media.getAudioTracks().length) {
            contexto = new AudioContext();
            const source = contexto.createMediaStreamSource(media);
            const analyser = contexto.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const samples = new Uint8Array(analyser.frequencyBinCount);
            const medir = () => {
              if (!ativo) return;
              analyser.getByteFrequencyData(samples);
              setNivel(
                Math.min(100, Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)),
              );
              frame = requestAnimationFrame(medir);
            };
            medir();
          }
          const lista = await navigator.mediaDevices.enumerateDevices();
          if (ativo) setDispositivos(lista);
        })
        .catch(() => {
          if (ativo)
            setFalha(
              t(
                "Não foi possível acessar o dispositivo. Confira a permissão do navegador ou entre com ele desligado.",
              ),
            );
        });
    } else {
      void navigator.mediaDevices?.enumerateDevices().then((lista) => {
        if (ativo) {
          setDispositivos(lista);
          setFalha(null);
          setNivel(0);
        }
      });
    }
    return () => {
      ativo = false;
      cancelAnimationFrame(frame);
      captura?.getTracks().forEach((track) => track.stop());
      if (stream.current === captura) stream.current = null;
      if (elemento) elemento.srcObject = null;
      void contexto?.close();
    };
  }, [escolhas, t]);
  const alterar = (tipo: "microfone" | "camera") => {
    setFalha(null);
    setEscolhas((e) => ({ ...e, [tipo]: !e[tipo] }));
  };
  const testarSom = () => {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const volume = context.createGain();
    volume.gain.value = 0.08;
    tone.connect(volume).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.3);
    tone.onended = () => void context.close();
  };
  return (
    <div className="grid w-full min-w-0 gap-6 p-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)] lg:items-start lg:p-6">
      <section
        aria-label={t("Prévia dos dispositivos")}
        className="min-w-0 overflow-hidden rounded-xl border bg-surface"
      >
        <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
          <h2 className="text-sm font-semibold">{t("Sua prévia")}</h2>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck size={16} aria-hidden />
            {t("Somente você pode ver")}
          </span>
        </div>
        <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-surface-elevated">
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            className={escolhas.camera ? "h-full w-full -scale-x-100 object-cover" : "hidden"}
          />
          {!escolhas.camera && (
            <div className="space-y-4 p-4 text-center text-muted-foreground">
              <div className="mx-auto flex size-16 items-center justify-center rounded-full border bg-surface">
                <VideoCameraSlash size={28} weight="duotone" aria-hidden />
              </div>
              <p className="text-sm">{t("Sua câmera está desligada")}</p>
            </div>
          )}
          <span className="absolute bottom-3 left-3 rounded-md border bg-surface px-3 py-1 text-xs text-muted-foreground">
            {t("Somente sua prévia")}
          </span>
        </div>
        <div className="flex flex-wrap justify-center gap-2 border-t p-4">
          <Button
            variant={escolhas.microfone ? "primary" : "secondary"}
            aria-pressed={escolhas.microfone}
            onClick={() => alterar("microfone")}
          >
            {escolhas.microfone ? <Microphone /> : <MicrophoneSlash />}
            {escolhas.microfone ? t("Microfone ligado") : t("Microfone desligado")}
          </Button>
          <Button
            variant={escolhas.camera ? "primary" : "secondary"}
            aria-pressed={escolhas.camera}
            onClick={() => alterar("camera")}
          >
            {escolhas.camera ? <VideoCamera /> : <VideoCameraSlash />}
            {escolhas.camera ? t("Câmera ligada") : t("Câmera desligada")}
          </Button>
        </div>
        {escolhas.microfone && (
          <div className="space-y-2 border-t px-5 py-4 text-xs text-muted-foreground">
            <Label>{t("Nível do microfone")}</Label>
            <meter
              min={0}
              max={100}
              value={nivel}
              className="w-full"
              aria-label={t("Nível do microfone")}
            />
          </div>
        )}
      </section>
      <div className="min-w-0 space-y-4">
        <section className="space-y-5 rounded-xl border bg-surface p-5 sm:p-6">
          <div className="space-y-2 border-b pb-5">
            <p className="text-xs font-medium text-accent">{t("Tudo pronto para entrar?")}</p>
            <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere]">{titulo}</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("Confira seus dispositivos. Você só será ouvido e visto depois de entrar.")}
            </p>
          </div>
          {convidado && (
            <div className="space-y-2">
              <Label htmlFor="nome-convidado">{t("Seu nome")}</Label>
              <Input
                id="nome-convidado"
                autoComplete="name"
                value={nome}
                maxLength={80}
                onChange={(e) => setNome(e.target.value)}
              />
            </div>
          )}
          <fieldset className="space-y-4">
            <legend className="mb-3 text-sm font-semibold">{t("Áudio e vídeo")}</legend>
            {(
              [
                ["audioinput", "audioId", t("Microfone")],
                ["videoinput", "videoId", t("Câmera")],
              ] as const
            ).map(([tipo, chave, label]) => (
              <div key={tipo} className="space-y-2">
                <Label htmlFor={tipo}>{label}</Label>
                <select
                  id={tipo}
                  className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  value={escolhas[chave]}
                  onChange={(e) => setEscolhas((s) => ({ ...s, [chave]: e.target.value }))}
                >
                  <option value="">{t("Padrão do dispositivo")}</option>
                  {dispositivos
                    .filter((d) => d.kind === tipo && d.deviceId)
                    .map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `${label} ${i + 1}`}
                      </option>
                    ))}
                </select>
              </div>
            ))}
            <Button
              variant="ghost"
              className="justify-start px-0 text-muted-foreground"
              onClick={testarSom}
            >
              <SpeakerHigh />
              {t("Testar alto-falante")}
            </Button>
          </fieldset>
          {(erro || falha) && (
            <p
              role="alert"
              className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-error"
            >
              {erro || falha}
            </p>
          )}
          <aside className="flex items-start gap-3 border-t pt-4">
            <ShieldCheck
              size={20}
              weight="duotone"
              className="mt-0.5 shrink-0 text-accent"
              aria-hidden
            />
            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold">{t("Transcrição e insights")}</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  "A transcrição e o apoio de IA iniciam automaticamente quando configurados. O áudio dos microfones é enviado ao provedor cloud e o texto fica no histórico; o CRM não guarda o áudio. Você verá o estado na reunião.",
                )}
              </p>
            </div>
          </aside>
          <Button
            size="lg"
            className="w-full"
            disabled={pendente || !!falha || (convidado && !nome.trim())}
            onClick={() => {
              onEntrar(nome.trim(), escolhas);
            }}
          >
            {pendente ? t("Entrando...") : t("Entrar na reunião")}
            <ArrowRight aria-hidden />
          </Button>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              "As mensagens do chat ficam no histórico desta reunião e podem ser lidas pelos participantes.",
            )}
          </p>
        </section>
      </div>
    </div>
  );
}
