// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
const m = vi.hoisted(() => ({ estado: vi.fn(), decidir: vi.fn(), query: vi.fn() }));
vi.mock("./pool", () => ({ estadoDaTarefaNoPool: m.estado, registrarFalhaQuePedeAcao: vi.fn() }));
vi.mock("./ponto", () => ({ decidirNoPonto: m.decidir }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
import { classificarReuniao } from "./reunioes";
const pool = { query: m.query } as unknown as pg.Pool;
const entrada = {
  organizationId: "reunioes-teste",
  fala: "Qual é o prazo?",
  contexto: [],
  referencias: [],
};
function resultado(ambiguo = 0.01, multiplas = 0.01, confianca = 0.99) {
  return {
    ok: true,
    modelo: "jev-1.13.0",
    latenciaMs: 250,
    uso: { tokensDeEntrada: 100, tokensDeSaida: 0 },
    respostas: {
      tipo: {
        tipo: "choice",
        escolha: "pergunta",
        confianca,
        probabilidades: { pergunta: confianca },
      },
      assunto: {
        tipo: "choice",
        escolha: "prazo",
        confianca: 0.99,
        probabilidades: { prazo: 0.99 },
      },
      ambiguo: { tipo: "noul", noul: ambiguo },
      multiplas: { tipo: "noul", noul: multiplas },
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  m.estado.mockResolvedValue("decidindo");
  m.decidir.mockResolvedValue(resultado());
  m.query.mockResolvedValue({ rows: [] });
});
describe("JEV identifica oportunidades sem gerar texto", () => {
  it("probabilidade ausente não vira confiança zero: usa a reserva", async () => {
    const r = resultado();
    r.respostas.tipo.probabilidades = {} as typeof r.respostas.tipo.probabilidades;
    m.decidir.mockResolvedValue(r);
    expect(await classificarReuniao(pool, entrada)).toEqual({
      decisao: null,
      motivo: "resposta_ilegivel",
    });
    expect(m.query).not.toHaveBeenCalled();
  });
  it("desligado não manda a conversa ao fornecedor", async () => {
    m.estado.mockResolvedValue("desligada");
    expect((await classificarReuniao(pool, entrada)).decisao).toBeNull();
    expect(m.decidir).not.toHaveBeenCalled();
  });
  it("observando registra o sinal, mas não decide", async () => {
    m.estado.mockResolvedValue("observando");
    expect((await classificarReuniao(pool, entrada)).decisao?.utilizavel).toBe(false);
    expect(m.query).toHaveBeenCalled();
  });
  it.each([
    [0.8, 0.01, 0.99],
    [0.01, 0.8, 0.99],
    [0.01, 0.01, 0.8],
  ])("ambiguidade %s, multiplicidade %s e confiança %s exigem reserva", async (a, b, c) => {
    m.decidir.mockResolvedValue(resultado(a, b, c));
    expect((await classificarReuniao(pool, entrada)).decisao?.utilizavel).toBe(false);
  });
  it("uma oportunidade inequívoca pode seguir para a busca", async () => {
    expect((await classificarReuniao(pool, entrada)).decisao?.utilizavel).toBe(true);
    expect(m.decidir.mock.calls[0]?.[0]).toMatchObject({
      ponto: "reunioes_detectar_oportunidade",
      tetoMs: 1500,
    });
  });
  it.each([[0.01, 0.01, 0.92, "baixa_confianca"], [0.3, 0.01, 0.99, "referencia_ambigua"], [0.01, 0.3, 0.99, "multiplas_oportunidades"]] as const)("distingue o motivo de reserva: %s/%s/%s", async (a, b, c, motivo) => {
    m.decidir.mockResolvedValue(resultado(a, b, c));
    expect((await classificarReuniao(pool, entrada)).motivo).toBe(motivo);
  });
});
