import { createClient, prepareRealtimeAuthentication } from "@/lib/supabase/browser";

/** Somente invalidação. O conteúdo sempre volta pela API, que revalida acesso. */
export function assinarInsights(
  base: string,
  atualizar: () => void,
  conexao: (ativa: boolean) => void,
) {
  const id = /\/reunioes\/([0-9a-f-]{36})$/i.exec(base)?.[1];
  if (!id) return () => {};
  let encerrado = false;
  let limpar: (() => void) | undefined;
  void prepareRealtimeAuthentication()
    .then(() => {
      if (encerrado) return;
      const client = createClient();
      const canal = client.channel(`reunioes-insights:${id}`, { config: { private: true } });
      limpar = () => {
        void client.removeChannel(canal);
      };
      canal.on("broadcast", { event: "atualizado" }, atualizar).subscribe((status: string) => {
        if (encerrado) return;
        conexao(status === "SUBSCRIBED");
        // Reconexão pode ter perdido notificações; reconciliar com a API.
        if (status === "SUBSCRIBED") atualizar();
      });
    })
    .catch(() => {
      if (!encerrado) conexao(false);
    });
  return () => {
    encerrado = true;
    limpar?.();
  };
}
