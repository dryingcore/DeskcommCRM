"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DisconnectReason } from "livekit-client";
import { LiveKitRoom } from "@livekit/components-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { chamar } from "./api";
import { Preparacao, type EscolhasMidia } from "./Preparacao";
import { PrepararInsights } from "./Insights";
import { Chamada } from "./Chamada";
import type { CredenciaisSala, RetratoReuniao } from "@/lib/reunioes/contratos";

export function SalaReuniao({
  id,
  convite,
  permitirInsights = false,
}: {
  id?: string;
  convite?: string;
  permitirInsights?: boolean;
}) {
  const t = useT();
  const base = convite ? `/api/public/reunioes/${convite}` : `/api/v1/reunioes/${id}`;
  const [titulo, setTitulo] = useState(t("Reunião"));
  const [estado, setEstado] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, setPendente] = useState(false);
  const [credenciais, setCredenciais] = useState<CredenciaisSala | null>(null);
  const [escolhas, setEscolhas] = useState<EscolhasMidia | null>(null);
  const [saiu, setSaiu] = useState(false);
  const vivo = useRef(true);
  const saidaRegistrada = useRef(false);
  useEffect(() => {
    vivo.current = true;
    const abort = new AbortController();
    void chamar<{ titulo?: string; estado?: string; reuniao?: RetratoReuniao["reuniao"] }>(
      base,
      "",
      undefined,
      abort.signal,
    )
      .then((d) => {
        setTitulo(d.titulo ?? d.reuniao?.titulo ?? t("Reunião"));
        setEstado(d.estado ?? d.reuniao?.estado ?? "");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setErro(e.message);
      });
    return () => {
      vivo.current = false;
      abort.abort();
    };
  }, [base, t]);
  const entrar = async (nome: string, midia: EscolhasMidia) => {
    setPendente(true);
    setErro(null);
    try {
      const acesso = await chamar<CredenciaisSala>(base, "/entrar", convite ? { nome } : {});
      if (vivo.current) {
        setEscolhas(midia);
        saidaRegistrada.current = false;
        setCredenciais(acesso);
        setSaiu(false);
      }
    } catch (e) {
      if (vivo.current)
        setErro(e instanceof Error ? e.message : t("Não foi possível entrar. Tente novamente."));
    } finally {
      if (vivo.current) setPendente(false);
    }
  };
  const sair = useCallback(() => {
    if (saidaRegistrada.current) return;
    saidaRegistrada.current = true;
    setCredenciais(null);
    setSaiu(true);
    void chamar(base, "/sair", {}).catch(() => {});
  }, [base]);
  if (estado === "encerrada" || estado === "encerrando")
    return (
      <div className="mx-auto max-w-xl space-y-4 p-8 text-center">
        <h1 className="text-2xl font-bold">{titulo}</h1>
        <p>{t("Esta reunião foi encerrada.")}</p>
        <Link href={convite ? "/" : "/app/reunioes"} className="text-accent underline">
          {t("Voltar")}
        </Link>
      </div>
    );
  if (saiu)
    return (
      <div className="mx-auto max-w-xl space-y-5 p-8 text-center">
        <h1 className="text-2xl font-bold">{t("Você saiu da reunião")}</h1>
        <p className="text-muted-foreground">{titulo}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button
            onClick={() => {
              setSaiu(false);
              setErro(null);
            }}
          >
            {t("Entrar novamente")}
          </Button>
          {!convite && (
            <Button asChild variant="secondary">
              <Link href="/app/reunioes">{t("Voltar às reuniões")}</Link>
            </Button>
          )}
        </div>
      </div>
    );
  if (!credenciais || !escolhas)
    return (
      <div className="space-y-3">
        <Preparacao
          titulo={titulo}
          convidado={!!convite}
          pendente={pendente}
          erro={erro}
          onEntrar={(nome, midia) => void entrar(nome, midia)}
        />
        {permitirInsights && !convite && (
          <div className="flex justify-center pb-4">
            <PrepararInsights base={base} />
          </div>
        )}
      </div>
    );
  return (
    <LiveKitRoom
      token={credenciais.token}
      serverUrl={credenciais.url}
      connect
      audio={escolhas.microfone ? { deviceId: escolhas.audioId || undefined } : false}
      video={escolhas.camera ? { deviceId: escolhas.videoId || undefined } : false}
      options={{ adaptiveStream: true, dynacast: true }}
      onDisconnected={(motivo) => {
        if (motivo === DisconnectReason.ROOM_DELETED) setEstado("encerrada");
        sair();
      }}
      onError={() =>
        setErro(
          t(
            "Não foi possível conectar a mídia. Confira sua rede e as permissões dos dispositivos.",
          ),
        )
      }
      className="min-h-0 flex-1"
    >
      <Chamada
        titulo={titulo}
        base={base}
        convidado={!!convite}
        participanteId={credenciais.participante_id}
        erroInicial={erro}
        permitirInsights={permitirInsights}
      />
    </LiveKitRoom>
  );
}
