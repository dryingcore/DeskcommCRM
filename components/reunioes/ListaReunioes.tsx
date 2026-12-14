"use client";
import { PrepararInsights } from "./Insights";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarBlank,
  ChatsCircle,
  Copy,
  Gear,
  MagnifyingGlass,
  Plus,
  VideoCamera,
  Users,
  ShieldCheck,
} from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { randomId } from "@/lib/random-id";
import { copyToClipboard } from "@/lib/clipboard";
import { apiClient } from "@/lib/api/client";
import {
  juntarMensagens,
  type Configuracao,
  type Mensagem,
  type Reuniao,
  type RetratoReuniao,
} from "@/lib/reunioes/contratos";
import { chamar } from "./api";
import { ConfiguracaoTranscricao } from "./ConfiguracaoTranscricao";
import { HistoricoTranscricao } from "./Transcricao";
const ESTADOS = {
  planejada: "Agendada",
  aberta: "Em andamento",
  encerrando: "Encerramento pendente",
  encerrada: "Encerrada",
} as const;
export function ListaReunioes({
  podeCriar,
  podeConfigurar,
  usuarioId,
  administra,
  contatoId,
}: {
  podeCriar: boolean;
  podeConfigurar: boolean;
  usuarioId: string;
  administra: boolean;
  contatoId?: string;
}) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const [cursor, setCursor] = useState<string | null>(null);
  const [lista, setLista] = useState<Reuniao[]>([]);
  const [cfg, setCfg] = useState<Configuracao | null>(null);
  const [rascunho, setRascunho] = useState<Configuracao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [criando, setCriando] = useState(false);
  const [configurando, setConfigurando] = useState(false);
  const [pendente, setPendente] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("todas");
  const [titulo, setTitulo] = useState("");
  const [data, setData] = useState("");
  const [link, setLink] = useState("");
  const [selecionada, setSelecionada] = useState<Reuniao | null>(null);
  const [historico, setHistorico] = useState<RetratoReuniao | null>(null);
  const chave = useRef(randomId());
  const carregar = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const d = await chamar<{
          reunioes: Reuniao[];
          configuracao: Configuracao;
          cursor: string | null;
        }>("/api/v1/reunioes", contatoId ? `?contato_id=${contatoId}` : "", undefined, signal);
        setLista(d.reunioes);
        setCursor(d.cursor);
        setCfg(d.configuracao);
        setErro(null);
      } catch (e) {
        if (!signal?.aborted)
          setErro(e instanceof Error ? e.message : t("Não foi possível carregar as reuniões."));
      } finally {
        if (!signal?.aborted) setCarregando(false);
      }
    },
    [t, contatoId],
  );
  useEffect(() => {
    const a = new AbortController();
    queueMicrotask(() => {
      if (!a.signal.aborted) void carregar(a.signal);
    });
    return () => a.abort();
  }, [carregar]);
  const executar = async (fn: () => Promise<void>) => {
    setPendente(true);
    setErro(null);
    try {
      await fn();
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."));
    } finally {
      setPendente(false);
    }
  };
  const criar = () =>
    executar(async () => {
      const r = await chamar<Reuniao>("/api/v1/reunioes", "", {
        titulo,
        chave: chave.current,
        ...(contatoId ? { contato_id: contatoId } : {}),
        ...(data ? { agendada_em: new Date(data).toISOString() } : {}),
      });
      setCriando(false);
      setTitulo("");
      setData("");
      chave.current = randomId();
      await carregar();
      window.location.assign(`/app/reunioes/${r.id}`);
    });
  const convidar = (r: Reuniao) =>
    executar(async () => {
      const c = await chamar<{ convite: string }>(`/api/v1/reunioes/${r.id}`, "/convites", {});
      setLink(`${window.location.origin}/reunioes/convite/${c.convite}`);
    });
  const ver = (r: Reuniao) =>
    executar(async () => {
      setSelecionada(r);
      setHistorico(await chamar<RetratoReuniao>(`/api/v1/reunioes/${r.id}`, ""));
    });
  const anteriores = () =>
    executar(async () => {
      const primeira = historico?.mensagens[0];
      if (!primeira || !selecionada) return;
      const d = await chamar<RetratoReuniao>(
        `/api/v1/reunioes/${selecionada.id}`,
        `?antes=${primeira.id}`,
      );
      setHistorico((atual) =>
        atual
          ? {
              ...atual,
              mensagens: juntarMensagens(atual.mensagens, d.mensagens),
              tem_anteriores: d.tem_anteriores,
            }
          : d,
      );
    });
  const normalizar = (valor: string) =>
    valor
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase();
  const termo = normalizar(busca.trim());
  const visiveis = lista.filter(
    (r) =>
      normalizar(r.titulo).includes(termo) &&
      (filtro === "todas" ||
        r.estado === filtro ||
        (filtro === "aberta" && r.estado === "encerrando")),
  );
  return (
    <div data-reunioes-lista className="w-full min-w-0 space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Reuniões")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Converse com a equipe e seus convidados, com tudo no mesmo lugar.")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {podeConfigurar && (
            <Button
              variant="secondary"
              disabled={!cfg}
              onClick={() => {
                setRascunho(cfg);
                setConfigurando(true);
              }}
            >
              <Gear />
              {t("Configurar")}
            </Button>
          )}
          {podeCriar && (
            <Button
              disabled={!cfg?.habilitado || !cfg.servidor_pronto}
              onClick={() => setCriando(true)}
            >
              <Plus />
              {t("Nova reunião")}
            </Button>
          )}
        </div>
      </header>
      {erro && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-error/30 bg-error/10 p-4 text-sm text-error"
        >
          <p>{erro}</p>
          <Button variant="secondary" onClick={() => void carregar()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      )}
      {cfg && (!cfg.habilitado || !cfg.servidor_pronto) && (
        <div role="status" className="rounded-lg border bg-surface-elevated p-5">
          <h2 className="font-semibold">
            {!cfg.habilitado
              ? t("Ative as reuniões nesta empresa")
              : t("Falta conectar o servidor de reuniões")}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {!cfg.habilitado
              ? t("Quem administra a empresa pode ativar o recurso em Configurar.")
              : t(
                  "Peça a quem administra a instalação para configurar o LiveKit. O restante do CRM continua disponível.",
                )}
          </p>
        </div>
      )}
      {lista.length > 0 && (
        <div
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
          role="search"
          aria-label={t("Filtrar reuniões")}
        >
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Label htmlFor="busca-reunioes" className="sr-only">
              {t("Buscar por assunto")}
            </Label>
            <MagnifyingGlass
              size={18}
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="busca-reunioes"
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder={t("Buscar por assunto")}
              className="pl-10"
            />
          </div>
          <Select value={filtro} onValueChange={setFiltro}>
            <SelectTrigger className="w-full sm:w-52" aria-label={t("Estado da reunião")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">{t("Todas as reuniões")}</SelectItem>
              <SelectItem value="aberta">{t("Em andamento")}</SelectItem>
              <SelectItem value="planejada">{t("Agendadas")}</SelectItem>
              <SelectItem value="encerrada">{t("Encerradas")}</SelectItem>
            </SelectContent>
          </Select>
          {(busca || filtro !== "todas") && (
            <Button
              variant="ghost"
              onClick={() => {
                setBusca("");
                setFiltro("todas");
              }}
            >
              {t("Limpar filtros")}
            </Button>
          )}
        </div>
      )}
      {carregando ? (
        <p role="status" className="py-16 text-center text-muted-foreground">
          {t("Carregando reuniões…")}
        </p>
      ) : lista.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <VideoCamera size={40} weight="duotone" className="mx-auto text-accent" aria-hidden />
          <h2 className="mt-4 text-lg font-semibold">{t("A próxima conversa começa aqui")}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            {t("Crie uma reunião para conversar com sua equipe ou receber um convidado por link.")}
          </p>
        </div>
      ) : (
        <section
          aria-label={t("Lista de reuniões")}
          className="overflow-hidden rounded-lg border bg-surface"
        >
          {visiveis.length === 0 ? (
            <div role="status" className="space-y-2 px-5 py-12 text-center">
              <MagnifyingGlass
                size={28}
                className="mx-auto mb-3 text-muted-foreground"
                aria-hidden
              />
              <h2 className="font-semibold">{t("Nenhuma reunião encontrada")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("Tente outro assunto ou limpe os filtros para ver as reuniões.")}
              </p>
            </div>
          ) : (
            <div className="divide-y">
              {visiveis.map((r) => (
                <article
                  key={r.id}
                  className="flex min-w-0 flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:p-5"
                >
                  <div className="flex min-w-0 items-start gap-3 lg:items-center">
                    <div
                      className={
                        r.estado === "aberta"
                          ? "flex size-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent"
                          : "flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-elevated text-muted-foreground"
                      }
                    >
                      <VideoCamera size={22} weight="duotone" aria-hidden />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <h2 className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                          {r.titulo}
                        </h2>
                        <Badge
                          className="shrink-0"
                          variant={
                            r.estado === "aberta"
                              ? "default"
                              : r.estado === "encerrando"
                                ? "warning"
                                : r.estado === "planejada"
                                  ? "info"
                                  : "neutral"
                          }
                        >
                          {t(ESTADOS[r.estado])}
                        </Badge>
                      </div>
                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                        <CalendarBlank size={14} aria-hidden />
                        <span>{r.agendada_em ? t("Agendada para") : t("Criada em")}</span>
                        <time dateTime={r.agendada_em ?? r.criada_em}>
                          {new Date(r.agendada_em ?? r.criada_em).toLocaleString(idioma, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </time>
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {r.estado !== "encerrada" && r.estado !== "encerrando" && (
                      <>
                        <Button asChild variant="secondary" size="sm">
                          <Link href={`/app/reunioes/${r.id}`}>
                            <VideoCamera aria-hidden />
                            {t("Abrir reunião")}
                          </Link>
                        </Button>
                        {(administra || r.criador_id === usuarioId) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pendente}
                            onClick={() => void convidar(r)}
                          >
                            {t("Convidar")}
                          </Button>
                        )}
                      </>
                    )}
                    {podeCriar && (administra || r.criador_id === usuarioId) && (
                      <PrepararInsights
                        base={`/api/v1/reunioes/${r.id}`}
                        historico={r.estado === "encerrada" || r.estado === "encerrando"}
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void ver(r)}
                      disabled={pendente}
                    >
                      <ChatsCircle aria-hidden />
                      {t("Histórico")}
                    </Button>
                    {r.estado === "encerrando" && (administra || r.criador_id === usuarioId) && (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={pendente}
                        onClick={() =>
                          void executar(async () => {
                            await chamar(`/api/v1/reunioes/${r.id}`, "/encerrar", {});
                            await carregar();
                          })
                        }
                      >
                        {t("Concluir encerramento")}
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {cursor && (busca.trim() || filtro !== "todas") && (
        <p className="text-sm text-muted-foreground">
          {t("Há mais reuniões. Carregue mais para ampliar a busca.")}
        </p>
      )}

      {cursor && (
        <Button
          variant="secondary"
          disabled={pendente}
          onClick={() =>
            void executar(async () => {
              const ultima = lista.at(-1);
              if (!ultima) return;
              const d = await chamar<{ reunioes: Reuniao[]; cursor: string | null }>(
                "/api/v1/reunioes",
                `?cursor=${encodeURIComponent(cursor ?? "")}${contatoId ? `&contato_id=${contatoId}` : ""}`,
              );
              setLista((l) => [...l, ...d.reunioes]);
              setCursor(d.cursor);
            })
          }
        >
          {t("Carregar mais reuniões")}
        </Button>
      )}
      <Dialog open={criando} onOpenChange={setCriando}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader className="border-b pb-5">
            <div className="mb-2 flex size-11 items-center justify-center rounded-lg bg-accent-soft text-accent">
              <VideoCamera size={24} weight="duotone" aria-hidden />
            </div>
            <DialogTitle>{t("Nova reunião")}</DialogTitle>
            <DialogDescription>
              {t("A equipe poderá entrar pelo CRM. Gere um convite para receber pessoas de fora.")}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void criar();
            }}
            className="space-y-5"
          >
            <div className="space-y-2">
              <Label htmlFor="titulo-reuniao">{t("Assunto da reunião")}</Label>
              <Input
                id="titulo-reuniao"
                autoFocus
                required
                maxLength={160}
                placeholder={t("Ex.: Apresentação da proposta")}
                value={titulo}
                onChange={(e) => {
                  setTitulo(e.target.value);
                  chave.current = randomId();
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="data-reuniao" className="flex items-center gap-2">
                <CalendarBlank size={16} aria-hidden />
                {t("Data e hora (opcional)")}
              </Label>
              <Input
                type="datetime-local"
                id="data-reuniao"
                value={data}
                aria-describedby="data-reuniao-ajuda"
                onChange={(e) => {
                  setData(e.target.value);
                  chave.current = randomId();
                }}
              />
              <p id="data-reuniao-ajuda" className="text-xs leading-relaxed text-muted-foreground">
                {t("Deixe em branco para começar quando quiser.")}
              </p>
            </div>
            <div className="space-y-3 rounded-lg border bg-surface-elevated p-4">
              <div className="flex items-start gap-2.5">
                <Users
                  size={18}
                  weight="duotone"
                  className="mt-0.5 shrink-0 text-accent"
                  aria-hidden
                />
                <div className="space-y-1">
                  <p className="text-sm font-medium">{t("Equipe e convidados")}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(
                      "Depois de criar, compartilhe um convite com quem vai participar de fora do CRM.",
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 border-t pt-3">
                <ShieldCheck
                  size={18}
                  weight="duotone"
                  className="mt-0.5 shrink-0 text-accent"
                  aria-hidden
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    "Quando configurados, transcrição e insights iniciam com a entrada do organizador. Você pode ajustar ou pausar durante a reunião.",
                  )}
                </p>
              </div>
            </div>
            {erro && (
              <p role="alert" className="text-sm text-error">
                {erro}
              </p>
            )}
            <DialogFooter className="border-t pt-4">
              <Button type="button" variant="ghost" onClick={() => setCriando(false)}>
                {t("Cancelar")}
              </Button>
              <Button type="submit" disabled={pendente || !titulo.trim()}>
                {pendente ? t("Criando…") : t("Criar reunião")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!link}
        onOpenChange={(aberto) => {
          if (!aberto) setLink("");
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
          <Input aria-label={t("Link do convite")} readOnly value={link} />
          <Button
            onClick={() =>
              void executar(async () => {
                if (!(await copyToClipboard(link)))
                  throw new Error(t("Selecione o link e copie manualmente."));
              })
            }
          >
            <Copy />
            {t("Copiar link")}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={configurando} onOpenChange={setConfigurando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Configurar reuniões")}</DialogTitle>
            <DialogDescription>
              {t(
                "Ative o recurso para esta empresa e escolha por quanto tempo guardar o chat e a transcrição das reuniões encerradas.",
              )}
            </DialogDescription>
          </DialogHeader>
          {rascunho && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void executar(async () => {
                  await apiClient.patch("/api/v1/reunioes/configuracao", {
                    habilitado: rascunho.habilitado,
                    retencao_dias: rascunho.retencao_dias,
                    transcricao_habilitada: !!rascunho.transcricao_habilitada,
                  });
                  setConfigurando(false);
                  await carregar();
                });
              }}
            >
              <label className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={rascunho.habilitado}
                  onChange={(e) =>
                    setRascunho((c) => (c ? { ...c, habilitado: e.target.checked } : c))
                  }
                />
                {t("Ativar reuniões nesta empresa")}
              </label>
              <label className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={!!rascunho.transcricao_habilitada}
                  onChange={(e) =>
                    setRascunho((c) => (c ? { ...c, transcricao_habilitada: e.target.checked } : c))
                  }
                />
                {t("Permitir transcrição nesta empresa")}
              </label>
              <ConfiguracaoTranscricao />
              <div className="space-y-2">
                <Label htmlFor="retencao-reuniao">{t("Guardar histórico por quantos dias?")}</Label>
                <Input
                  id="retencao-reuniao"
                  type="number"
                  min={1}
                  max={3650}
                  value={rascunho.retencao_dias}
                  onChange={(e) =>
                    setRascunho((c) => (c ? { ...c, retencao_dias: Number(e.target.value) } : c))
                  }
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {rascunho.servidor_pronto
                  ? t("Servidor de reuniões configurado.")
                  : t("Servidor de reuniões ainda não configurado pela instalação.")}
              </p>
              {erro && (
                <p role="alert" className="text-sm text-error">
                  {erro}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setConfigurando(false)}>
                  {t("Cancelar")}
                </Button>
                <Button type="submit" disabled={pendente}>
                  {t("Salvar")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!selecionada}
        onOpenChange={(aberto) => {
          if (!aberto) {
            setSelecionada(null);
            setHistorico(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{selecionada?.titulo ?? t("Histórico")}</DialogTitle>
            <DialogDescription>{t("Participantes e mensagens deste encontro.")}</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[60dvh]">
            <div className="space-y-4 pr-4">
              {historico && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {historico.participantes.map((p) => p.nome).join(" · ") ||
                      t("Ninguém entrou nesta reunião.")}
                  </p>
                  {historico.tem_anteriores && (
                    <Button variant="ghost" disabled={pendente} onClick={() => void anteriores()}>
                      {t("Carregar mensagens anteriores")}
                    </Button>
                  )}
                  <Historico mensagens={historico.mensagens} />
                  {selecionada && (
                    <HistoricoTranscricao
                      key={selecionada.id}
                      base={`/api/v1/reunioes/${selecionada.id}`}
                    />
                  )}
                  {historico.pode_encerrar && selecionada?.estado !== "encerrada" && (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void executar(async () => {
                          await chamar(`/api/v1/reunioes/${selecionada?.id}`, "/revogar", {});
                          setSelecionada(null);
                        })
                      }
                    >
                      {t("Revogar convites externos")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function Historico({ mensagens }: { mensagens: Mensagem[] }) {
  const t = useT();
  return mensagens.length ? (
    <div className="space-y-3">
      {mensagens.map((m) => (
        <div key={m.id} className="rounded-md bg-surface-elevated p-3 text-sm">
          <p className="mb-1 text-xs text-muted-foreground">
            {m.nome} · {new Date(m.criada_em).toLocaleString()}
          </p>
          <p className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap">
            {m.texto ?? t("Mensagem removida")}
          </p>
        </div>
      ))}
    </div>
  ) : (
    <p className="py-8 text-center text-sm text-muted-foreground">
      {t("Nenhuma mensagem neste encontro.")}
    </p>
  );
}
