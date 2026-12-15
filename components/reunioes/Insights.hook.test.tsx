import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ chamar: vi.fn(), assinar: vi.fn(), t: (s: string) => s }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => m.t }));
vi.mock("./api", () => ({ chamar: m.chamar }));
vi.mock("./insights-tempo-real", () => ({ assinarInsights: m.assinar }));
import { useInsights } from "./Insights";
import { CONFIGURACAO_INSIGHTS, type RetratoInsights } from "@/lib/reunioes/insights/contratos";
const dados: RetratoInsights = {
  configuracao: CONFIGURACAO_INSIGHTS,
  revisao: 1,
  pode_configurar: false,
  pode_conectar_pesquisa: false,
  insights: [],
  trabalhos: [],
  documentos: [],
  participantes: [],
  fontes: [],
  pesquisa_configurada: false,
  limite_atingido: false,
};
beforeEach(() => {
  vi.resetAllMocks();
  m.assinar.mockReturnValue(() => {});
});
describe("leituras de insights respeitam o contexto e a ordem", () => {
  it("mudar de reunião não revela por um instante o retrato anterior", async () => {
    m.chamar.mockResolvedValue(dados);
    const { result, rerender } = renderHook(({ base, aberto }) => useInsights(base, aberto), {
      initialProps: { base: "/api/v1/reunioes/a", aberto: true },
    });
    await waitFor(() => expect(result.current.dados?.revisao).toBe(1));
    rerender({ base: "/api/v1/reunioes/b", aberto: false });
    expect(result.current.dados).toBeNull();
    expect(m.chamar).toHaveBeenCalledTimes(1);
  });
  it("uma resposta antiga não desfaz a leitura feita depois de uma ação", async () => {
    const pendentes: Array<(d: RetratoInsights) => void> = [];
    m.chamar.mockImplementation(
      () => new Promise<RetratoInsights>((resolve) => pendentes.push(resolve)),
    );
    const { result } = renderHook(() => useInsights("/api/v1/reunioes/a", true));
    await waitFor(() => expect(pendentes).toHaveLength(1));
    act(() => {
      void result.current.recarregar();
    });
    await waitFor(() => expect(pendentes).toHaveLength(2));
    await act(async () => pendentes[1]!({ ...dados, revisao: 2 }));
    await waitFor(() => expect(result.current.dados?.revisao).toBe(2));
    await act(async () => pendentes[0]!(dados));
    expect(result.current.dados?.revisao).toBe(2);
  });
});

describe("atualização rápida sem leituras concorrentes", () => {
  it("coalesce uma rajada de notificações e remove a assinatura ao fechar", async () => {
    vi.useFakeTimers();
    const limpar = vi.fn();
    m.assinar.mockReturnValue(limpar);
    m.chamar.mockResolvedValue(dados);
    const { unmount } = renderHook(() => useInsights("/api/v1/reunioes/a", true));
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(m.chamar).toHaveBeenCalledOnce();
      const atualizar = m.assinar.mock.calls[0]![1];
      act(() => {
        atualizar();
        atualizar();
        atualizar();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(m.chamar).toHaveBeenCalledTimes(2);
      unmount();
      expect(limpar).toHaveBeenCalledOnce();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15000);
      });
      expect(m.chamar).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });
  it("durante o processamento confere o resultado a cada segundo mesmo sem realtime", async () => {
    vi.useFakeTimers();
    m.chamar.mockResolvedValue({
      ...dados,
      trabalhos: [{ id: "j", estado: "processando", erro: null, etapa: "respondendo" }],
    });
    const { unmount } = renderHook(() => useInsights("/api/v1/reunioes/a", true));
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(m.chamar).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });
});
