"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Brain,
  Pause,
  Play,
  CircleNotch,
  Gear,
  ArrowLeft,
  ShieldCheck,
  PushPin,
  Copy,
  ChatCircle,
  FileText,
} from "@/lib/ui/icons";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";
import { randomId } from "@/lib/random-id";
import { chamar } from "./api";
import { assinarInsights } from "./insights-tempo-real";
import type {
  ConfiguracaoInsights,
  RetratoInsights,
  Insight,
} from "@/lib/reunioes/insights/contratos";
import { participanteAcompanhado } from "@/lib/reunioes/insights/contratos";
import type { TrechoTranscricao } from "@/lib/reunioes/transcricao/contratos";

export function useInsights(base: string, aberto: boolean) {
  const t = useT();
  const [retrato, setRetrato] = useState<{ base: string; dados: RetratoInsights } | null>(null),
    [erro, setErro] = useState<string | null>(null),
    [ocupado, setOcupado] = useState(false);
  const dados = retrato?.base === base ? retrato.dados : null;
  const ultimaLeitura = useRef<RetratoInsights | null>(null);
  const leituraAtual = useRef(0);
  const escrevendo = useRef(false);
  const relogio = useRef<{ recebida: number; idaVolta: number; servidor: number } | null>(null);
  const exibicoes = useRef({
    base,
    ids: new Set<string>(),
    pendentes: [] as Array<{
      insight_id: string;
      recebimento_ate_tela_ms: number;
      incerteza_ms: number;
    }>,
  });
  const timerExibicoes = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ler = useCallback(
    async (signal?: AbortSignal) => {
      const ordem = ++leituraAtual.current;
      const iniciada = performance.now();
      const d = await chamar<RetratoInsights>(base, "/insights", undefined, signal);
      if (ordem === leituraAtual.current && !signal?.aborted) {
        relogio.current = d.servidor_em
          ? {
              recebida: performance.now(),
              idaVolta: performance.now() - iniciada,
              servidor: Date.parse(d.servidor_em),
            }
          : null;
        ultimaLeitura.current = d;
        setRetrato({ base, dados: d });
        setErro(null);
      }
    },
    [base],
  );
  const registrarExibicao = useCallback(
    (insight: Insight) => {
      if (!insight.texto_recebido_em || !relogio.current || document.visibilityState === "hidden")
        return;
      if (exibicoes.current.base !== base)
        exibicoes.current = { base, ids: new Set(), pendentes: [] };
      if (exibicoes.current.ids.has(insight.id)) return;
      const clock = relogio.current;
      const minimo =
        clock.servidor - Date.parse(insight.texto_recebido_em) + performance.now() - clock.recebida;
      if (!Number.isFinite(minimo) || minimo < 0 || minimo > 86340000 || clock.idaVolta > 60000)
        return;
      exibicoes.current.ids.add(insight.id);
      exibicoes.current.pendentes.push({
        insight_id: insight.id,
        recebimento_ate_tela_ms: Math.round(minimo + clock.idaVolta / 2),
        incerteza_ms: Math.ceil(clock.idaVolta / 2),
      });
      if (timerExibicoes.current) return;
      timerExibicoes.current = setTimeout(() => {
        timerExibicoes.current = null;
        const medicoes = exibicoes.current.pendentes.splice(0, 50);
        if (medicoes.length)
          void chamar(base, "/insights", { acao: "medir_exibicoes", medicoes })
            .then(() => ler())
            .catch(() => {});
      }, 200);
    },
    [base, ler],
  );
  useEffect(
    () => () => {
      if (timerExibicoes.current) clearTimeout(timerExibicoes.current);
      timerExibicoes.current = null;
    },
    [base],
  );
  useEffect(() => {
    if (!aberto) return;
    let vivo = true,
      lendo = false,
      pendente = false,
      conectado = false;
    let timer: ReturnType<typeof setTimeout>;
    let req: AbortController | null = null;
    const tick = async () => {
      if (!vivo) return;
      if (lendo) {
        pendente = true;
        return;
      }
      clearTimeout(timer);
      if (document.visibilityState === "hidden") {
        timer = setTimeout(() => void tick(), 15000);
        return;
      }
      lendo = true;
      pendente = false;
      req = new AbortController();
      const prazo = setTimeout(() => req?.abort(), 10000);
      try {
        await ler(req.signal);
      } catch {
        if (vivo) setErro(t("Não foi possível carregar os insights. Tente novamente."));
      } finally {
        clearTimeout(prazo);
        lendo = false;
        const d = ultimaLeitura.current;
        const trabalhando =
          d?.trabalhos.some((j) => ["aguardando", "processando"].includes(j.estado)) ||
          d?.documentos.some((doc) => doc.estado === "aguardando");
        if (vivo)
          timer = setTimeout(
            () => void tick(),
            pendente ? 100 : trabalhando ? 1000 : conectado ? 15000 : 3000,
          );
      }
    };
    const atualizar = () => {
      if (!vivo) return;
      clearTimeout(timer);
      // Coalesce de notificações da mesma transação; nenhuma leitura em paralelo.
      if (lendo) pendente = true;
      else timer = setTimeout(() => void tick(), 100);
    };
    const limpar = assinarInsights(base, atualizar, (ativa) => {
      conectado = ativa;
      atualizar();
    });
    const visibilidade = () => {
      if (document.visibilityState === "visible") atualizar();
    };
    document.addEventListener("visibilitychange", visibilidade);
    void tick();
    return () => {
      vivo = false;
      req?.abort();
      clearTimeout(timer);
      limpar();
      document.removeEventListener("visibilitychange", visibilidade);
    };
  }, [aberto, base, ler, t]);
  const executar = async (fn: () => Promise<unknown>) => {
    if (escrevendo.current) return;
    escrevendo.current = true;
    setOcupado(true);
    setErro(null);
    try {
      await fn();
      await ler();
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."));
      return false;
    } finally {
      escrevendo.current = false;
      setOcupado(false);
    }
  };
  const acao = (body: unknown) => executar(() => chamar(base, "/insights", body));
  return {
    dados,
    erro,
    ocupado,
    executar,
    acao,
    registrarExibicao,
    analisar: (id: string) => acao({ acao: "analisar", trecho_id: id, chave: randomId() }),
    recarregar: () => executar(async () => {}),
  };
}
export type EstadoInsights = Omit<ReturnType<typeof useInsights>, "registrarExibicao"> &
  Partial<Pick<ReturnType<typeof useInsights>, "registrarExibicao">>;
export function PrepararInsights({
  base,
  historico = false,
}: {
  base: string;
  historico?: boolean;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const estado = useInsights(base, aberto);
  return (
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          {t(historico ? "Histórico de insights" : "Preparar insights")}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[80dvh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("Insights da reunião")}</DialogTitle>
          <DialogDescription>
            {t("Contexto e sugestões privados para a equipe autorizada.")}
          </DialogDescription>
        </DialogHeader>
        {aberto && (
          <PainelInsights
            key={base}
            estado={estado}
            base={base}
            historico={historico}
            iniciarNaPreparacao={!historico}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
const ERROS_CONFIGURACAO = new Set([
  "ia_sem_credencial",
  "modelo_nao_habilitado",
  "provedor_desconhecido",
]);
const ERROS: Record<string, string> = {
  acervo_alterado:
    "O acervo mudou durante a análise. Confira os materiais e analise o trecho novamente.",
  acervo_indisponivel:
    "O conhecimento do agente está indisponível. Confira o agente e seus materiais.",
  acervo_limite: "Confira o agente e selecione até vinte materiais no total.",
  ia_sem_credencial: "Conecte uma chave de IA para as tarefas da reunião e tente novamente.",
  modelo_nao_habilitado: "O modelo escolhido não está habilitado. Revise a IA da reunião.",
  provedor_desconhecido: "O provedor escolhido não está disponível. Revise a IA da reunião.",
  prazo_esgotado:
    "A análise demorou demais. Confira o serviço de processamento e analise o trecho novamente.",
  limite_reuniao: "O limite de análises desta reunião foi atingido.",
  orcamento_atingido: "O orçamento de IA foi atingido. Peça à gestão para conferir o limite.",
  analise_indisponivel:
    "A análise falhou. Confira o modelo, as credenciais e os materiais; depois analise o trecho novamente.",
  analise_interrompida:
    "A análise foi interrompida. Confira se os insights e a transcrição continuam ativos.",
};
function TemposInsight({ insight }: { insight: Insight }) {
  const t = useT();
  const motivos: Record<string, string> = {
    incerta: t("A IA de linguagem foi usada porque a classificação exigiu confirmação."),
    baixa_confianca: t(
      "A IA de linguagem confirmou a intenção porque a confiança do classificador ficou abaixo do corte.",
    ),
    referencia_ambigua: t(
      "A IA de linguagem confirmou o contexto porque o classificador sinalizou ambiguidade.",
    ),
    multiplas_oportunidades: t(
      "A IA de linguagem separou os pedidos porque o classificador sinalizou mais de uma oportunidade.",
    ),
    contexto_excedido: t("A fala exigiu mais contexto para ser analisada."),
    fala_extensa: t("A fala exigiu mais contexto para ser analisada."),
    consulta_web: t("A IA de linguagem preparou a consulta web autorizada."),
    faq_sem_correspondencia: t("Não havia resposta pronta adequada; a IA elaborou a sugestão."),
    faq_semantica_incerta: t(
      "Não foi possível confirmar a resposta pronta para esta pergunta; a IA elaborou a sugestão.",
    ),
    faq_conflitante: t(
      "Há respostas prontas conflitantes; a IA consultou os materiais para elaborar a sugestão.",
    ),
    faq_condicao_incompativel: t(
      "A resposta pronta não atende às condições da pergunta; a IA elaborou a sugestão.",
    ),
    faq_incompleta: t("A resposta pronta está incompleta; a IA elaborou a sugestão."),
    faq_marcada_incorreta: t(
      "A resposta pronta foi marcada incorreta nesta reunião; a IA elaborou a sugestão.",
    ),
    faq_indisponivel: t(
      "A consulta de respostas prontas falhou; a IA usou as evidências disponíveis.",
    ),
    indisponivel: t("O classificador rápido estava indisponível; a IA de linguagem assumiu."),
    timeout: t("O classificador rápido estava indisponível; a IA de linguagem assumiu."),
    disjuntor_aberto: t("O classificador rápido estava indisponível; a IA de linguagem assumiu."),
  };
  const motivo = motivos[insight.motivo_reserva ?? ""];
  const tempos = insight.tempos_oportunidade ?? insight.tempos;
  const valido = (valor: unknown): valor is number =>
    typeof valor === "number" && Number.isFinite(valor) && valor >= 0;
  const fila = tempos?.fila_ms;
  const processamento = tempos?.processamento_ms;
  const transcricao = valido(insight.transcricao_ms) ? insight.transcricao_ms : undefined;
  const total =
    valido(fila) && valido(processamento) ? fila + processamento + (transcricao ?? 0) : undefined;
  const rotuloTotal = valido(transcricao) ? t("Total") : t("Total sem transcrição");
  const rotuloTela = valido(transcricao) ? t("Até a tela") : t("Texto até a tela");
  const ateTela = valido(insight.recebimento_ate_tela_ms)
    ? insight.recebimento_ate_tela_ms + (transcricao ?? 0)
    : undefined;
  const analiseUnificada = valido(tempos?.analise_resposta_ms);
  const metricas = [
    [t("Transcrição"), transcricao],
    [t("Fila"), fila],
    [t("Identificação"), tempos?.deteccao_ms],
    [t("Análise e resposta"), tempos?.analise_resposta_ms],
    [t("JEV"), tempos?.jev_ms],
    [t("Correspondência"), tempos?.correspondencia_ms],
    [t("Contexto"), tempos?.contexto_ms],
    [t("Busca antecipada"), tempos?.busca_antecipada_ms],
    [t("Busca"), tempos?.fontes_ms],
    [t("Geração"), tempos?.geracao_ms],
    [t("Validação"), tempos?.validacao_ms],
    [t("Publicação"), tempos?.persistencia_ms],
    [rotuloTotal, total],
    [rotuloTela, ateTela],
  ] as const;
  if (!metricas.some(([, valor]) => valido(valor)))
    return (
      <p className="text-[11px] leading-4 text-muted-foreground">{t("Tempos não registrados")}</p>
    );
  return (
    <dl
      aria-label={t("Tempos da análise")}
      title={
        (insight.tempos_oportunidade
          ? t(
              "Tempos desta oportunidade. Etapas paralelas se sobrepõem; o total mede o relógio, sem somar essas durações.",
            )
          : t(
              "Tempos compartilhados pelos insights da mesma análise. Identificação mede a chamada à IA; busca inclui documentos e pesquisa web. Etapas paralelas se sobrepõem.",
            )) +
        " " +
        t(
          "Transcrição estima o intervalo do fim do áudio enviado pelo worker até o texto final recebido. Total e Até a tela incluem essa estimativa quando disponível. A incerteza indicada mede apenas a rede até a tela.",
        ) +
        (motivo ? ` ${motivo}` : "")
      }
      className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-4 text-muted-foreground tabular-nums"
    >
      {metricas
        .filter(
          ([rotulo, valor]) =>
            valido(valor) ||
            [
              t("Transcrição"),
              t("Fila"),
              ...(!analiseUnificada ? [t("Identificação"), t("Geração")] : []),
              t("Busca"),
              rotuloTotal,
            ].includes(rotulo),
        )
        .map(([rotulo, valor]) => (
          <div key={rotulo} className="flex gap-1 whitespace-nowrap">
            <dt>{rotulo}</dt>
            <dd className={rotulo === rotuloTotal ? "font-medium" : undefined}>
              {rotulo === t("Geração") && insight.origem === "pronta"
                ? t("Dispensada")
                : valido(valor)
                  ? valor < 1000
                    ? `${Math.round(valor)} ms`
                    : `${(valor / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s`
                  : "—"}
              {rotulo === rotuloTela && valido(insight.incerteza_ms)
                ? ` ±${insight.incerteza_ms} ms`
                : ""}
            </dd>
          </div>
        ))}
    </dl>
  );
}
function Cartao({
  insight,
  estado,
  fixado,
  onFixar,
  medirExibicao = false,
}: {
  insight: Insight;
  estado: EstadoInsights;
  fixado: boolean;
  onFixar: () => void;
  medirExibicao?: boolean;
}) {
  const t = useT();
  const [copiado, setCopiado] = useState(false);
  const elemento = useRef<HTMLElement>(null);
  useEffect(() => {
    if (
      !medirExibicao ||
      !estado.registrarExibicao ||
      !elemento.current ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observar = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) {
        requestAnimationFrame(() => estado.registrarExibicao?.(insight));
        observar.disconnect();
      }
    });
    observar.observe(elemento.current);
    return () => observar.disconnect();
  }, [estado.registrarExibicao, insight, medirExibicao]);
  const r = insight.resposta;
  return (
    <article
      ref={elemento}
      className="@container min-w-0 space-y-4 rounded-xl border bg-surface p-4 shadow-sm"
      aria-label={`${t("Insight")}: ${insight.pergunta}`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground @min-[30rem]:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Badge
          variant={insight.tipo === "objecao" ? "warning" : "info"}
          className="justify-self-start"
        >
          {t(
            insight.tipo === "objecao"
              ? "Objeção"
              : insight.tipo === "duvida"
                ? "Dúvida"
                : "Pergunta",
          )}
        </Badge>
        <div className="col-span-2 row-start-2 min-w-0 @min-[30rem]:col-span-1 @min-[30rem]:col-start-2 @min-[30rem]:row-start-1">
          <TemposInsight insight={insight} />
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="col-start-2 row-start-1 shrink-0 @min-[30rem]:col-start-3"
          aria-pressed={fixado}
          onClick={onFixar}
        >
          <PushPin weight={fixado ? "fill" : "regular"} aria-hidden />
          {t(fixado ? "Desafixar" : "Fixar")}
        </Button>
        <p className="col-span-2 row-start-3 flex flex-wrap items-center gap-x-2 gap-y-1 @min-[30rem]:col-span-3 @min-[30rem]:row-start-2">
          <span className="[overflow-wrap:anywhere]">{insight.participante_nome}</span>
          <time className="tabular-nums" dateTime={insight.criada_em}>
            {new Date(insight.criada_em).toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </p>
      </div>
      {insight.origem && (
        <p className="text-[11px] text-muted-foreground">
          {insight.origem === "pronta" ? t("Resposta pronta do acervo") : t("Gerada pela IA")}
        </p>
      )}
      <h3 className="font-semibold [overflow-wrap:anywhere]">{insight.pergunta}</h3>
      <blockquote className="border-l-2 border-border pl-3 text-sm leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">
        {insight.citacao}
      </blockquote>
      {r?.sustentada ? (
        <div className="space-y-2 rounded-lg border-l-2 border-accent bg-accent-soft p-3">
          <h4 className="flex items-center gap-2 text-xs font-semibold text-accent">
            <ChatCircle size={16} weight="duotone" aria-hidden />
            {t("Resposta sugerida")}
          </h4>
          <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
            {r.resposta}
          </p>
        </div>
      ) : (
        <p className="rounded-lg bg-surface-elevated p-3 text-sm leading-relaxed text-muted-foreground">
          {t("Sem fundamento suficiente. Confirme com o lead antes de responder.")}
        </p>
      )}
      {r?.proxima_pergunta && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-muted-foreground">
            {t("Pergunta para avançar")}
          </h4>
          <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{r.proxima_pergunta}</p>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer rounded-sm py-1 text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-accent">
          {t("Fundamento e fontes")}
        </summary>
        <p className="mt-2 [overflow-wrap:anywhere]">
          {r?.fundamento ? r.fundamento : t("Nenhuma fonte disponível.")}
        </p>
        <ul className="mt-2 space-y-2">
          {insight.fontes?.map((f) => (
            <li key={f.id} className="rounded-md border p-2">
              {f.url ? (
                <a
                  href={f.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="[overflow-wrap:anywhere] text-accent underline"
                >
                  {f.nome}
                </a>
              ) : (
                <strong>{f.nome}</strong>
              )}
              <p className="mt-1 text-xs [overflow-wrap:anywhere] text-muted-foreground">
                {f.texto}
              </p>
              {f.consultada_em && (
                <time className="text-xs text-muted-foreground" dateTime={f.consultada_em}>
                  {new Date(f.consultada_em).toLocaleString()}
                </time>
              )}
            </li>
          ))}
        </ul>
      </details>
      <div className="flex flex-wrap gap-1 border-t pt-2">
        {r?.sustentada && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void estado.executar(async () => {
                if (!(await copyToClipboard(r.resposta)))
                  throw new Error(t("Não foi possível copiar a resposta."));
                setCopiado(true);
              })
            }
          >
            <Copy size={16} aria-hidden />
            {t(copiado ? "Copiado" : "Copiar resposta")}
          </Button>
        )}
        {(
          [
            ["util", t("Foi útil")],
            ["incorreto", t("Incorreto")],
            ["descartado", t("Descartar")],
          ] as const
        ).map(([valor, rotulo]) => (
          <Button
            key={valor}
            size="sm"
            variant="ghost"
            disabled={estado.ocupado}
            aria-pressed={insight.feedback === valor}
            onClick={() => void estado.acao({ acao: "feedback", insight_id: insight.id, valor })}
          >
            {rotulo}
          </Button>
        ))}
      </div>
    </article>
  );
}
export function PainelInsights({
  estado,
  base,
  falas = [],
  historico = false,
  iniciarNaPreparacao = false,
  transcricaoAtiva,
  onAbrirTranscricao,
}: {
  estado: EstadoInsights;
  base: string;
  falas?: TrechoTranscricao[];
  historico?: boolean;
  iniciarNaPreparacao?: boolean;
  transcricaoAtiva?: boolean;
  onAbrirTranscricao?: () => void;
}) {
  const t = useT();
  const { dados, erro, ocupado } = estado;
  const [aba, setAba] = useState(iniciarNaPreparacao ? "preparar" : "acompanhar");
  const [edicao, setEdicao] = useState<{ cfg: ConfiguracaoInsights; revisao: number } | null>(null);
  const [fixado, setFixado] = useState<string | null>(null),
    [trecho, setTrecho] = useState("");
  const [chave, setChave] = useState("");
  const [pesquisaTestada, setPesquisaTestada] = useState(false);
  const cfg = edicao?.cfg ?? dados?.configuracao;
  const mudar = (patch: Partial<ConfiguracaoInsights>) => {
    if (dados && cfg)
      setEdicao({ cfg: { ...cfg, ...patch }, revisao: edicao?.revisao ?? dados.revisao });
  };
  const upload = async (arquivo: File) => {
    const form = new FormData();
    form.append("arquivo", arquivo);
    const r = await fetch(base + "/insights/documentos", {
      method: "POST",
      body: form,
      credentials: "same-origin",
    });
    if (!r.ok) {
      const j = await r.json();
      throw new Error(j.error?.message ?? t("Não foi possível enviar o documento."));
    }
  };
  const [corte, setCorte] = useState(() => Date.now());
  const [lendoAnteriores, setLendoAnteriores] = useState(false);
  const todos = dados?.insights.filter((i) => i.feedback !== "descartado") ?? [];
  const novos = lendoAnteriores ? todos.filter((i) => new Date(i.criada_em).getTime() > corte) : [];
  const cards = todos.filter(
    (i) => !lendoAnteriores || new Date(i.criada_em).getTime() <= corte || i.id === fixado,
  );
  const ordenados = [
    ...cards.filter((i) => i.id === fixado),
    ...cards.filter((i) => i.id !== fixado),
  ];
  const emAndamento = dados?.trabalhos.some((j) =>
    ["aguardando", "processando"].includes(j.estado),
  );
  // Só o trabalho mais recente descreve o estado atual. Uma falha antiga não
  // pode continuar cobrando uma correção depois de uma análise bem-sucedida.
  const recente = dados?.trabalhos[0];
  const falha = recente?.estado === "falhou" || recente?.estado === "cancelado" ? recente : null;
  const ultimaFala = falas
    .filter(
      (f) =>
        f.texto &&
        cfg &&
        dados?.participantes.some(
          (p) => p.id === f.participante_id && participanteAcompanhado(cfg, p),
        ),
    )
    .at(-1);
  const acompanhando = !!dados?.configuracao.habilitado && !!dados.configuracao.automatico;
  const salvar = async (patch: Partial<ConfiguracaoInsights> = {}) => {
    if (!dados || !cfg) return;
    const configuracao = {
      ...cfg,
      ...patch,
      sites: cfg.sites.map((s) => s.trim()).filter(Boolean),
    };
    const ok = await estado.acao({
      acao: "configurar",
      configuracao,
      revisao: edicao?.revisao ?? dados.revisao,
    });
    if (ok) setEdicao(null);
    return ok;
  };
  const participantes = dados && cfg && (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">{t("Quem representa o lead?")}</legend>
      {!dados.participantes.length && (
        <p className="text-xs text-muted-foreground">
          {t("Os participantes aparecem aqui quando entram na reunião.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {dados.participantes.map((p) => (
          <label
            key={p.id}
            className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-accent has-checked:bg-accent/10"
          >
            <input
              type="checkbox"
              checked={cfg.participantes_ids.includes(p.id)}
              disabled={
                ocupado ||
                (!cfg.participantes_ids.includes(p.id) && cfg.participantes_ids.length >= 16)
              }
              onChange={(e) =>
                mudar({
                  acompanhamento: "selecionados",
                  participantes_ids: e.target.checked
                    ? [...cfg.participantes_ids, p.id]
                    : cfg.participantes_ids.filter((id) => id !== p.id),
                })
              }
            />
            {p.nome}
          </label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <div className="shrink-0 space-y-3 border-b p-4 text-xs text-muted-foreground">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium text-foreground">
            <Brain size={18} weight="duotone" className="text-accent" aria-hidden />
            {t(aba === "preparar" ? "Preparar acompanhamento" : "Apoio à conversa")}
          </span>
          {!historico && (dados?.pode_configurar || dados?.pode_conectar_pesquisa) && (
            <Button
              size="sm"
              variant="ghost"
              className="shrink-0 gap-1.5 px-2 text-xs"
              onClick={() => setAba(aba === "preparar" ? "acompanhar" : "preparar")}
            >
              {aba === "preparar" ? (
                <ArrowLeft className="mr-2 size-4" aria-hidden />
              ) : (
                <Gear className="size-4" aria-hidden />
              )}
              {t(aba === "preparar" ? "Voltar aos insights" : "Configurar insights")}
            </Button>
          )}
        </div>
        {!historico && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md bg-surface-elevated px-3 py-2 leading-relaxed"
          >
            {emAndamento ? (
              <CircleNotch className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
            ) : (
              <span
                className={`size-1.5 shrink-0 rounded-full ${acompanhando ? "bg-accent" : "bg-muted-foreground"}`}
                aria-hidden
              />
            )}
            {t(
              dados?.limite_atingido
                ? "Limite desta reunião atingido"
                : emAndamento
                  ? dados?.trabalhos.some((j) => j.estado === "processando")
                    ? {
                        identificando: "Identificando pergunta…",
                        consultando: "Consultando materiais…",
                        respondendo: "Preparando sugestão…",
                        validando: "Conferindo fontes…",
                      }[
                        dados.trabalhos.find((j) => j.estado === "processando")?.etapa ??
                          "identificando"
                      ]
                    : "Na fila de análise…"
                  : dados?.configuracao.habilitado &&
                      dados.configuracao.automatico &&
                      (dados.revisao === 0 || iniciarNaPreparacao)
                    ? "Ativação automática ao entrar"
                    : dados?.configuracao.automatico && dados.configuracao.habilitado
                      ? transcricaoAtiva === false
                        ? "Aguardando a transcrição"
                        : dados.configuracao.acompanhamento === "convidados"
                          ? "Acompanhando convidados externos"
                          : "Acompanhando os participantes selecionados"
                      : dados?.configuracao.habilitado
                        ? "Análise manual disponível"
                        : "Insights pausados",
            )}
          </p>
        )}
        <p className="flex items-start gap-1.5 leading-relaxed">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
          {t("Privado da equipe. Revise as sugestões antes de usá-las.")}
        </p>
      </div>
      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-surface-elevated/40 p-4"
        aria-label={t("Insights da reunião")}
        onScroll={(e) => {
          const lendo = e.currentTarget.scrollTop > 100;
          if (lendo && !lendoAnteriores) setCorte(Date.now());
          setLendoAnteriores(lendo);
        }}
      >
        {erro && (
          <div role="alert" className="space-y-2 text-sm text-error">
            <p>{erro}</p>
            <Button
              size="sm"
              variant="secondary"
              disabled={ocupado}
              onClick={() => void estado.recarregar()}
            >
              {t("Tentar novamente")}
            </Button>
          </div>
        )}
        {!dados && !erro && <p role="status">{t("Carregando…")}</p>}
        {!historico &&
          aba === "preparar" &&
          (dados?.pode_configurar || dados?.pode_conectar_pesquisa) && (
            <div className="space-y-5">
              {dados?.pode_conectar_pesquisa && (
                <div className="rounded-lg border bg-surface p-4 text-sm">
                  <h3 className="flex items-center gap-2 font-semibold">
                    <Brain size={18} weight="duotone" className="text-accent" aria-hidden />
                    {t("IA da reunião")}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Conecte sua chave uma vez e escolha os modelos usados nas sugestões.")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <Link
                      href="/app/ai/providers?reunioes=1"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline"
                    >
                      {t("Configurar IA da reunião")}
                    </Link>
                    <Link
                      href="/app/ai/credentials"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline"
                    >
                      {t("Cadastrar chave de IA")}
                    </Link>
                  </div>
                </div>
              )}
              {dados?.pode_configurar && cfg && !historico && (
                <section className="rounded-lg border bg-surface p-4 text-sm">
                  <h3 className="font-semibold">{t("Configurar insights")}</h3>
                  <div className="mt-4 space-y-5">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Escolha o lead e os materiais. Inicie o acompanhamento para receber sugestões durante a conversa.",
                      )}
                    </p>
                    <div className="space-y-1">
                      <Label htmlFor="insights-objetivo">
                        {t("Objetivo e orientações comerciais")}
                      </Label>
                      <Textarea
                        id="insights-objetivo"
                        value={cfg.objetivo}
                        maxLength={2000}
                        onChange={(e) => mudar({ objetivo: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="insights-acompanhamento">{t("Acompanhar por padrão")}</Label>
                      <select
                        id="insights-acompanhamento"
                        className="h-9 w-full rounded-md border bg-background px-2"
                        value={cfg.acompanhamento}
                        onChange={(e) =>
                          mudar({
                            acompanhamento: e.target
                              .value as ConfiguracaoInsights["acompanhamento"],
                          })
                        }
                      >
                        <option value="convidados">{t("Convidados externos")}</option>
                        <option value="selecionados">{t("Pessoas selecionadas")}</option>
                      </select>
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Convidados que entrarem depois também serão acompanhados. Pausar mantém os insights desligados até você retomar.",
                        )}
                      </p>
                    </div>
                    {cfg.acompanhamento === "selecionados" && participantes}
                    {dados.pode_configurar ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant={acompanhando ? "secondary" : "primary"}
                          disabled={
                            ocupado ||
                            (!acompanhando &&
                              (dados.limite_atingido ||
                                (cfg.acompanhamento === "selecionados" &&
                                  !cfg.participantes_ids.length)))
                          }
                          onClick={() =>
                            void salvar(
                              acompanhando
                                ? { habilitado: false }
                                : { habilitado: true, automatico: true },
                            )
                          }
                        >
                          {acompanhando ? (
                            <Pause className="mr-2 size-4" aria-hidden />
                          ) : (
                            <Play className="mr-2 size-4" aria-hidden />
                          )}
                          {t(acompanhando ? "Pausar insights" : "Iniciar acompanhamento")}
                        </Button>
                        {!dados.configuracao.habilitado && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={ocupado}
                            onClick={() => void salvar({ habilitado: true, automatico: false })}
                          >
                            {t("Usar análise manual")}
                          </Button>
                        )}
                      </div>
                    ) : (
                      !dados.configuracao.habilitado && (
                        <p className="text-xs text-muted-foreground">
                          {t("Peça ao organizador para preparar e ativar os insights.")}
                        </p>
                      )
                    )}
                    {!historico && dados?.configuracao.habilitado && (
                      <div className="space-y-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={ocupado || emAndamento || !ultimaFala || dados.limite_atingido}
                          onClick={() => ultimaFala && void estado.analisar(ultimaFala.id)}
                        >
                          {t("Analisar última fala do lead")}
                        </Button>
                        {!ultimaFala && (
                          <p className="text-xs text-muted-foreground">
                            {t("Aguardando uma fala concluída na transcrição.")}
                          </p>
                        )}
                      </div>
                    )}
                    {!historico && dados?.configuracao.habilitado && (
                      <details className="rounded-md border p-3 text-sm">
                        <summary className="cursor-pointer font-medium">
                          {t("Analisar uma fala anterior")}
                        </summary>
                        <div className="mt-3 space-y-2">
                          <Label htmlFor="insights-trecho">
                            {t("Analisar uma fala concluída")}
                          </Label>
                          <select
                            id="insights-trecho"
                            className="h-9 w-full rounded-md border bg-background px-2"
                            value={trecho}
                            onChange={(e) => setTrecho(e.target.value)}
                          >
                            <option value="">{t("Selecione um trecho da transcrição")}</option>
                            {falas
                              .filter((f) => f.texto)
                              .slice(-30)
                              .map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.nome}: {f.texto?.slice(0, 100)}
                                </option>
                              ))}
                          </select>
                          <Button
                            disabled={ocupado || !trecho}
                            onClick={() => void estado.analisar(trecho)}
                          >
                            {t("Analisar trecho")}
                          </Button>
                        </div>
                      </details>
                    )}
                    <fieldset className="space-y-3 rounded-md border p-3 text-sm">
                      <legend className="px-1 font-medium">
                        {t("Conhecimento para os insights")}
                      </legend>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={cfg.usar_acervo_agente}
                          onChange={(e) => mudar({ usar_acervo_agente: e.target.checked })}
                        />
                        {t("Usar conhecimentos de um agente")}
                      </label>
                      {cfg.usar_acervo_agente && (
                        <div className="space-y-2">
                          <Label htmlFor="insights-agente">{t("Agente de referência")}</Label>
                          <select
                            id="insights-agente"
                            className="h-9 w-full rounded-md border bg-background px-2"
                            value={cfg.agente_id ?? ""}
                            onChange={(e) => mudar({ agente_id: e.target.value || null })}
                          >
                            <option value="">{t("Selecione um agente")}</option>
                            {(dados.agentes ?? []).map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.nome}
                              </option>
                            ))}
                          </select>
                          <p className="text-xs text-muted-foreground">
                            {t(
                              "Usa os materiais publicados do agente, sem copiar documentos. As mudanças no acervo serão consideradas nas próximas análises.",
                            )}
                          </p>
                          {cfg.agente_id === dados.configuracao.agente_id && (
                            <ul className="space-y-1 text-xs text-muted-foreground">
                              {(dados.acervo_agente ?? []).map((f) => (
                                <li key={f.id}>
                                  {f.nome} ·{" "}
                                  {f.estado === "ready"
                                    ? t("Pronto")
                                    : t("Material em preparação ou indisponível")}
                                </li>
                              ))}
                              {!dados.acervo_agente?.length && (
                                <li>
                                  {t("Nenhum material publicado disponível para este agente.")}
                                </li>
                              )}
                            </ul>
                          )}
                          <Link href="/app/ai/knowledge" className="text-xs underline">
                            {t("Revisar conhecimento dos agentes")}
                          </Link>
                        </div>
                      )}
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={cfg.respostas_prontas}
                          onChange={(e) => mudar({ respostas_prontas: e.target.checked })}
                        />
                        {t("Permitir respostas prontas do acervo")}
                      </label>
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Usa uma resposta completa de perguntas e respostas quando ela for adequada. Nos demais casos, a IA elabora a sugestão com as fontes.",
                        )}
                      </p>
                      <Link href="/app/ai/providers" className="text-xs underline">
                        {t("Configurar classificação com JEV")}
                      </Link>
                    </fieldset>
                    <fieldset className="max-h-40 space-y-2 overflow-y-auto border-t pt-4">
                      <legend className="mb-2 font-medium">{t("Materiais da empresa")}</legend>
                      {!dados.fontes.length && (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {t(
                            "Nenhum material da empresa disponível. Adicione documentos exclusivos abaixo.",
                          )}
                        </p>
                      )}
                      {dados.fontes.map((f) => (
                        <label key={f.id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={cfg.fontes_ids.includes(f.id)}
                            onChange={(e) =>
                              mudar({
                                fontes_ids: e.target.checked
                                  ? [...cfg.fontes_ids, f.id]
                                  : cfg.fontes_ids.filter((id) => id !== f.id),
                              })
                            }
                          />
                          {f.nome}
                        </label>
                      ))}
                    </fieldset>
                    <details className="rounded-md border p-3">
                      <summary className="cursor-pointer font-medium">
                        {t("Pesquisa web e limites")}
                      </summary>
                      <div className="mt-3 space-y-3">
                        <div className="space-y-1">
                          <Label htmlFor="insights-web">{t("Pesquisa na web")}</Label>
                          <select
                            id="insights-web"
                            className="h-9 w-full rounded-md border bg-background px-2"
                            value={cfg.web}
                            onChange={(e) =>
                              mudar({ web: e.target.value as ConfiguracaoInsights["web"] })
                            }
                          >
                            <option value="desligada">{t("Desativada")}</option>
                            <option value="sites">{t("Somente sites autorizados")}</option>
                            <option value="aberta">{t("Web aberta")}</option>
                          </select>
                        </div>
                        {cfg.web === "sites" && (
                          <div>
                            <Label htmlFor="insights-sites">
                              {t("Sites permitidos, um por linha")}
                            </Label>
                            <Textarea
                              id="insights-sites"
                              value={cfg.sites.join("\n")}
                              onChange={(e) => mudar({ sites: e.target.value.split("\n") })}
                            />
                          </div>
                        )}
                        <div>
                          <Label htmlFor="insights-limite">
                            {t("Limite de sugestões nesta reunião")}
                          </Label>
                          <Input
                            id="insights-limite"
                            type="number"
                            min={1}
                            max={100}
                            value={cfg.limite_por_reuniao}
                            onChange={(e) => mudar({ limite_por_reuniao: Number(e.target.value) })}
                          />
                        </div>
                      </div>
                    </details>
                    {edicao && (
                      <p role="status" className="text-xs text-muted-foreground">
                        {t("Há alterações para salvar.")}
                      </p>
                    )}
                    <Button disabled={ocupado || !edicao} onClick={() => void salvar()}>
                      {t("Salvar configuração")}
                    </Button>
                    {!dados.pode_conectar_pesquisa && (
                      <p className="text-xs text-muted-foreground">
                        {t("Peça à gestão para conectar a IA da reunião.")}
                      </p>
                    )}
                  </div>
                </section>
              )}
              {dados?.pode_configurar && !historico && (
                <section className="rounded-lg border bg-surface p-4 text-sm">
                  <h3 className="flex items-center gap-2 font-semibold">
                    <FileText size={18} weight="duotone" className="text-accent" aria-hidden />
                    {t("Documentos desta reunião")}
                  </h3>
                  <div className="mt-3 space-y-3">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Somente a equipe desta reunião consulta estes anexos. Guardamos o texto extraído, sem publicar no acervo geral. Até dez arquivos de 5 MB.",
                      )}
                    </p>
                    <Label htmlFor="insights-arquivo">
                      {t("Adicionar PDF, TXT, Markdown ou CSV")}
                    </Label>
                    <Input
                      id="insights-arquivo"
                      type="file"
                      accept=".pdf,.txt,.md,.csv"
                      disabled={ocupado}
                      onChange={(e) => {
                        const arquivo = e.target.files?.[0];
                        if (arquivo) void estado.executar(() => upload(arquivo));
                        e.target.value = "";
                      }}
                    />
                    <ul className="space-y-2">
                      {dados.documentos.map((d) => (
                        <li
                          key={d.id}
                          className="flex items-center justify-between gap-2 rounded-md border p-2"
                        >
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            <span className="block">{d.nome}</span>
                            <span className="block text-xs text-muted-foreground">
                              {t(
                                d.estado === "pronto"
                                  ? "Disponível"
                                  : d.estado === "falhou"
                                    ? "Falha ao preparar. Confira a chave de conhecimento e envie novamente."
                                    : "Preparando documento…",
                              )}
                            </span>
                          </span>
                          {d.estado === "falhou" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={ocupado}
                              onClick={() =>
                                void estado.acao({
                                  acao: "reprocessar_documento",
                                  documento_id: d.id,
                                })
                              }
                            >
                              {t("Tentar preparar novamente")}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={ocupado}
                            onClick={() =>
                              void estado.acao({ acao: "remover_documento", documento_id: d.id })
                            }
                          >
                            {t("Remover")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}
              {dados?.pode_conectar_pesquisa && !historico && (
                <details className="rounded-lg border bg-surface p-4 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {t("Conectar pesquisa cloud")}
                  </summary>
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Tavily é o primeiro provedor de pesquisa. O consumo é cobrado pela conta conectada, com até cinco buscas por reunião.",
                      )}
                    </p>
                    <p>
                      {t(
                        dados.pesquisa_configurada
                          ? "Chave de pesquisa salva"
                          : "Pesquisa não configurada",
                      )}
                    </p>
                    <Label htmlFor="insights-chave">{t("Chave da pesquisa da empresa")}</Label>
                    <Input
                      id="insights-chave"
                      type="password"
                      autoComplete="new-password"
                      value={chave}
                      onChange={(e) => {
                        setChave(e.target.value);
                        setPesquisaTestada(false);
                      }}
                    />
                    <Button
                      size="sm"
                      disabled={ocupado || chave.length < 20}
                      onClick={() =>
                        void estado
                          .executar(() =>
                            chamar(base, "/insights/pesquisa", { acao: "salvar", chave }),
                          )
                          .then((ok) => {
                            if (ok) {
                              setChave("");
                              setPesquisaTestada(false);
                            }
                          })
                      }
                    >
                      {t("Conectar pesquisa")}
                    </Button>
                    {dados.pesquisa_configurada && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={ocupado}
                          onClick={() => {
                            setPesquisaTestada(false);
                            void estado
                              .executar(() =>
                                chamar(base, "/insights/pesquisa", { acao: "testar" }),
                              )
                              .then((ok) => setPesquisaTestada(ok === true));
                          }}
                        >
                          {t("Testar com uma busca cloud")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={ocupado}
                          onClick={() => {
                            setPesquisaTestada(false);
                            void estado.executar(() =>
                              chamar(base, "/insights/pesquisa", { acao: "remover" }),
                            );
                          }}
                        >
                          {t("Desconectar")}
                        </Button>
                      </>
                    )}
                    {pesquisaTestada && dados.pesquisa_configurada && (
                      <p role="status">{t("Busca de teste concluída com a chave salva.")}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "A gestão conecta a pesquisa; o organizador escolhe as fontes permitidas.",
                      )}
                    </p>
                  </div>
                </details>
              )}
            </div>
          )}
        {(historico ||
          aba === "acompanhar" ||
          (dados && !dados.pode_configurar && !dados.pode_conectar_pesquisa)) && (
          <div className="space-y-4">
            {!historico && acompanhando && transcricaoAtiva === false && (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <p>{t("Ative a transcrição para acompanhar as próximas falas do lead.")}</p>
                {onAbrirTranscricao && (
                  <Button size="sm" variant="secondary" onClick={onAbrirTranscricao}>
                    {t("Abrir transcrição")}
                  </Button>
                )}
              </div>
            )}
            {falha?.erro && (
              <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
                {t(ERROS[falha.erro] ?? "A análise não foi concluída. Tente outro trecho.")}
                {ERROS_CONFIGURACAO.has(falha.erro) && dados?.pode_conectar_pesquisa && (
                  <Link
                    className="mt-2 block text-accent underline"
                    href="/app/ai/providers?reunioes=1"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("Configurar IA da reunião")}
                  </Link>
                )}
              </p>
            )}
            {!historico && recente?.estado === "ignorado" && !emAndamento && (
              <p role="status" className="text-xs text-muted-foreground">
                {t("Nenhuma nova pergunta ou objeção comercial identificada na última fala.")}
              </p>
            )}
            {dados && !cards.length && (
              <div className="space-y-3 rounded-xl border border-dashed bg-surface px-5 py-8 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent">
                  <Brain size={24} weight="duotone" aria-hidden />
                </div>
                <h3 className="text-sm font-semibold">
                  {t(
                    historico
                      ? "Nenhum insight neste encontro"
                      : "Espaço para a próxima boa resposta",
                  )}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    "Perguntas e objeções relevantes aparecerão aqui, em cartões com as fontes consultadas.",
                  )}
                </p>
              </div>
            )}
            {novos.length > 0 && (
              <Button
                variant="secondary"
                onClick={() => {
                  setCorte(Date.now());
                  setLendoAnteriores(false);
                }}
              >
                {t("Ver novas sugestões")} · {novos.length}
              </Button>
            )}
            {ordenados.map((i) => (
              <Cartao
                key={i.id}
                insight={i}
                medirExibicao={!historico}
                estado={estado}
                fixado={fixado === i.id}
                onFixar={() => setFixado((id) => (id === i.id ? null : i.id))}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
