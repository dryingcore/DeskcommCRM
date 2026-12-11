"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
export function TesteSttInstalacao() {
  const t = useT(),
    [mensagem, setMensagem] = useState(""),
    [ocupado, setOcupado] = useState(false);
  return (
    <div className="space-y-2 border-t pt-3">
      <Button
        variant="secondary"
        disabled={ocupado}
        onClick={async () => {
          setOcupado(true);
          try {
            const r = await apiClient.post<{ data: { mensagem: string } }>(
              "/api/v1/admin/reunioes-transcricao",
              {},
            );
            setMensagem(r.data.mensagem);
          } catch (e) {
            setMensagem(
              e instanceof Error ? e.message : t("Não foi possível concluir. Tente novamente."),
            );
          } finally {
            setOcupado(false);
          }
        }}
      >
        {t("Testar transcrição da instalação")}
      </Button>
      {mensagem && (
        <p role="status" className="text-sm">
          {mensagem}
        </p>
      )}
    </div>
  );
}
