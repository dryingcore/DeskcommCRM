import { describe, expect, it } from "vitest";
import { configuracaoInsightsSchema, respostaInsightSchema } from "./contratos";
import {
  conferirResposta,
  consultaSemDadosPessoais,
  falaUtil,
  lerJson,
  perguntaRepetida,
  sitePermitido,
  urlPublica,
} from "./regras";
describe("insights fundamentados e seletivos", () => {
  it.each(["Sim, entendi.", "Bom dia!", "Perfeito.", "Obrigado", ""])(
    "ignora confirmação ou cumprimento: %s",
    (t) => expect(falaUtil(t)).toBe(false),
  );
  it.each([
    "Meu fornecedor cobra menos.",
    "Vocês integram com o nosso sistema?",
    "Não sei se funciona para minha equipe.",
  ])("preserva dúvidas e objeções implícitas: %s", (t) => expect(falaUtil(t)).toBe(true));
  it("detecta repetição sem tratar perguntas diferentes como iguais", () => {
    expect(perguntaRepetida("Qual o prazo de entrega?", ["Qual é o prazo de entrega?"])).toBe(true);
    expect(perguntaRepetida("Vocês integram com SAP?", ["Qual o prazo de entrega?"])).toBe(false);
  });
  it("exige seleção explícita de quem acompanhar e sites quando restringe pesquisa", () => {
    expect(configuracaoInsightsSchema.safeParse({ automatico: true }).success).toBe(false);
    expect(configuracaoInsightsSchema.safeParse({ web: "sites" }).success).toBe(false);
    expect(configuracaoInsightsSchema.parse({}).habilitado).toBe(false);
  });
  const resposta = {
    resposta: "Entrega em três dias.",
    fundamento: "Política aprovada",
    proxima_pergunta: "Atende ao seu prazo?",
    fontes_ids: ["a"],
    sustentada: true,
  };
  it("recusa fonte inventada antes de apresentar uma resposta", () =>
    expect(() => conferirResposta(resposta, [])).toThrow("fonte_inexistente"));
  it("uma afirmação sem citação vira falta de fundamento, com próximo passo", () => {
    const r = conferirResposta({ ...resposta, fontes_ids: [] }, []);
    expect(r.resposta.sustentada).toBe(false);
    expect(r.resposta.resposta).toBe("");
    expect(r.resposta.proxima_pergunta).toBeTruthy();
  });
  it("valida a estrutura inteira mesmo quando o modelo devolve um bloco Markdown", () => {
    expect(
      lerJson("```json\n" + JSON.stringify(resposta) + "\n```", respostaInsightSchema),
    ).toEqual(resposta);
    expect(() => lerJson('{"resposta":"incompleta"}', respostaInsightSchema)).toThrow();
  });
  it.each([
    "https://site.test.evil.com/a",
    "https://evil.test/?site=site.test",
    "https://user:senha@site.test/a",
    "http://site.test/a",
    "https://localhost/a",
    "https://127.0.0.1/a",
  ])("impede fonte fora do escopo: %s", (url) =>
    expect(sitePermitido(url, ["https://site.test/a"])).toBe(false),
  );
  it("confere host e caminho da fonte, sem aceitar um prefixo parecido", () => {
    expect(sitePermitido("https://site.test/ajuda/precos", ["https://site.test/ajuda"])).toBe(true);
    expect(sitePermitido("https://site.test/ajuda-falsa", ["https://site.test/ajuda"])).toBe(false);
    expect(urlPublica("javascript:alert(1)")).toBeNull();
  });
  it("a consulta de pesquisa remove emails, telefone e URLs", () => {
    const q = consultaSemDadosPessoais(
      "Integração ERP contato@empresa.com +55 (11) 99999-1111 https://privado.test/token",
    );
    expect(q).toContain("Integração ERP");
    expect(q).not.toMatch(/@|99999|token/);
  });
});
