"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { chamar } from "./api";

export function useApoioAutomatico(base: string, ativo: boolean) {
  const t = useT();
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!ativo) return;
    const abort = new AbortController();
    void chamar<{ transcricao: "preparada" | "desativada" | "sem_provedor" }>(
      base,
      "/insights",
      { acao: "iniciar_apoio" },
      abort.signal,
    )
      .then((resultado) => {
        if (!abort.signal.aborted)
          setErro(
            resultado.transcricao === "sem_provedor"
              ? t(
                  "Conecte um provedor em Configurar reuniões para iniciar a transcrição automática.",
                )
              : null,
          );
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setErro(
            t(
              "Não foi possível preparar o apoio automático. Tente novamente ou abra as configurações.",
            ),
          );
      });
    return () => abort.abort();
  }, [base, ativo, tentativa, t]);
  return { erro, repetir: () => setTentativa((n) => n + 1) };
}
