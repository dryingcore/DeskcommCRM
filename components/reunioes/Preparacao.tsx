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
    <div className="mx-auto grid w-full max-w-5xl gap-6 p-4 py-8 lg:grid-cols-[1.3fr_1fr] lg:p-8">
      <div className="space-y-4">
        <p className="rounded-lg border bg-surface-elevated p-3 text-sm text-muted-foreground">
          {t(
            "A transcrição e o apoio de IA iniciam automaticamente quando configurados. O áudio dos microfones é enviado ao provedor cloud e o texto fica no histórico; o CRM não guarda o áudio. Você verá o estado na reunião.",
          )}
        </p>
        <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg border bg-surface-elevated">
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            className={escolhas.camera ? "h-full w-full -scale-x-100 object-cover" : "hidden"}
          />
          {!escolhas.camera && (
            <div className="space-y-3 text-center text-muted-foreground">
              <VideoCameraSlash size={36} className="mx-auto" aria-hidden />
              <p>{t("Sua câmera está desligada")}</p>
            </div>
          )}
          <span className="absolute bottom-3 left-3 rounded-sm bg-background/90 px-3 py-1 text-sm">
            {t("Somente sua prévia")}
          </span>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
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
          <div className="space-y-1">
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
      </div>
      <div className="flex flex-col justify-center gap-5">
        <div>
          <p className="mb-2 text-sm text-muted-foreground">{t("Tudo pronto para entrar?")}</p>
          <h1 className="text-2xl font-bold tracking-tight">{titulo}</h1>
          <p className="mt-3 text-sm text-muted-foreground">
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
              className="min-h-11 w-full rounded-sm border bg-background px-3 text-sm"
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
        <Button variant="ghost" onClick={testarSom}>
          <SpeakerHigh />
          {t("Testar alto-falante")}
        </Button>
        {(erro || falha) && (
          <p
            role="alert"
            className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-error"
          >
            {erro || falha}
          </p>
        )}
        <Button
          size="lg"
          disabled={pendente || !!falha || (convidado && !nome.trim())}
          onClick={() => {
            onEntrar(nome.trim(), escolhas);
          }}
        >
          {pendente ? t("Entrando...") : t("Entrar na reunião")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t(
            "As mensagens do chat ficam no histórico desta reunião e podem ser lidas pelos participantes.",
          )}
        </p>
      </div>
    </div>
  );
}
