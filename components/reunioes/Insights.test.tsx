import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  it("identifica resposta pronta e deixa explícito que a geração foi dispensada", () => {
    render(
      <PainelInsights
        base="/api/v1/reunioes/teste"
        estado={estado({
          ...dados,
          insights: [
            {
              ...dados.insights[0]!,
              origem: "pronta",
              tempos_oportunidade: {
                fila_ms: 650,
                jev_ms: 250,
                correspondencia_ms: 350,
                fontes_ms: 500,
                processamento_ms: 800,
              },
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Resposta pronta do acervo")).toBeVisible();
    expect(screen.getByLabelText("Tempos da análise")).toHaveTextContent("GeraçãoDispensada");
    expect(screen.getByLabelText("Tempos da análise")).toHaveTextContent("JEV250 ms");
    expect(screen.getByLabelText("Tempos da análise")).toHaveTextContent("Correspondência350 ms");
  });
  it("oferece o acervo do agente e respostas prontas na configuração existente", () => {
    render(
      <PainelInsights
        base="/api/v1/reunioes/teste"
        estado={estado({ ...dados, agentes: [{ id: "agente", nome: "Comercial" }] })}
        iniciarNaPreparacao
      />,
    );
    fireEvent.click(screen.getByLabelText("Usar conhecimentos de um agente"));
    expect(screen.getByLabelText("Agente de referência")).toBeVisible();
    expect(screen.getByRole("option", { name: "Comercial" })).toBeInTheDocument();
    expect(screen.getByLabelText("Permitir respostas prontas do acervo")).not.toBeChecked();
  });
  it("mostra os tempos de cada análise no cabeçalho do cartão correspondente", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          insights: [
            {
              ...dados.insights[0]!,
              tempos: {
                fila_ms: 650,
                deteccao_ms: 1200,
                fontes_ms: 800,
                geracao_ms: 2300,
                processamento_ms: 4500,
              },
            },
            {
              ...dados.insights[0]!,
              id: "outra-analise",
              pergunta: "Qual o prazo de entrega?",
              tempos: {
                fila_ms: 0,
                deteccao_ms: 300,
                fontes_ms: 100,
                geracao_ms: 500,
                processamento_ms: 950,
              },
            },
          ],
        })}
        base="/r"
      />,
    );
    const preco = within(
      screen.getByRole("article", { name: "Insight: Qual a diferença de preço?" }),
    );
    const tempos = within(preco.getByLabelText("Tempos da análise"));
    expect(tempos.getByText("Fila")).toBeVisible();
    expect(tempos.getByText("650 ms")).toBeVisible();
    expect(tempos.getByText("Identificação")).toBeVisible();
    expect(tempos.getByText(/^1[.,]2 s$/)).toBeVisible();
    expect(tempos.getByText("Busca")).toBeVisible();
    expect(tempos.getByText("800 ms")).toBeVisible();
    expect(tempos.getByText("Geração")).toBeVisible();
    expect(tempos.getByText(/^2[.,]3 s$/)).toBeVisible();
    expect(tempos.getByText("Total sem transcrição")).toBeVisible();
    expect(tempos.getByText(/^5[.,]2 s$/)).toBeVisible();
    const prazo = within(
      screen.getByRole("article", { name: "Insight: Qual o prazo de entrega?" }),
    );
    expect(prazo.getByText("0 ms")).toBeVisible();
    expect(prazo.getByText("950 ms")).toBeVisible();
    expect(prazo.queryByText("650 ms")).not.toBeInTheDocument();
  });
  it("não inventa durações para etapas ausentes ou medições inválidas", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          insights: [
            {
              ...dados.insights[0]!,
              tempos: { fila_ms: 0, deteccao_ms: NaN, fontes_ms: -1, geracao_ms: Infinity },
            },
          ],
        })}
        base="/r"
      />,
    );
    expect(screen.getByText("0 ms")).toBeVisible();
    expect(screen.getAllByText("—")).toHaveLength(5);
    expect(screen.queryByText(/NaN|Infinity|-1 ms/)).not.toBeInTheDocument();
  });
  it("inclui a transcrição uma única vez no total e na chegada à tela", () => {
    render(
      <PainelInsights
        base="/r"
        estado={estado({
          ...dados,
          insights: [
            {
              ...dados.insights[0]!,
              transcricao_ms: 600,
              recebimento_ate_tela_ms: 5550,
              incerteza_ms: 25,
              tempos_oportunidade: {
                fila_ms: 650,
                processamento_ms: 4500,
                // Etapas sobrepostas não são somadas novamente ao total.
                busca_antecipada_ms: 2000,
                fontes_ms: 2000,
              },
            },
          ],
        })}
      />,
    );
    const metricas = screen.getByLabelText("Tempos da análise");
    expect(metricas).toHaveTextContent("Transcrição600 ms");
    expect(metricas).toHaveTextContent(/Total5[.,]8 s/);
    expect(metricas).toHaveTextContent(/Até a tela6[.,]2 s ±25 ms/);
    expect(metricas).toHaveAttribute(
      "title",
      expect.stringContaining("fim do áudio enviado pelo worker"),
    );
  });
  it.each([undefined, null, -1, NaN, Infinity])(
    "identifica o total parcial quando falta uma medição válida da transcrição: %s",
    (transcricao) => {
      render(
        <PainelInsights
          base="/r"
          estado={estado({
            ...dados,
            insights: [
              {
                ...dados.insights[0]!,
                transcricao_ms: transcricao,
                recebimento_ate_tela_ms: 900,
                tempos: { fila_ms: 100, processamento_ms: 700 },
              },
            ],
          })}
        />,
      );
      const metricas = screen.getByLabelText("Tempos da análise");
      expect(metricas).toHaveTextContent("Transcrição—");
      expect(metricas).toHaveTextContent("Total sem transcrição800 ms");
      expect(metricas).toHaveTextContent("Texto até a tela900 ms");
      expect(metricas).not.toHaveTextContent(/NaN|Infinity|-1 ms/);
    },
  );
  it("preserva cartões antigos sem métricas e informa a ausência", () => {
    render(<PainelInsights estado={estado()} base="/r" />);
    expect(screen.getByText("Tempos não registrados")).toBeVisible();
    expect(screen.getByText("Vamos comparar o que está incluído.")).toBeVisible();
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });
  it.each(["gerada", "pronta"] as const)(
    "mostra a chamada combinada sem inventar identificação ou geração separadas: %s",
    (origem) => {
      render(
        <PainelInsights
          base="/r"
          estado={estado({
            ...dados,
            insights: [
              {
                ...dados.insights[0]!,
                origem,
                tempos_oportunidade: {
                  fila_ms: 100,
                  analise_resposta_ms: 2200,
                  processamento_ms: 2500,
                },
              },
            ],
          })}
        />,
      );
      const metricas = screen.getByLabelText("Tempos da análise");
      expect(metricas).toHaveTextContent(/Análise e resposta2[.,]2 s/);
      expect(metricas).not.toHaveTextContent("Identificação—");
      expect(metricas).not.toHaveTextContent("Geração—");
      expect(metricas).not.toHaveTextContent("Dispensada");
    },
  );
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
    fireEvent.click(screen.getByRole("button", { name: "Configurar insights" }));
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
  it("abre o acompanhamento sem misturar formulários de configuração", () => {
    render(<PainelInsights estado={estado()} base="/api/v1/reunioes/r" />);
    expect(screen.getByRole("article")).toBeVisible();
    expect(screen.getByRole("button", { name: "Configurar insights" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Iniciar acompanhamento" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Analisar última fala do lead" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Configurar insights" }));
    expect(screen.getByLabelText("Objetivo e orientações comerciais")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Voltar aos insights" }));
    expect(screen.getByRole("article")).toBeVisible();
    expect(screen.queryByLabelText("Objetivo e orientações comerciais")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Chave da pesquisa da empresa")).not.toBeInTheDocument();
  });
  it("exige escolher o lead e inicia o acompanhamento com uma ação", async () => {
    const e = estado({ ...dados, configuracao: { ...CONFIGURACAO_INSIGHTS }, insights: [] });
    render(<PainelInsights estado={e} base="/api/v1/reunioes/r" />);
    fireEvent.click(screen.getByRole("button", { name: "Configurar insights" }));
    const iniciar = screen.getByRole("button", { name: "Iniciar acompanhamento" });
    expect(iniciar).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Lead" }));
    fireEvent.click(iniciar);
    await waitFor(() =>
      expect(e.acao).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: "configurar",
          revisao: 1,
          configuracao: expect.objectContaining({
            habilitado: true,
            automatico: true,
            participantes_ids: ["p"],
          }),
        }),
      ),
    );
  });
  it("pausa explicitamente e mostra o próximo passo quando falta transcrição", async () => {
    const e = estado({
      ...dados,
      configuracao: { ...dados.configuracao, automatico: true, participantes_ids: ["p"] },
    });
    const abrir = vi.fn();
    render(
      <PainelInsights
        estado={e}
        base="/api/v1/reunioes/r"
        transcricaoAtiva={false}
        onAbrirTranscricao={abrir}
      />,
    );
    expect(screen.getByText("Aguardando a transcrição")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Abrir transcrição" }));
    expect(abrir).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Configurar insights" }));
    fireEvent.click(screen.getByRole("button", { name: "Pausar insights" }));
    await waitFor(() =>
      expect(e.acao).toHaveBeenCalledWith(
        expect.objectContaining({ configuracao: expect.objectContaining({ habilitado: false }) }),
      ),
    );
  });
  it("analisa a última fala do lead com um clique, ignorando a fala mais recente da equipe", async () => {
    const e = estado({
      ...dados,
      configuracao: { ...dados.configuracao, participantes_ids: ["p"] },
    });
    const fala = {
      sessao_id: "s",
      nome: "Lead",
      texto: "Qual o prazo?",
      inicio_em: "2026-12-14T12:00:00Z",
      fim_em: "2026-12-14T12:00:02Z",
    };
    render(
      <PainelInsights
        estado={e}
        base="/api/v1/reunioes/r"
        falas={[
          { ...fala, id: "10", participante_id: "p" },
          { ...fala, id: "11", participante_id: "vendedor", nome: "Equipe" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Configurar insights" }));
    fireEvent.click(screen.getByRole("button", { name: "Analisar última fala do lead" }));
    await waitFor(() => expect(e.analisar).toHaveBeenCalledWith("10"));
  });
  it("um erro antigo não continua visível depois de uma análise concluída", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          trabalhos: [
            { id: "novo", estado: "concluido", erro: null },
            { id: "velho", estado: "falhou", erro: "ia_sem_credencial" },
          ],
        })}
        base="/api/v1/reunioes/r"
      />,
    );
    expect(
      screen.queryByText("Conecte uma chave de IA para as tarefas da reunião e tente novamente."),
    ).not.toBeInTheDocument();
  });
  it("explica uma fala filtrada sem continuar exibindo uma falha antiga", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          insights: [],
          trabalhos: [
            { id: "novo", estado: "ignorado", erro: null },
            { id: "velho", estado: "falhou", erro: "analise_indisponivel" },
          ],
        })}
        base="/api/v1/reunioes/r"
      />,
    );
    expect(
      screen.getByText("Nenhuma nova pergunta ou objeção comercial identificada na última fala."),
    ).toBeVisible();
    expect(screen.queryByText(/A análise falhou/)).not.toBeInTheDocument();
  });
  it("a preparação não anuncia início automático depois de uma pausa", () => {
    render(
      <PainelInsights
        estado={estado({
          ...dados,
          configuracao: {
            ...dados.configuracao,
            habilitado: false,
            automatico: true,
            acompanhamento: "convidados",
          },
        })}
        base="/r"
        iniciarNaPreparacao
      />,
    );
    expect(screen.getByText("Insights pausados")).toBeVisible();
    expect(screen.queryByText("Ativação automática ao entrar")).not.toBeInTheDocument();
  });
  it("o padrão acompanha convidados presentes e futuros sem exigir seleção manual", () => {
    const e = estado({
      ...dados,
      revisao: 0,
      configuracao: {
        ...dados.configuracao,
        habilitado: true,
        automatico: true,
        acompanhamento: "convidados",
      },
    });
    render(<PainelInsights estado={e} base="/r" iniciarNaPreparacao />);
    expect(screen.getByLabelText("Acompanhar por padrão")).toHaveValue("convidados");
    expect(screen.queryByRole("checkbox", { name: "Lead" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pausar insights" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Acompanhar por padrão"), {
      target: { value: "selecionados" },
    });
    expect(screen.getByRole("checkbox", { name: "Lead" })).toBeVisible();
  });
  it("abre a preparação diretamente antes de entrar na chamada", () => {
    render(<PainelInsights estado={estado()} base="/api/v1/reunioes/r" iniciarNaPreparacao />);
    expect(screen.getByLabelText("Objetivo e orientações comerciais")).toBeVisible();
    expect(screen.getByRole("link", { name: "Configurar IA da reunião" })).toHaveAttribute(
      "href",
      "/app/ai/providers?reunioes=1",
    );
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });
});

it("mostra a etapa atual da análise no painel principal", () => {
  render(
    <PainelInsights
      estado={estado({
        ...dados,
        trabalhos: [{ id: "j", estado: "processando", erro: null, etapa: "consultando" }],
      })}
      base="/api/v1/reunioes/r"
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Consultando materiais…");
});
