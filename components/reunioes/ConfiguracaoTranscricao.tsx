"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import {
  PROVEDORES_STT,
  type EstadoStt,
  type OpcoesStt,
} from "@/lib/reunioes/transcricao/contratos";
import { chamar } from "./api";

export function ConfiguracaoTranscricao() {
  const t = useT();
  const [aberto, setAberto] = useState(false),
    [estado, setEstado] = useState<EstadoStt | null>(null),
    [erro, setErro] = useState<string | null>(null),
    [mensagem, setMensagem] = useState<string | null>(null),
    [ocupado, setOcupado] = useState(false),
    [chave, setChave] = useState("");
  const [opcoes, setOpcoes] = useState<OpcoesStt>({
    provedor: "deepgram",
    modelo: "nova-3",
    idioma: "pt-BR",
    regiao: "global",
  });
  useEffect(() => {
    if (!aberto) return;
    const a = new AbortController();
    void chamar<EstadoStt>("/api/v1/reunioes/stt", "", undefined, a.signal)
      .then((d) => {
        if (!a.signal.aborted) {
          setEstado(d);
          setOpcoes(d.opcoes);
        }
      })
      .catch((e) => {
        if (!a.signal.aborted)
          setErro(
            e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."),
          );
      });
    return () => a.abort();
  }, [aberto, t]);
  const executar = async (acao: "salvar" | "testar", padrao = false) => {
    setOcupado(true);
    setErro(null);
    setMensagem(null);
    try {
      if (acao === "salvar") {
        const d = await chamar<EstadoStt>("/api/v1/reunioes/stt", "", {
          acao,
          ...opcoes,
          ...(chave ? { chave } : {}),
          usar_padrao: padrao,
        });
        setEstado(d);
        setOpcoes(d.opcoes);
        setChave("");
        setMensagem(t("Configuração salva."));
      } else {
        const d = await chamar<{ mensagem: string }>("/api/v1/reunioes/stt", "", { acao });
        setMensagem(d.mensagem);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."));
    } finally {
      setOcupado(false);
    }
  };
  const p = PROVEDORES_STT.deepgram;
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setChave("");
          setErro(null);
          setMensagem(null);
          setAberto(true);
        }}
      >
        {t("Conectar transcrição")}
      </Button>
      <Dialog
        open={aberto}
        onOpenChange={(a) => {
          setAberto(a);
          if (!a) setChave("");
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Conectar transcrição")}</DialogTitle>
            <DialogDescription>
              {t(
                "Use a chave da empresa ou a configuração padrão da instalação. O provedor cobra o consumo da conta correspondente.",
              )}
            </DialogDescription>
          </DialogHeader>
          {estado && (
            <p className="text-sm">
              {t(
                estado.origem === "empresa"
                  ? "Credencial própria da empresa"
                  : estado.origem === "instalacao"
                    ? "Credencial padrão da instalação"
                    : "Nenhuma credencial conectada",
              )}
              {estado.last4 ? ` · •••• ${estado.last4}` : ""}
            </p>
          )}
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void executar("salvar");
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="stt-provedor">{t("Provedor")}</Label>
              <select
                id="stt-provedor"
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={opcoes.provedor}
                disabled
              >
                <option value="deepgram">Deepgram</option>
              </select>
            </div>
            {(["modelo", "idioma", "regiao"] as const).map((campo) => (
              <div className="space-y-2" key={campo}>
                <Label htmlFor={`stt-${campo}`}>
                  {t(campo === "modelo" ? "Modelo" : campo === "idioma" ? "Idioma" : "Região")}
                </Label>
                <select
                  id={`stt-${campo}`}
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={opcoes[campo]}
                  onChange={(e) => setOpcoes((o) => ({ ...o, [campo]: e.target.value }))}
                >
                  {(campo === "modelo"
                    ? p.modelos
                    : campo === "idioma"
                      ? p.idiomas
                      : Object.keys(p.regioes)
                  ).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <div className="space-y-2">
              <Label htmlFor="stt-chave">{t("Chave da empresa")}</Label>
              <Input
                id="stt-chave"
                type="password"
                autoComplete="new-password"
                value={chave}
                maxLength={1024}
                onChange={(e) => setChave(e.target.value)}
                placeholder={t("Cole uma nova chave para conectar ou substituir")}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Crie uma API key na conta do Deepgram com permissão de transcrição. Salve antes de testar. A chave fica no cofre e nunca é exibida novamente.",
              )}{" "}
              <a
                className="underline"
                href="https://console.deepgram.com"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("Abrir Deepgram")}
              </a>
            </p>
            {erro && (
              <p role="alert" className="text-sm text-error">
                {erro}
              </p>
            )}
            {mensagem && (
              <p role="status" className="text-sm">
                {mensagem}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={ocupado || !estado}>
                {t("Salvar chave da empresa")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={ocupado || !estado?.configurado}
                onClick={() => void executar("testar")}
              >
                {t("Testar credencial salva")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={ocupado || !estado || estado.origem !== "empresa"}
                onClick={() => void executar("salvar", true)}
              >
                {t("Usar padrão da instalação")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
