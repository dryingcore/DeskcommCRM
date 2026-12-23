// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
const m = vi.hoisted(() => ({
  estado: vi.fn(),
  decidir: vi.fn(),
  query: vi.fn(),
  tentar: vi.fn(),
  falha: vi.fn(),
  sucesso: vi.fn(),
  acao: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("./pool", () => ({ estadoDaTarefaNoPool: m.estado, registrarFalhaQuePedeAcao: m.acao }));
vi.mock("./ponto", () => ({ decidirNoPonto: m.decidir }));
vi.mock("./disjuntor", () => ({
  podeTentar: m.tentar,
  registrarFalha: m.falha,
  registrarSucesso: m.sucesso,
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: m.warn, info: m.info } }));
import { validarCorrespondenciaFaq } from "./reunioes-faq";
const pool = { query: m.query } as unknown as pg.Pool;
const entrada = {
  organizationId: "org-faq",
  fala: "Qual é o horário de atendimento?",
  contexto: [],
  referencias: [],
  trabalhoId: "job",
  candidatas: [{ pergunta: "Como funciona o suporte?", resposta: "Das 8h às 18h." }],
};
function resultado() {
  return {
    ok: true,
    modelo: "jev-teste",
    latenciaMs: 450,
    uso: { tokensDeEntrada: 120, tokensDeSaida: 0 },
    respostas: {
      tipo: {
        tipo: "choice",
        escolha: "pergunta",
        confianca: 0.99,
        probabilidades: { pergunta: 0.99 },
      },
      candidata: {
        tipo: "choice",
        escolha: "faq_0",
        confianca: 0.99,
        probabilidades: { faq_0: 0.99 },
      },
      intencao: { tipo: "noul", noul: 0.99 },
      entidade: { tipo: "noul", noul: 0.99 },
      condicoes: { tipo: "noul", noul: 0.99 },
      contexto: { tipo: "noul", noul: 0.99 },
      ambiguo: { tipo: "noul", noul: 0.01 },
      multiplas: { tipo: "noul", noul: 0.01 },
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  m.estado.mockResolvedValue("decidindo");
  m.tentar.mockReturnValue(true);
  m.decidir.mockResolvedValue(resultado());
  m.query.mockResolvedValue({ rows: [] });
  m.acao.mockResolvedValue(null);
});
describe("JEV confere FAQ e intenção na mesma chamada", () => {
  it("autoriza somente uma candidata e registra o custo pelo ponto existente", async () => {
    expect(await validarCorrespondenciaFaq(pool, entrada)).toEqual({
      indice: 0,
      tipo: "pergunta",
      motivo: "faq_semantica_confirmada",
      latenciaMs: 450,
    });
    expect(m.decidir).toHaveBeenCalledTimes(1);
    expect(m.decidir.mock.calls[0]?.[0]).toMatchObject({
      ponto: "reunioes_detectar_oportunidade",
      tetoMs: 1500,
      estado: { fala: entrada.fala },
    });
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("insert into public.llm_calls"),
      expect.arrayContaining(["org-faq", "jev-teste", "jev"]),
    );
    expect(JSON.stringify(m.query.mock.calls)).not.toContain(entrada.fala);
  });
  it("o trabalho de insight nunca é escrito na FK da job_queue e mantém correlação com a chamada", async () => {
    const trabalhoId = "00000000-0000-4000-8000-000000000123";
    m.query.mockImplementation(async (sql: string, valores: unknown[]) => {
      if (/\bjob_id\b/.test(sql) || valores.includes(trabalhoId)) {
        throw Object.assign(new Error("FK sintética da job_queue"), { code: "23503" });
      }
      return { rows: [{ id: "chamada-faq" }] };
    });
    expect((await validarCorrespondenciaFaq(pool, { ...entrada, trabalhoId })).indice).toBe(0);
    expect(m.warn).not.toHaveBeenCalled();
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_faq_conferida",
      expect.objectContaining({
        trabalho_id: trabalhoId,
        chamada_id: "chamada-faq",
        aceita: true,
        criterios_recusados: [],
      }),
    );
  });
  it("recusa registra os scores e todos os critérios que ficaram fora dos cortes", async () => {
    const r = resultado();
    r.respostas.entidade.noul = 0.92;
    r.respostas.condicoes.noul = 0.94;
    r.respostas.ambiguo.noul = 0.08;
    r.respostas.multiplas.noul = 0.07;
    r.respostas.candidata.probabilidades.faq_0 = 0.94;
    r.respostas.tipo.probabilidades.pergunta = 0.93;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).motivo).toBe("faq_semantica_incerta");
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_faq_conferida",
      expect.objectContaining({
        aceita: false,
        corte_minimo: 0.95,
        corte_maximo_ambiguidade: 0.05,
        pontuacoes: expect.objectContaining({
          entidade: 0.92,
          condicoes: 0.94,
          ambiguo: 0.08,
          multiplas: 0.07,
          probabilidade_candidata: 0.94,
          probabilidade_tipo: 0.93,
        }),
        criterios_recusados: [
          "confianca_tipo",
          "confianca_candidata",
          "entidade",
          "condicoes",
          "ambiguo",
          "multiplas",
        ],
      }),
    );
  });
  it("logs e parâmetros de persistência não contêm fala, contexto, FAQ ou rótulo inventado", async () => {
    const marcador = "conteudo-sintetico-restrito";
    const r = resultado();
    r.respostas.candidata.escolha = marcador;
    m.decidir.mockResolvedValue(r);
    await validarCorrespondenciaFaq(pool, {
      ...entrada,
      fala: marcador,
      contexto: [{ texto: marcador }],
      referencias: [{ nome: marcador }],
      candidatas: [{ pergunta: marcador, resposta: marcador }],
    });
    const registrado = JSON.stringify({
      info: m.info.mock.calls,
      warn: m.warn.mock.calls,
      query: m.query.mock.calls,
    });
    expect(registrado).not.toContain(marcador);
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_faq_conferida",
      expect.objectContaining({
        motivo: "resposta_ilegivel",
        criterios_recusados: ["formato_resposta"],
      }),
    );
  });
  it("falha ao gravar custo preserva a decisão e emite apenas IDs seguros", async () => {
    m.query.mockRejectedValueOnce(new Error("conteudo-sintetico-que-nao-deve-vazar"));
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBe(0);
    expect(m.warn).toHaveBeenCalledWith("reunioes.insights_faq_conferencia_indisponivel", {
      organization_id: entrada.organizationId,
      trabalho_id: entrada.trabalhoId,
    });
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain(
      "conteudo-sintetico-que-nao-deve-vazar",
    );
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_faq_conferida",
      expect.objectContaining({ aceita: true, chamada_id: null }),
    );
  });
  it.each(["desligada", "observando"])("estado %s nunca autoriza copiar", async (estado) => {
    m.estado.mockResolvedValue(estado);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
    expect(m.decidir).toHaveBeenCalledTimes(estado === "desligada" ? 0 : 1);
  });
  it("disjuntor aberto dispensa rede", async () => {
    m.tentar.mockReturnValue(false);
    expect((await validarCorrespondenciaFaq(pool, entrada)).motivo).toBe("disjuntor_aberto");
    expect(m.decidir).not.toHaveBeenCalled();
  });
  it.each(["intencao", "entidade", "condicoes", "contexto"] as const)(
    "%s abaixo de .95 conserva a reserva",
    async (nome) => {
      const r = resultado();
      r.respostas[nome].noul = 0.949;
      m.decidir.mockResolvedValue(r);
      expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
    },
  );
  it.each(["ambiguo", "multiplas"] as const)("%s acima de .05 conserva a reserva", async (nome) => {
    const r = resultado();
    r.respostas[nome].noul = 0.051;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
  });
  it("não reduz o corte da classificação da oportunidade", async () => {
    const r = resultado();
    r.respostas.tipo.probabilidades.pergunta = 0.94;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
  });
  it("a confiança da escolha e sua probabilidade precisam atingir .95", async () => {
    const r = resultado();
    r.respostas.candidata.probabilidades.faq_0 = 0.94;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
    r.respostas.candidata.probabilidades.faq_0 = 0.99;
    r.respostas.candidata.confianca = 0.94;
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
  });
  it("limites inclusivos continuam .95 e .05", async () => {
    const r = resultado();
    for (const nome of ["intencao", "entidade", "condicoes", "contexto"] as const)
      r.respostas[nome].noul = 0.95;
    r.respostas.ambiguo.noul = r.respostas.multiplas.noul = 0.05;
    r.respostas.candidata.probabilidades.faq_0 = r.respostas.candidata.confianca = 0.95;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBe(0);
  });
  it("nenhuma oportunidade ou nenhuma FAQ não vira resposta pronta", async () => {
    const r = resultado();
    r.respostas.tipo.escolha = "nenhuma";
    Object.assign(r.respostas.tipo.probabilidades, { nenhuma: 0.99 });
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
    r.respostas.tipo.escolha = "pergunta";
    r.respostas.tipo.probabilidades = { pergunta: 0.99 };
    r.respostas.candidata.escolha = "nenhuma";
    Object.assign(r.respostas.candidata.probabilidades, { nenhuma: 0.99 });
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
  });
  it.each([NaN, -0.01, 1.01])("probabilidade ilegível %s não autoriza", async (valor) => {
    const r = resultado();
    r.respostas.contexto.noul = valor;
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).motivo).toBe("resposta_ilegivel");
  });
  it("índice inventado ou sinal ausente nunca seleciona uma FAQ", async () => {
    const r = resultado();
    r.respostas.candidata.escolha = "faq_99";
    m.decidir.mockResolvedValue(r);
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
    r.respostas.candidata.escolha = "faq_0";
    Reflect.deleteProperty(r.respostas, "entidade");
    expect((await validarCorrespondenciaFaq(pool, entrada)).indice).toBeNull();
  });
  it("timeout retorna reserva e registra a falha sem copiar conteúdo", async () => {
    m.acao.mockResolvedValueOnce("chamada-falha");
    m.decidir.mockResolvedValue({
      ok: false,
      motivo: "provedor_indisponivel",
      exigeAcao: false,
      defeitoNosso: false,
      status: null,
    });
    expect((await validarCorrespondenciaFaq(pool, entrada)).motivo).toBe("provedor_indisponivel");
    expect(m.falha).toHaveBeenCalled();
    expect(m.acao).toHaveBeenCalled();
    expect(m.acao.mock.calls[0]?.[1]).not.toHaveProperty("jobId");
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_faq_conferida",
      expect.objectContaining({
        trabalho_id: entrada.trabalhoId,
        chamada_id: "chamada-falha",
        motivo: "provedor_indisponivel",
        criterios_recusados: ["provedor"],
      }),
    );
  });
  it("ausência ou excesso de candidatas não envia material", async () => {
    expect(
      (await validarCorrespondenciaFaq(pool, { ...entrada, candidatas: [] })).indice,
    ).toBeNull();
    expect(
      (
        await validarCorrespondenciaFaq(pool, {
          ...entrada,
          candidatas: Array.from({ length: 6 }, () => entrada.candidatas[0]!),
        })
      ).indice,
    ).toBeNull();
    expect(m.decidir).not.toHaveBeenCalled();
  });
});
