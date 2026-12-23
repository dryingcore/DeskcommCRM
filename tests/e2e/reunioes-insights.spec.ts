import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { expect, test } from "./helpers/test";
import { lerCreds, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

test("insights: religar JEV sai de pausada após autorizar contexto e persiste ao recarregar", async ({
  page,
}, testInfo) => {
  const cred = lerCreds();
  await loginComoDono(page, cred);
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Exige banco descartável.");
  const db = createClient(url, serviceRole, { auth: { persistSession: false } });
  const seed = JSON.parse(readFileSync(".e2e-creds.json", "utf8")) as {
    org_id: string;
    users: Record<string, { id: string }>;
  };
  const anterior = await db.from("organizations").select("settings").eq("id", seed.org_id).single();
  expect(anterior.error).toBeNull();
  const settings = anterior.data!.settings as Record<string, unknown>;
  const credencial = randomUUID();
  try {
    // Credencial sintética: este caso só configura, nunca chama um provedor.
    const chave = await db.from("ai_provider_credentials").insert({
      id: credencial,
      organization_id: seed.org_id,
      provider: "typesafe",
      label: "Decisor sintético da prova visual",
      is_active: true,
      validated_at: new Date().toISOString(),
      api_key_encrypted: "nao-usar-e2e",
      api_key_iv: "nao-usar-e2e",
      api_key_tag: "nao-usar-e2e",
      api_key_last4: "e2e!",
      base_url: "http://127.0.0.1:9",
    });
    expect(chave.error).toBeNull();
    const configurado = await db
      .from("organizations")
      .update({
        settings: {
          ...settings,
          jev: {
            ligado: true,
            aceite: { em: new Date().toISOString(), por: seed.users.dono!.id, alcance: "mensagem" },
            tarefas: { reunioes_insights: { estado: "observando" } },
          },
        },
      })
      .eq("id", seed.org_id);
    expect(configurado.error).toBeNull();
    await page.goto("/app/ai/providers");
    const tarefa = page.getByTestId("jev-tarefa-reunioes_insights");
    await expect(tarefa.getByText("Pausada", { exact: true })).toBeVisible();
    await expect(
      tarefa.getByText("Falta autorizar o contexto da conversa. Religar abre a confirmação.", {
        exact: true,
      }),
    ).toBeVisible();
    await tarefa.getByRole("button", { name: "Religar", exact: true }).click();
    const dialogo = page.getByTestId("jev-confirmar-contexto");
    const confirmar = dialogo.getByRole("button", { name: "Autorizar e religar", exact: true });
    await expect(confirmar).toBeDisabled();
    await dialogo.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(tarefa.getByText("Pausada", { exact: true })).toBeVisible();
    const semAceite = await page.request.patch("/api/v1/ai/jev", {
      data: { tarefa: "reunioes_insights", estado: "observando" },
    });
    expect(semAceite.status()).toBe(422);
    await tarefa.getByRole("button", { name: "Religar", exact: true }).click();
    await dialogo.getByRole("checkbox").check();
    await page.screenshot({
      path: testInfo.outputPath("jev-autorizar-contexto.png"),
      animations: "disabled",
    });
    await confirmar.click();
    await expect(tarefa.getByText("Só observa", { exact: true })).toBeVisible();
    await page.reload();
    await expect(tarefa.getByText("Só observa", { exact: true })).toBeVisible();
    const gravado = await page.request.get("/api/v1/ai/jev");
    const dados = (await gravado.json()).data;
    expect(dados.config.aceite).toMatchObject({ alcance: "conversa", por: seed.users.dono!.id });
    expect(dados.por_tarefa.find((t: { id: string }) => t.id === "reunioes_insights").estado).toBe(
      "observando",
    );
    await tarefa.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("jev-insights-religado.png"),
      animations: "disabled",
    });
  } finally {
    const removida = await db
      .from("ai_provider_credentials")
      .delete()
      .eq("organization_id", seed.org_id)
      .eq("id", credencial);
    expect(removida.error).toBeNull();
    const restaurado = await db.from("organizations").update({ settings }).eq("id", seed.org_id);
    expect(restaurado.error).toBeNull();
  }
});

/** Banco fresco real; respostas sintéticas persistidas, sem custo cloud ou servidor de mídia. */
test("insights: preparar contexto privado, conferir fontes e registrar feedback pela tela", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180000);
  const cred = lerCreds();
  await afirmarDonoDoServidor(cred.users.dono!.email);
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("A prova exige Supabase local descartável.");
  const db = createClient(url, serviceRole, { auth: { persistSession: false } });
  const seed = JSON.parse(readFileSync(".e2e-creds.json", "utf8")) as {
    org_id: string;
    users: Record<string, { id: string }>;
  };
  const reuniao = randomUUID(),
    participante = randomUUID(),
    trabalho = randomUUID(),
    insight = randomUUID();
  const agente = randomUUID(),
    materialFaq = randomUUID(),
    versaoFaq = randomUUID(),
    faq = randomUUID();
  const perguntaFaq = "Como funciona o suporte?",
    respostaFaq = "Pelo chat, de segunda a sexta, das 9h às 18h.";
  const endpoint = `/api/v1/reunioes/${reuniao}/insights`;
  let sinais = 0;
  const sinalSchema = z.object({
    event: z.literal("broadcast"),
    topic: z.literal(`realtime:reunioes-insights:${reuniao}`),
    payload: z.object({
      event: z.literal("atualizado"),
      payload: z.unknown(),
    }),
  });
  // realtime.send acrescenta o UUID técnico do transporte; texto continua proibido.
  const conteudoSinalSchema = z
    .object({ reuniao_id: z.literal(reuniao), id: z.uuid().optional() })
    .strict();
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      // O SDK instalado usa protocolo 2, inclusive broadcasts binários.
      // O próprio decoder evita uma cópia incompleta do protocolo no teste.
      const frames: unknown[] = [];
      try {
        db.realtime.decode(
          typeof payload === "string" ? payload : Uint8Array.from(payload).buffer,
          (frame) => {
            frames.push(frame);
          },
        );
      } catch {
        return;
      }
      const frame = sinalSchema.safeParse(frames[0]);
      if (frame.success) {
        expect(conteudoSinalSchema.safeParse(frame.data.payload.payload).success).toBe(true);
        sinais++;
      }
    }),
  );
  await loginComoDono(page, cred);
  await page.goto("/admin/modulos");
  const modulo = page.getByTestId("modulo-reunioes");
  await expect(modulo).toBeVisible();
  const instalar = page.getByTestId("instalar-reunioes");
  if (await instalar.isVisible()) await instalar.click();
  await expect(modulo.getByText(/instalado/i)).toBeVisible({ timeout: 30000 });
  // A instalação cria as tabelas numa transação. O PostgREST recarrega seu
  // catálogo de modo assíncrono; a fixture usa a Data API para semear dados.
  await expect
    .poll(
      async () => {
        const { error } = await db
          .from("reunioes_insights")
          .select("id")
          .eq("organization_id", seed.org_id)
          .limit(1);
        return error?.code ?? null;
      },
      { timeout: 15000 },
    )
    .toBeNull();
  const cfg = await db
    .from("reunioes_config")
    .upsert({ organization_id: seed.org_id, habilitado: true });
  expect(cfg.error).toBeNull();
  const criada = await db.from("reunioes").insert({
    id: reuniao,
    organization_id: seed.org_id,
    criador_id: seed.users.dono!.id,
    titulo: "Conversa comercial de teste",
    sala: `insights-e2e-${reuniao}`,
  });
  expect(criada.error).toBeNull();
  const conexaoVisual = [
    ["REUNIOES_LIVEKIT_URL", "ws://127.0.0.1:9"],
    ["REUNIOES_LIVEKIT_API_KEY", "projeto-sintetico-da-prova-visual"],
    ["REUNIOES_LIVEKIT_API_SECRET", "segredo-sintetico-exclusivo-da-prova-visual"],
  ] as const;
  const chavesVisuais = conexaoVisual.map(([chave]) => chave);
  const anteriores = await db.from("platform_config").select("chave").in("chave", chavesVisuais);
  expect(anteriores.error).toBeNull();
  // O cenário exige instalação fresca; nunca substitui conexão de outra prova.
  expect(anteriores.data).toEqual([]);
  try {
    await page.goto("/app/reunioes");
    await expect(page.getByRole("button", { name: "Nova reunião", exact: true })).toBeDisabled();
    await expect(
      page.getByText("Falta conectar o servidor de reuniões", { exact: true }),
    ).toBeVisible();
    // A criação só abre depois de conectar a instalação. Configuramos pela
    // tela real, com valores sintéticos em loopback; nunca entramos na sala.
    await page.goto("/admin/configuracao");
    for (const [chave, valor] of conexaoVisual) {
      await page.locator(`#config-${chave}`).fill(valor);
      await page.getByTestId(`salvar-${chave}`).click();
      await expect(page.getByTestId(`voltar-${chave}`)).toBeVisible();
    }
    await page.goto("/app/reunioes");
    await page.getByRole("button", { name: "Nova reunião", exact: true }).click();
    const criacao = page.getByRole("dialog");
    await expect(
      criacao.getByRole("button", { name: "Criar reunião", exact: true }),
    ).toBeDisabled();
    await criacao.getByLabel("Assunto da reunião").fill("Apresentação da proposta");
    await expect(criacao.getByRole("button", { name: "Criar reunião", exact: true })).toBeEnabled();
    await expect(criacao.getByText("Equipe e convidados", { exact: true })).toBeVisible();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("reunioes-criacao.png"),
    });
    await criacao.getByRole("button", { name: "Cancelar", exact: true }).click();
    await page.goto(`/app/reunioes/${reuniao}`);
    await expect(
      page.getByRole("heading", { name: "Conversa comercial de teste", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Câmera desligada", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("button", { name: "Microfone desligado", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("reunioes-pre-entrada.png"),
    });
    await page.getByRole("button", { name: "Preparar insights", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("button", { name: "Voltar aos insights", exact: true }),
    ).toBeVisible();
    await expect(dialog.getByLabel("Acompanhar por padrão")).toHaveValue("convidados");
    const padrao = (await (await page.request.get(endpoint)).json()).data.configuracao;
    expect(padrao).toMatchObject({
      habilitado: true,
      automatico: true,
      acompanhamento: "convidados",
      participantes_ids: [],
    });
    const ia = page.waitForEvent("popup");
    await dialog.getByRole("link", { name: "Configurar IA da reunião", exact: true }).click();
    const painelIa = await ia;
    await expect(painelIa.getByTestId("ponto-reunioes_detectar_oportunidade")).toBeVisible();
    await expect(painelIa.getByTestId("ponto-reunioes_sugerir_resposta")).toBeVisible();
    await expect(painelIa.getByTestId("ponto-sentiment_classify")).toHaveCount(0);
    await painelIa.close();
    await dialog
      .getByLabel("Objetivo e orientações comerciais")
      .fill("Entender a objeção de preço e explicar o suporte incluído.");
    await dialog.getByRole("button", { name: "Salvar configuração", exact: true }).click();
    await expect
      .poll(
        async () => (await (await page.request.get(endpoint)).json()).data.configuracao.objetivo,
      )
      .toBe("Entender a objeção de preço e explicar o suporte incluído.");
    await dialog.getByText("Documentos desta reunião", { exact: true }).click();
    const envio = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith(`${endpoint}/documentos`),
    );
    const adicionar = dialog.getByLabel("Adicionar PDF, TXT, Markdown ou CSV");
    await expect(adicionar).toBeEnabled();
    await adicionar.setInputFiles({
      name: "Plano reservado.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("O plano inclui suporte durante o horário comercial."),
    });
    const respostaEnvio = await envio;
    expect(respostaEnvio.status()).toBe(200);
    await expect(dialog.getByText("Plano reservado.txt", { exact: true })).toBeVisible();
    const fonte = await db
      .from("ai_knowledge_sources")
      .select("id")
      .eq("organization_id", seed.org_id)
      .eq("name", "Plano reservado.txt");
    expect(fonte.error).toBeNull();
    expect(fonte.data).toEqual([]);
    const p = await db.from("reunioes_participantes").insert({
      id: participante,
      organization_id: seed.org_id,
      reuniao_id: reuniao,
      nome: "Lead de teste",
    });
    expect(p.error).toBeNull();
    expect(
      (
        await db.from("ai_agents").insert({
          id: agente,
          organization_id: seed.org_id,
          name: "Agente da prova de insights",
          system_prompt: "Use o material cadastrado.",
          is_active: true,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await db.from("ai_knowledge_sources").insert({
          id: materialFaq,
          organization_id: seed.org_id,
          agent_id: agente,
          name: "FAQ publicada do agente",
          source_type: "faq",
          status: "ready",
          is_active: true,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await db.from("ai_knowledge_versions").insert({
          id: versaoFaq,
          organization_id: seed.org_id,
          agent_id: agente,
          knowledge_source_id: materialFaq,
          version_number: 1,
          status: "ready",
          is_active: true,
          embedding_model: "openai/text-embedding-3-small",
        })
      ).error,
    ).toBeNull();
    expect(
      (await db.from("ai_agents").update({ active_kb_version_id: versaoFaq }).eq("id", agente))
        .error,
    ).toBeNull();
    expect(
      (
        await db
          .from("ai_knowledge_sources")
          .update({ active_kb_version_id: versaoFaq })
          .eq("id", materialFaq)
      ).error,
    ).toBeNull();
    expect(
      (
        await db.from("ai_faq_items").insert({
          id: faq,
          organization_id: seed.org_id,
          knowledge_source_id: materialFaq,
          question: perguntaFaq,
          answer: respostaFaq,
          position: 0,
        })
      ).error,
    ).toBeNull();
    // Apenas a fixture desta prova habilita a opção; nenhuma chamada cloud é disparada.
    await expect(dialog.getByLabel("Usar conhecimentos de um agente")).toBeVisible();
    await dialog.getByLabel("Usar conhecimentos de um agente").check();
    await expect(
      dialog.getByRole("option", { name: "Agente da prova de insights", exact: true }),
    ).toBeAttached({ timeout: 20000 });
    await dialog.getByLabel("Agente de referência").selectOption(agente);
    await dialog.getByLabel("Permitir respostas prontas do acervo").check();
    await dialog.getByRole("button", { name: "Salvar configuração", exact: true }).click();
    await expect
      .poll(
        async () => (await (await page.request.get(endpoint)).json()).data.configuracao.agente_id,
      )
      .toBe(agente);
    await expect(
      dialog.getByText("FAQ publicada do agente", { exact: false }).first(),
    ).toBeVisible();
    const acervoAntes = await db
      .from("ai_knowledge_sources")
      .select("id")
      .eq("organization_id", seed.org_id)
      .eq("name", "FAQ publicada do agente");
    expect(acervoAntes.data).toHaveLength(1);
    await dialog.getByRole("button", { name: "Pausar insights", exact: true }).click();
    await expect
      .poll(
        async () => (await (await page.request.get(endpoint)).json()).data.configuracao.habilitado,
      )
      .toBe(false);
    await expect(
      dialog.getByRole("button", { name: "Iniciar acompanhamento", exact: true }),
    ).toBeVisible();
    await dialog.getByLabel("Acompanhar por padrão").selectOption("selecionados");
    await dialog.getByRole("checkbox", { name: "Lead de teste", exact: true }).check();
    await dialog.getByRole("button", { name: "Iniciar acompanhamento", exact: true }).click();
    await expect
      .poll(
        async () => (await (await page.request.get(endpoint)).json()).data.configuracao.automatico,
      )
      .toBe(true);
    await expect(
      dialog.getByRole("button", { name: "Pausar insights", exact: true }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Voltar aos insights", exact: true }).click();
    await expect(dialog.getByLabel("Objetivo e orientações comerciais")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Analisar última fala do lead", exact: true }),
    ).toHaveCount(0);
    const j = await db.from("reunioes_insights_trabalhos").insert({
      id: trabalho,
      organization_id: seed.org_id,
      reuniao_id: reuniao,
      usuario_id: seed.users.dono!.id,
      participante_id: participante,
      revisao: 1,
      chave: randomUUID(),
      modo: "manual",
      estado: "processando",
      concessao: randomUUID(),
      etapa: "consultando",
    });
    expect(j.error).toBeNull();
    await expect.poll(() => sinais, { timeout: 10000 }).toBeGreaterThan(0);
    await expect(dialog.getByText("Consultando materiais…", { exact: true })).toBeVisible();
    const i = await db.from("reunioes_insights").insert({
      id: insight,
      organization_id: seed.org_id,
      reuniao_id: reuniao,
      trabalho_id: trabalho,
      tipo: "objecao",
      pergunta: "O que está incluído no preço?",
      citacao: "Meu fornecedor cobra menos.",
      resposta: {
        resposta:
          "Vamos comparar o que cada proposta inclui: nosso plano oferece suporte no horário comercial.",
        fundamento: "O material informa o suporte incluído.",
        proxima_pergunta: "A proposta atual também inclui suporte?",
        fontes_ids: ["fonte-teste"],
        sustentada: true,
      },
      fontes: [
        {
          id: "fonte-teste",
          nome: "Plano reservado.txt",
          texto: "O plano inclui suporte durante o horário comercial.",
          origem: "documento",
        },
      ],
    });
    expect(i.error).toBeNull();
    const concluido = await db
      .from("reunioes_insights_trabalhos")
      .update({
        estado: "concluido",
        etapa: null,
        tempos: {
          fila_ms: 650,
          deteccao_ms: 1200,
          fontes_ms: 800,
          geracao_ms: 2300,
          processamento_ms: 4500,
        },
      })
      .eq("id", trabalho);
    expect(concluido.error).toBeNull();
    const cartao = dialog.getByRole("article", { name: "Insight: O que está incluído no preço?" });
    const novas = dialog.getByRole("button", { name: /^Ver novas sugestões/ });
    await expect(async () => {
      if (!(await cartao.isVisible())) await novas.click({ timeout: 1500 });
      await expect(cartao).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15000 });
    await cartao.scrollIntoViewIfNeeded();
    await expect(cartao).toBeVisible({ timeout: 15000 });
    await expect(cartao.getByText("Resposta sugerida", { exact: true })).toBeVisible();
    const tempos = cartao.locator('dl[aria-label="Tempos da análise"]');
    await expect(tempos).toBeVisible();
    await expect(tempos).toContainText("Fila650 ms");
    await expect(tempos).toContainText("Identificação1,2 s");
    await expect(tempos).toContainText("Busca800 ms");
    await expect(tempos).toContainText("Geração2,3 s");
    await expect(tempos).toContainText("Total sem transcrição5,2 s");
    const retrato = (await (await page.request.get(endpoint)).json()).data;
    expect(retrato.insights.find((item: { id: string }) => item.id === insight)?.tempos).toEqual({
      fila_ms: 650,
      deteccao_ms: 1200,
      fontes_ms: 800,
      geracao_ms: 2300,
      processamento_ms: 4500,
    });
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("insights-tempos.png"),
    });
    await cartao.getByText("Fundamento e fontes", { exact: true }).click();
    await expect(
      cartao.getByText("O plano inclui suporte durante o horário comercial.", { exact: true }),
    ).toBeVisible();
    await cartao.getByRole("button", { name: "Incorreto", exact: true }).click();
    await expect(cartao.getByRole("button", { name: "Incorreto", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const feedback = await db
      .from("reunioes_insights_feedback")
      .select("valor")
      .eq("organization_id", seed.org_id)
      .eq("reuniao_id", reuniao)
      .eq("insight_id", insight);
    expect(feedback.error).toBeNull();
    expect(feedback.data?.[0]?.valor).toBe("incorreto");
    const temposUnificados = {
      fila_ms: 100,
      analise_resposta_ms: 2200,
      fontes_ms: 100,
      processamento_ms: 2500,
    };
    expect(
      (
        await db
          .from("reunioes_insights")
          .update({ origem: "gerada", tempos_oportunidade: temposUnificados })
          .eq("organization_id", seed.org_id)
          .eq("id", insight)
      ).error,
    ).toBeNull();
    await expect(tempos).toContainText("Análise e resposta2,2 s", { timeout: 20_000 });
    await expect(tempos).not.toContainText("Identificação");
    await expect(tempos).not.toContainText("Geração");
    const retratoUnificado = (await (await page.request.get(endpoint)).json()).data;
    expect(
      retratoUnificado.insights.find((item: { id: string }) => item.id === insight)
        ?.tempos_oportunidade,
    ).toEqual(temposUnificados);
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("insights-analise-unificada.png"),
    });
    const insightPronto = randomUUID();
    const sessaoFaq = randomUUID(),
      trabalhoFaq = randomUUID();
    expect(
      (
        await db.from("reunioes_transcricoes").insert({
          id: sessaoFaq,
          organization_id: seed.org_id,
          reuniao_id: reuniao,
          solicitante_id: seed.users.dono!.id,
          provedor: "deepgram",
          modelo: "nova-3",
          idioma: "pt-BR",
          regiao: "global",
          estado: "concluida",
        })
      ).error,
    ).toBeNull();
    const agoraFaq = new Date().toISOString();
    const trechoFaq = await db
      .from("reunioes_transcricao_trechos")
      .insert({
        organization_id: seed.org_id,
        reuniao_id: reuniao,
        sessao_id: sessaoFaq,
        participante_id: participante,
        fluxo_id: randomUUID(),
        inicio_em: new Date(Date.parse(agoraFaq) - 1590).toISOString(),
        fim_em: new Date(Date.parse(agoraFaq) - 590).toISOString(),
        recebido_em: agoraFaq,
        texto: "Como que funciona o suporte de vocês?",
      })
      .select("id")
      .single();
    expect(trechoFaq.error).toBeNull();
    expect(
      (
        await db.from("reunioes_insights_trabalhos").insert({
          id: trabalhoFaq,
          organization_id: seed.org_id,
          reuniao_id: reuniao,
          usuario_id: seed.users.dono!.id,
          participante_id: participante,
          trecho_id: trechoFaq.data!.id,
          revisao: 1,
          chave: randomUUID(),
          modo: "manual",
          estado: "concluido",
        })
      ).error,
    ).toBeNull();
    // O texto cru do cadastro e o exibido devem concordar. Esta prova valida a
    // persistência/apresentação; a seleção é coberta nos unitários e invariantes.
    const direta = await db
      .from("ai_faq_items")
      .select("question,answer")
      .eq("organization_id", seed.org_id)
      .eq("id", faq)
      .single();
    expect(direta.error).toBeNull();
    expect(direta.data?.question).toBe(perguntaFaq);
    expect(
      (
        await db.from("reunioes_insights").insert({
          id: insightPronto,
          organization_id: seed.org_id,
          reuniao_id: reuniao,
          trabalho_id: trabalhoFaq,
          tipo: "pergunta",
          pergunta: perguntaFaq,
          citacao: "Como que funciona o suporte de vocês?",
          origem: "pronta",
          motivo_reserva: "baixa_confianca",
          resposta: {
            resposta: direta.data!.answer,
            fundamento: "Resposta cadastrada: FAQ publicada do agente",
            proxima_pergunta: "",
            fontes_ids: [faq],
            sustentada: true,
          },
          fontes: [
            {
              id: faq,
              nome: "FAQ publicada do agente",
              texto: `Pergunta: ${perguntaFaq}\nResposta: ${respostaFaq}`,
              origem: "acervo",
              fonte_id: materialFaq,
              versao_id: versaoFaq,
              faq_id: faq,
            },
          ],
          tempos_oportunidade: {
            fila_ms: 650,
            jev_ms: 240,
            correspondencia_ms: 350,
            deteccao_ms: 2500,
            busca_antecipada_ms: 700,
            fontes_ms: 0,
            contexto_ms: 30,
            validacao_ms: 12,
            persistencia_ms: 20,
            processamento_ms: 2700,
          },
        })
      ).error,
    ).toBeNull();
    const cartaoPronto = dialog.getByRole("article", {
      name: `Insight: ${perguntaFaq}`,
      exact: true,
    });
    await expect(async () => {
      if (!(await cartaoPronto.isVisible())) await novas.click({ timeout: 1500 });
      await expect(cartaoPronto).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15000 });
    await cartaoPronto.scrollIntoViewIfNeeded();
    await expect(
      cartaoPronto.getByText("Resposta pronta do acervo", { exact: true }),
    ).toBeVisible();
    await expect(cartaoPronto.getByText(respostaFaq, { exact: true })).toBeVisible();
    await expect(cartaoPronto.locator("dl")).toContainText("GeraçãoDispensada");
    await expect(cartaoPronto.locator("dl")).toHaveAttribute(
      "title",
      /confiança do classificador ficou abaixo do corte/,
    );
    await expect(cartaoPronto.locator("dl")).toContainText("Busca antecipada700 ms");
    await expect(cartaoPronto.locator("dl")).toContainText("Correspondência350 ms");
    await expect(cartaoPronto.locator("dl")).toContainText("Transcrição590 ms");
    await expect(cartaoPronto.locator("dl")).toContainText("Total3,9 s");
    const retratoComTranscricao = (await (await page.request.get(endpoint)).json()).data;
    expect(
      retratoComTranscricao.insights.find((item: { id: string }) => item.id === insightPronto)
        ?.transcricao_ms,
    ).toBe(590);
    await expect
      .poll(async () => {
        const m = await db
          .from("reunioes_insights_exibicoes")
          .select("recebimento_ate_tela_ms,incerteza_ms")
          .eq("organization_id", seed.org_id)
          .eq("insight_id", insightPronto)
          .eq("usuario_id", seed.users.dono!.id)
          .maybeSingle();
        expect(m.error).toBeNull();
        return m.data?.recebimento_ate_tela_ms;
      })
      .toBeGreaterThan(0);
    await expect(cartaoPronto.locator("dl")).toContainText("Até a tela");
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("insights-resposta-pronta.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await tempos.scrollIntoViewIfNeeded();
    const caixa = await dialog.boundingBox();
    expect(caixa!.width).toBeLessThanOrEqual(390);
    await expect(cartao.getByRole("button", { name: "Foi útil", exact: true })).toBeVisible();
    await expect(tempos).toBeVisible();
    expect(await tempos.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await tempos.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))).toBe(
      11,
    );
    const area = await dialog.locator('[aria-label="Insights da reunião"]').boundingBox();
    const faixa = await tempos.boundingBox();
    expect(faixa!.y).toBeGreaterThanOrEqual(area!.y);
    expect(faixa!.y + faixa!.height).toBeLessThanOrEqual(area!.y + area!.height);
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("insights-celular.png"),
    });
    await expect(
      dialog.getByRole("button", { name: "Configurar insights", exact: true }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Configurar insights", exact: true }).click();
    await expect(dialog.getByLabel("Objetivo e orientações comerciais")).toBeVisible();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("reunioes-configuracao-celular.png"),
    });
    await page.keyboard.press("Escape");
    // Texto sintético no banco real: prova da leitura, sem iniciar captura ou STT cloud.
    const sessao = randomUUID();
    const transcricao = await db.from("reunioes_transcricoes").insert({
      id: sessao,
      organization_id: seed.org_id,
      reuniao_id: reuniao,
      solicitante_id: seed.users.dono!.id,
      provedor: "deepgram",
      modelo: "nova-3",
      idioma: "pt-BR",
      regiao: "global",
      estado: "concluida",
    });
    expect(transcricao.error).toBeNull();
    const instante = new Date().toISOString();
    const fala = await db.from("reunioes_transcricao_trechos").insert({
      organization_id: seed.org_id,
      reuniao_id: reuniao,
      sessao_id: sessao,
      participante_id: participante,
      fluxo_id: randomUUID(),
      inicio_em: instante,
      fim_em: instante,
      texto: "O suporte também está incluído na proposta?",
    });
    expect(fala.error).toBeNull();
    await page.goto("/app/reunioes");
    const encontro = page.getByRole("article").filter({
      has: page.getByRole("heading", { name: "Conversa comercial de teste", exact: true }),
    });
    await encontro.getByRole("button", { name: "Histórico", exact: true }).click();
    const historico = page.getByRole("dialog");
    await expect(
      historico.getByText("O suporte também está incluído na proposta?", { exact: true }),
    ).toBeVisible();
    await expect(historico.getByText("Registro da conversa", { exact: true })).toBeVisible();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("reunioes-transcricao-celular.png"),
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // dispensa-da-espera: contexto sem página, usado somente para recusar acesso pela API.
    const externo = await browser.newContext();
    try {
      const r = await externo.request.get(new URL(endpoint, page.url()).toString());
      expect([401, 403]).toContain(r.status());
      expect(await r.text()).not.toContain("Meu fornecedor cobra menos");
    } finally {
      await externo.close();
    }
  } finally {
    await db.from("reunioes").delete().eq("organization_id", seed.org_id).eq("id", reuniao);
    await db
      .from("ai_knowledge_sources")
      .delete()
      .eq("organization_id", seed.org_id)
      .eq("id", materialFaq);
    await db.from("ai_agents").delete().eq("organization_id", seed.org_id).eq("id", agente);
    const limpeza = await db.from("platform_config").delete().in("chave", chavesVisuais);
    expect(limpeza.error).toBeNull();
  }
});
