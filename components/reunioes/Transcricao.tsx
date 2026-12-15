"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Waveform, Pause, Play, Brain, Info } from "@/lib/ui/icons";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { juntarTrechos, type RetratoTranscricao } from "@/lib/reunioes/transcricao/contratos";
import { chamar } from "./api";

const ESTADOS = {
  aguardando: "Aguardando serviço de transcrição",
  ativa: "Transcrição ativa",
  parando: "Pausando transcrição",
  pausada: "Transcrição pausada",
  concluida: "Transcrição concluída",
  falhou: "Transcrição interrompida",
} as const;
const ERROS: Record<string, string> = {
  credencial_recusada: "Confira a chave e as permissões do provedor em Configurar reuniões.",
  servico_ausente:
    "O serviço de transcrição não respondeu. Peça a quem administra a instalação para verificar o serviço e tente iniciar novamente.",
  limite_participantes:
    "O limite de 16 microfones para transcrição foi atingido. Reduza os microfones e inicie novamente.",
  limite_duracao:
    "A sessão de transcrição atingiu seis horas. Inicie uma nova sessão para continuar.",
  limite_provedor:
    "O provedor atingiu um limite da conta. Confira o saldo e os limites antes de iniciar novamente.",
};
export function useTranscricao(base: string, aoVivo = true) {
  const [dados, setDados] = useState<RetratoTranscricao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const atual = useRef<RetratoTranscricao | null>(null);
  const t = useT();
  const carregar = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const ultimo = atual.current?.trechos.at(-1)?.id;
        const d = await chamar<RetratoTranscricao>(
          base,
          "/transcricao" + (ultimo ? `?depois=${ultimo}` : ""),
          undefined,
          signal,
        );
        if (signal?.aborted) return;
        const anterior = atual.current;
        const unido = {
          ...d,
          trechos: juntarTrechos(anterior?.trechos ?? [], d.trechos),
          tem_anteriores: anterior?.tem_anteriores ?? d.tem_anteriores,
        };
        atual.current = unido;
        setDados(unido);
        setErro(null);
      } catch (e) {
        if (!signal?.aborted)
          setErro(e instanceof Error ? e.message : t("Não foi possível carregar a transcrição."));
      }
    },
    [base, t],
  );
  useEffect(() => {
    const a = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    atual.current = null;
    const rodar = async () => {
      await carregar(a.signal);
      if (aoVivo && !a.signal.aborted) timer = setTimeout(() => void rodar(), 2000);
    };
    void rodar();
    return () => {
      a.abort();
      clearTimeout(timer);
    };
  }, [carregar, aoVivo]);
  const executar = async (fn: () => Promise<void>) => {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      await fn();
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."));
    } finally {
      setOcupado(false);
    }
  };
  const controlar = (acao: "iniciar" | "pausar") =>
    executar(async () => {
      await chamar(base, "/transcricao", { acao });
      await carregar();
    });
  const anteriores = () =>
    executar(async () => {
      const primeiro = atual.current?.trechos[0]?.id;
      if (!primeiro) return;
      const d = await chamar<RetratoTranscricao>(base, `/transcricao?antes=${primeiro}`);
      const novo = {
        ...atual.current!,
        trechos: juntarTrechos(d.trechos, atual.current?.trechos ?? []),
        tem_anteriores: d.tem_anteriores,
      };
      atual.current = novo;
      setDados(novo);
    });
  return { dados, erro, ocupado, controlar, anteriores, recarregar: () => carregar() };
}
type Estado = ReturnType<typeof useTranscricao>;
export function SinalTranscricao({ estado }: { estado: Estado }) {
  const t = useT(),
    sessao = estado.dados?.sessoes[0];
  if (estado.erro)
    return (
      <p role="status" className="text-xs text-error">
        {t("Estado da transcrição indisponível. Abra o painel para tentar novamente.")}
      </p>
    );
  if (!sessao)
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t(
          !estado.dados
            ? "Preparando transcrição…"
            : !estado.dados.habilitada
              ? "Transcrição desativada pela empresa"
              : !estado.dados.configurado
                ? "Transcrição aguarda configuração do provedor"
                : "Transcrição pronta para iniciar",
        )}
      </p>
    );
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {t(ESTADOS[sessao.estado])}
      {sessao.estado === "ativa"
        ? ` · ${t("Seu microfone é enviado ao provedor cloud e o texto fica no histórico.")}`
        : ""}
    </p>
  );
}
export function PainelTranscricao({
  estado,
  historico = false,
  onAnalisar,
}: {
  estado: Estado;
  historico?: boolean;
  onAnalisar?: (id: string) => void;
}) {
  const t = useT();
  const { dados, erro, ocupado } = estado;
  const [confirmar, setConfirmar] = useState(false);
  const sessao = dados?.sessoes[0],
    ativa = sessao && ["aguardando", "ativa", "parando"].includes(sessao.estado);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <div className="shrink-0 space-y-3 border-b p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <Waveform size={18} weight="duotone" className="text-accent" aria-hidden />
            {t(historico ? "Registro da conversa" : "Acompanhe a conversa")}
          </span>
          {sessao && (
            <Badge
              variant={
                sessao.estado === "ativa"
                  ? "success"
                  : sessao.estado === "falhou"
                    ? "error"
                    : "neutral"
              }
            >
              {t(ESTADOS[sessao.estado])}
            </Badge>
          )}
        </div>
        {!historico && !sessao && <SinalTranscricao estado={estado} />}
        {!historico && sessao?.estado === "ativa" && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Seu microfone é enviado ao provedor cloud e o texto fica no histórico.")}
          </p>
        )}
        {sessao?.erro_codigo && (
          <p role="alert" className="text-error">
            {t(
              ERROS[sessao.erro_codigo] ??
                "A transcrição parou. Confira o serviço e tente iniciar novamente. O texto já salvo continua disponível.",
            )}
          </p>
        )}
        {!historico &&
          dados?.pode_controlar &&
          (ativa ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={ocupado || sessao.estado === "parando"}
              onClick={() => void estado.controlar("pausar")}
            >
              <Pause aria-hidden />
              {t("Pausar transcrição")}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={ocupado || !dados.habilitada || !dados.configurado}
              onClick={() => setConfirmar(true)}
            >
              <Play aria-hidden />
              {t("Iniciar transcrição")}
            </Button>
          ))}
        {!historico && dados && !ativa && (!dados.habilitada || !dados.configurado) && (
          <p className="text-xs text-muted-foreground">
            {t(
              "Quem administra a empresa pode conectar o provedor e ativar a transcrição em Configurar reuniões.",
            )}
          </p>
        )}
        {erro && (
          <div role="alert">
            <p className="text-error">{erro}</p>
            <Button variant="ghost" onClick={() => void estado.recarregar()}>
              {t("Tentar novamente")}
            </Button>
          </div>
        )}
      </div>
      <ScrollArea
        className="min-h-0 flex-1 bg-surface-elevated/40"
        aria-label={t("Texto da transcrição")}
      >
        <div className="space-y-4 p-4">
          {dados?.tem_anteriores && (
            <Button variant="ghost" disabled={ocupado} onClick={() => void estado.anteriores()}>
              {t("Carregar falas anteriores")}
            </Button>
          )}
          {!dados && !erro && <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>}
          {dados?.trechos.length === 0 && (
            <div className="space-y-3 rounded-xl border border-dashed bg-surface px-5 py-8 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Waveform size={24} weight="duotone" aria-hidden />
              </div>
              <h3 className="text-sm font-semibold">
                {t(historico ? "Nenhuma fala registrada" : "Cada fala, no seu lugar")}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("As falas aparecerão aqui quando a transcrição estiver ativa.")}
              </p>
            </div>
          )}
          <ol className="space-y-4">
            {dados?.trechos.map((f) => (
              <li key={f.id} className="flex min-w-0 gap-2.5 text-sm">
                <span
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-foreground"
                  aria-hidden
                >
                  {f.nome
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((parte) => parte[0])
                    .join("")
                    .toLocaleUpperCase()}
                </span>
                <div className="min-w-0 flex-1 space-y-2 rounded-lg border bg-surface p-3">
                  <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs">
                    <span className="font-semibold [overflow-wrap:anywhere]">{f.nome}</span>
                    <time className="text-muted-foreground tabular-nums" dateTime={f.inicio_em}>
                      {new Date(f.inicio_em).toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </time>
                  </div>
                  <p className="leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {f.texto ?? t("Texto removido")}
                  </p>
                  {onAnalisar && f.texto && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs text-muted-foreground"
                      onClick={() => onAnalisar(f.id)}
                    >
                      <Brain size={14} aria-hidden />
                      {t("Analisar nos insights")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <div aria-live="off" className="space-y-2 text-sm text-muted-foreground">
            {dados?.parciais.map((f) => (
              <div
                key={f.participante_id}
                className="space-y-2 rounded-lg border border-dashed bg-surface p-3"
              >
                <p className="flex items-center gap-2 text-xs font-medium [overflow-wrap:anywhere]">
                  <Waveform size={14} className="shrink-0 text-accent" aria-hidden />
                  {f.nome}
                </p>
                <p className="text-sm leading-relaxed [overflow-wrap:anywhere] italic">
                  {f.texto}…
                </p>
              </div>
            ))}
          </div>
        </div>
      </ScrollArea>
      <p className="flex shrink-0 items-start gap-2 border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        <Info size={15} className="mt-0.5 shrink-0" aria-hidden />
        {t("A transcrição pode conter erros. Confira informações importantes com quem falou.")}
      </p>
      <Dialog open={confirmar} onOpenChange={setConfirmar}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Iniciar transcrição")}</DialogTitle>
            <DialogDescription>
              {t(
                "O áudio dos microfones será enviado ao provedor cloud conectado. O texto ficará no histórico desta reunião e poderá ser consultado pelos participantes autorizados, conforme a retenção da empresa. Não guardamos o áudio. Avise os participantes antes de continuar.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmar(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              disabled={ocupado}
              onClick={() => {
                setConfirmar(false);
                void estado.controlar("iniciar");
              }}
            >
              {t("Iniciar transcrição")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
export function HistoricoTranscricao({ base }: { base: string }) {
  const t = useT();
  const estado = useTranscricao(base, false);
  return (
    <section className="flex h-80 flex-col rounded-lg border">
      <h3 className="border-b p-3 font-semibold">{t("Transcrição")}</h3>
      <PainelTranscricao estado={estado} historico />
    </section>
  );
}
