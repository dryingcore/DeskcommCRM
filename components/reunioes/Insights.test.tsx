import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: vi.fn(async () => {}) }));
import { PainelInsights, type EstadoInsights } from "./Insights";
import { CONFIGURACAO_INSIGHTS, type RetratoInsights } from "@/lib/reunioes/insights/contratos";
const dados: RetratoInsights = {
  configuracao: { ...CONFIGURACAO_INSIGHTS, habilitado: true },
  revisao: 1,
  pode_configurar: true,
  pode_conectar_pesquisa: true,
  insights: [
    {
      id: "i",
      tipo: "objecao",
      pergunta: "Qual a diferença de preço?",
      citacao: "Meu fornecedor cobra menos.",
      criada_em: "2026-12-11T12:00:00Z",
      participante_nome: "Lead",
      feedback: null,
      resposta: {
        resposta: "Vamos comparar o que está incluído.",
        fundamento: "O plano inclui suporte.",
        proxima_pergunta: "O suporte está incluído na proposta atual?",
        fontes_ids: ["f"],
        sustentada: true,
      },
      fontes: [
        { id: "f", nome: "Plano comercial", texto: "Suporte incluído", origem: "documento" },
      ],
    },
  ],
  trabalhos: [],
  documentos: [],
  participantes: [{ id: "p", nome: "Lead" }],
  fontes: [{ id: "f", nome: "Plano comercial" }],
  pesquisa_configurada: false,
  limite_atingido: false,
};
function estado(d: RetratoInsights = dados): EstadoInsights {
  return {
    dados: d,
    erro: null,
    ocupado: false,
    executar: vi.fn(async (fn) => {
      await fn();
      return true;
    }),
    acao: vi.fn(async () => true),
    analisar: vi.fn(async () => true),
    recarregar: vi.fn(async () => true),
  };
}
describe("painel de insights no padrão da reunião", () => {
  it("delimita a objeção, resposta, próximo passo e fonte verificável", () => {
    render(<PainelInsights estado={estado()} base="/api/v1/reunioes/r" />);
    expect(
      screen.getByRole("article", { name: "Insight: Qual a diferença de preço?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Vamos comparar o que está incluído.")).toBeVisible();
    fireEvent.click(screen.getByText("Fundamento e fontes"));
    expect(screen.getByText("Suporte incluído")).toBeVisible();
    expect(
      screen.getByText("Privado da equipe. Revise as sugestões antes de usá-las."),
    ).toBeVisible();
  });
  it("envia o feedback sem enviar uma mensagem para o lead", async () => {
    const e = estado();
    render(<PainelInsights estado={e} base="/api/v1/reunioes/r" />);
    fireEvent.click(screen.getByRole("button", { name: "Incorreto" }));
    await waitFor(() =>
      expect(e.acao).toHaveBeenCalledWith({
        acao: "feedback",
        insight_id: "i",
        valor: "incorreto",
      }),
    );
  });
  it("não apresenta formulários de gestão para participante sem permissão", () => {
    render(
      <PainelInsights
        estado={estado({ ...dados, pode_configurar: false, pode_conectar_pesquisa: false })}
        base="/api/v1/reunioes/r"
      />,
    );
    expect(screen.queryByText("Configurar insights")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Chave da pesquisa da empresa")).not.toBeInTheDocument();
  });
  it("falta de fundamento não oferece resposta como fato nem botão de copiar", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          insights: [
            {
              ...dados.insights[0]!,
              resposta: { ...dados.insights[0]!.resposta!, sustentada: false, resposta: "" },
              fontes: [],
            },
          ],
        })}
        base="/api/v1/reunioes/r"
      />,
    );
    expect(
      screen.getByText("Sem fundamento suficiente. Confirme com o lead antes de responder."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Copiar resposta" })).not.toBeInTheDocument();
  });
  it("falha de processamento tem motivo e a configuração mantém a revisão vista", async () => {
    const e = estado({
      ...dados,
      trabalhos: [{ id: "j", estado: "falhou", erro: "orcamento_atingido" }],
    });
    render(<PainelInsights estado={e} base="/api/v1/reunioes/r" />);
    expect(screen.getByText(/O orçamento de IA foi atingido/)).toBeVisible();
    fireEvent.click(screen.getByText("Configurar insights"));
    fireEvent.change(screen.getByLabelText("Objetivo e orientações comerciais"), {
      target: { value: "Vender o plano" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar configuração" }));
    await waitFor(() =>
      expect(e.acao).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: "configurar",
          revisao: 1,
          configuracao: expect.objectContaining({ objetivo: "Vender o plano" }),
        }),
      ),
    );
  });
});
