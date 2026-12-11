"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import type {
  ConfiguracaoInsights,
  RetratoInsights,
  Insight,
} from "@/lib/reunioes/insights/contratos";
import type { TrechoTranscricao } from "@/lib/reunioes/transcricao/contratos";

export function useInsights(base: string, aberto: boolean) {
  const t = useT();
  const [retrato, setRetrato] = useState<{ base: string; dados: RetratoInsights } | null>(null),
    [erro, setErro] = useState<string | null>(null),
    [ocupado, setOcupado] = useState(false);
  const dados = retrato?.base === base ? retrato.dados : null;
  const leituraAtual = useRef(0);
  const escrevendo = useRef(false);
  const ler = useCallback(
    async (signal?: AbortSignal) => {
      const ordem = ++leituraAtual.current;
      const d = await chamar<RetratoInsights>(base, "/insights", undefined, signal);
      if (ordem === leituraAtual.current) {
        setRetrato({ base, dados: d });
        setErro(null);
      }
    },
    [base],
  );
  useEffect(() => {
    if (!aberto) return;
    let vivo = true,
      timer: ReturnType<typeof setTimeout>;
    let req: AbortController | null = null;
    const tick = async () => {
      req = new AbortController();
      const prazo = setTimeout(() => req?.abort(), 10000);
      try {
        await ler(req.signal);
      } catch {
        if (vivo) setErro(t("Não foi possível carregar os insights. Tente novamente."));
      } finally {
        clearTimeout(prazo);
        if (vivo) timer = setTimeout(() => void tick(), 3000);
      }
    };
    void tick();
    return () => {
      vivo = false;
      req?.abort();
      clearTimeout(timer);
    };
  }, [aberto, ler, t]);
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
    analisar: (id: string) => acao({ acao: "analisar", trecho_id: id, chave: randomId() }),
    recarregar: () => executar(async () => {}),
  };
}
export type EstadoInsights = ReturnType<typeof useInsights>;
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
        {aberto && <PainelInsights estado={estado} base={base} historico={historico} />}
      </DialogContent>
    </Dialog>
  );
}
const ERROS: Record<string, string> = {
  prazo_esgotado:
    "A análise demorou demais. Confira o serviço de processamento e analise o trecho novamente.",
  limite_reuniao: "O limite de análises desta reunião foi atingido.",
  orcamento_atingido: "O orçamento de IA foi atingido. Peça à gestão para conferir o limite.",
  analise_indisponivel:
    "A análise falhou. Confira o modelo, as credenciais e os materiais; depois analise o trecho novamente.",
  analise_interrompida:
    "A análise foi interrompida. Confira se os insights e a transcrição continuam ativos.",
};
function Cartao({
  insight,
  estado,
  fixado,
  onFixar,
}: {
  insight: Insight;
  estado: EstadoInsights;
  fixado: boolean;
  onFixar: () => void;
}) {
  const t = useT();
  const [copiado, setCopiado] = useState(false);
  const r = insight.resposta;
  return (
    <article
      className="space-y-3 rounded-lg border bg-surface-elevated p-4"
      aria-label={`${t("Insight")}: ${insight.pergunta}`}
    >
      <div className="flex items-start justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {t(
            insight.tipo === "objecao"
              ? "Objeção"
              : insight.tipo === "duvida"
                ? "Dúvida"
                : "Pergunta",
          )}{" "}
          · {insight.participante_nome}
          <br />
          <time dateTime={insight.criada_em}>
            {new Date(insight.criada_em).toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </span>
        <Button size="sm" variant="ghost" aria-pressed={fixado} onClick={onFixar}>
          {t(fixado ? "Desafixar" : "Fixar")}
        </Button>
      </div>
      <h3 className="font-semibold [overflow-wrap:anywhere]">{insight.pergunta}</h3>
      <blockquote className="border-l-2 border-accent pl-3 text-sm [overflow-wrap:anywhere] text-muted-foreground">
        {insight.citacao}
      </blockquote>
      {r?.sustentada ? (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold text-accent">{t("Resposta sugerida")}</h4>
          <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{r.resposta}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("Sem fundamento suficiente. Confirme com o lead antes de responder.")}
        </p>
      )}
      {r?.proxima_pergunta && (
        <div>
          <h4 className="text-xs font-semibold">{t("Pergunta para avançar")}</h4>
          <p className="text-sm [overflow-wrap:anywhere]">{r.proxima_pergunta}</p>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">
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
}: {
  estado: EstadoInsights;
  base: string;
  falas?: TrechoTranscricao[];
  historico?: boolean;
}) {
  const t = useT();
  const { dados, erro, ocupado } = estado;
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
  const falha = dados?.trabalhos.find((j) => j.estado === "falhou" || j.erro);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b p-3 text-xs text-muted-foreground">
        <p>{t("Privado da equipe. Revise as sugestões antes de usá-las.")}</p>
        {!historico && (
          <p role="status">
            {t(
              dados?.limite_atingido
                ? "Limite desta reunião atingido"
                : emAndamento
                  ? "Analisando a conversa…"
                  : dados?.configuracao.automatico && dados.configuracao.habilitado
                    ? "Acompanhando os participantes selecionados"
                    : dados?.configuracao.habilitado
                      ? "Análise manual disponível"
                      : "Insights pausados",
            )}
          </p>
        )}
      </div>
      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3"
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
        {dados?.pode_configurar && cfg && !historico && (
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("Configurar insights")}</summary>
            <div className="mt-3 space-y-4">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cfg.habilitado}
                  onChange={(e) => mudar({ habilitado: e.target.checked })}
                />
                {t("Ativar insights nesta reunião")}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cfg.automatico}
                  onChange={(e) => mudar({ automatico: e.target.checked })}
                />
                {t("Identificar perguntas automaticamente")}
              </label>
              <p className="text-xs text-muted-foreground">
                {t(
                  "O modo automático precisa da transcrição ativa. Falas anteriores não são analisadas automaticamente.",
                )}
              </p>
              <div className="space-y-1">
                <Label htmlFor="insights-objetivo">{t("Objetivo e orientações comerciais")}</Label>
                <Textarea
                  id="insights-objetivo"
                  value={cfg.objetivo}
                  maxLength={2000}
                  onChange={(e) => mudar({ objetivo: e.target.value })}
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="mb-2 font-medium">{t("Quem representa o lead?")}</legend>
                {dados.participantes.map((p) => (
                  <label key={p.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.participantes_ids.includes(p.id)}
                      onChange={(e) =>
                        mudar({
                          participantes_ids: e.target.checked
                            ? [...cfg.participantes_ids, p.id]
                            : cfg.participantes_ids.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.nome}
                  </label>
                ))}
              </fieldset>
              <fieldset className="max-h-40 space-y-2 overflow-y-auto">
                <legend className="mb-2 font-medium">{t("Materiais da empresa")}</legend>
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
              <div className="space-y-1">
                <Label htmlFor="insights-web">{t("Pesquisa na web")}</Label>
                <select
                  id="insights-web"
                  className="h-9 w-full rounded-md border bg-background px-2"
                  value={cfg.web}
                  onChange={(e) => mudar({ web: e.target.value as ConfiguracaoInsights["web"] })}
                >
                  <option value="desligada">{t("Desativada")}</option>
                  <option value="sites">{t("Somente sites autorizados")}</option>
                  <option value="aberta">{t("Web aberta")}</option>
                </select>
              </div>
              {cfg.web === "sites" && (
                <div>
                  <Label htmlFor="insights-sites">{t("Sites permitidos, um por linha")}</Label>
                  <Textarea
                    id="insights-sites"
                    value={cfg.sites.join("\n")}
                    onChange={(e) => mudar({ sites: e.target.value.split("\n") })}
                  />
                </div>
              )}
              <div>
                <Label htmlFor="insights-limite">{t("Limite de sugestões nesta reunião")}</Label>
                <Input
                  id="insights-limite"
                  type="number"
                  min={1}
                  max={100}
                  value={cfg.limite_por_reuniao}
                  onChange={(e) => mudar({ limite_por_reuniao: Number(e.target.value) })}
                />
              </div>
              <Button
                disabled={ocupado || !edicao}
                onClick={() =>
                  void estado
                    .acao({
                      acao: "configurar",
                      configuracao: {
                        ...cfg,
                        sites: cfg.sites.map((s) => s.trim()).filter(Boolean),
                      },
                      revisao: edicao?.revisao ?? dados.revisao,
                    })
                    .then((ok) => {
                      if (ok) setEdicao(null);
                    })
                }
              >
                {t("Salvar configuração")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Escolha o provedor e os modelos das duas tarefas de reunião nas configurações de IA da empresa.",
                )}
              </p>
              <Link href="/app/ai/providers" target="_blank" className="text-accent underline">
                {t("Abrir provedores de IA")}
              </Link>
            </div>
          </details>
        )}
        {dados?.pode_configurar && !historico && (
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {t("Documentos desta reunião")}
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-xs text-muted-foreground">
                {t(
                  "Somente a equipe desta reunião consulta estes anexos. Guardamos o texto extraído, sem publicar no acervo geral. Até dez arquivos de 5 MB.",
                )}
              </p>
              <Label htmlFor="insights-arquivo">{t("Adicionar PDF, TXT, Markdown ou CSV")}</Label>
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
                          void estado.acao({ acao: "reprocessar_documento", documento_id: d.id })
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
          </details>
        )}
        {dados?.pode_conectar_pesquisa && !historico && (
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("Conectar pesquisa cloud")}</summary>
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
                    .executar(() => chamar(base, "/insights/pesquisa", { acao: "salvar", chave }))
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
                        .executar(() => chamar(base, "/insights/pesquisa", { acao: "testar" }))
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
                {t("A gestão conecta a pesquisa; o organizador escolhe as fontes permitidas.")}
              </p>
            </div>
          </details>
        )}
        {!historico && dados?.configuracao.habilitado && (
          <div className="space-y-2">
            <Label htmlFor="insights-trecho">{t("Analisar uma fala concluída")}</Label>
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
            <Button disabled={ocupado || !trecho} onClick={() => void estado.analisar(trecho)}>
              {t("Analisar trecho")}
            </Button>
          </div>
        )}
        {falha?.erro && (
          <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
            {t(ERROS[falha.erro] ?? "A análise não foi concluída. Tente outro trecho.")}
          </p>
        )}
        {dados && !cards.length && (
          <p className="py-4 text-sm text-muted-foreground">
            {t(
              "Perguntas e objeções relevantes aparecerão aqui, em cartões com as fontes consultadas.",
            )}
          </p>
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
            estado={estado}
            fixado={fixado === i.id}
            onFixar={() => setFixado((id) => (id === i.id ? null : i.id))}
          />
        ))}
      </div>
    </div>
  );
}
