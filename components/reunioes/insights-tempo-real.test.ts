import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  channel: vi.fn(),
  remove: vi.fn(),
  on: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: m.auth,
  createClient: () => ({ channel: m.channel, removeChannel: m.remove }),
}));
import { assinarInsights } from "./insights-tempo-real";
const base = "/api/v1/reunioes/00000000-0000-4000-8000-000000000001";
beforeEach(() => {
  vi.resetAllMocks();
  const canal = { on: m.on, subscribe: m.subscribe };
  m.channel.mockReturnValue(canal);
  m.on.mockReturnValue(canal);
  m.auth.mockResolvedValue(undefined);
});
describe("notificação privada sem conteúdo de reunião", () => {
  it("autentica antes de entrar e reconcilia ao reconectar", async () => {
    const atualizar = vi.fn(),
      conexao = vi.fn();
    const limpar = assinarInsights(base, atualizar, conexao);
    await vi.waitFor(() => expect(m.subscribe).toHaveBeenCalled());
    expect(m.channel).toHaveBeenCalledWith(
      "reunioes-insights:00000000-0000-4000-8000-000000000001",
      { config: { private: true } },
    );
    m.subscribe.mock.calls[0]![0]("SUBSCRIBED");
    expect(conexao).toHaveBeenCalledWith(true);
    expect(atualizar).toHaveBeenCalledOnce();
    limpar();
    expect(m.remove).toHaveBeenCalledOnce();
  });
  it("fechar enquanto autentica não cria canal órfão", async () => {
    let liberar!: () => void;
    m.auth.mockImplementation(
      () =>
        new Promise<void>((r) => {
          liberar = r;
        }),
    );
    const limpar = assinarInsights(base, vi.fn(), vi.fn());
    limpar();
    liberar();
    await Promise.resolve();
    expect(m.channel).not.toHaveBeenCalled();
  });
  it("falha de autenticação deixa a leitura de reserva disponível", async () => {
    m.auth.mockRejectedValue(new Error("indisponivel"));
    const conexao = vi.fn();
    assinarInsights(base, vi.fn(), conexao);
    await vi.waitFor(() => expect(conexao).toHaveBeenCalledWith(false));
    expect(m.channel).not.toHaveBeenCalled();
  });
});
