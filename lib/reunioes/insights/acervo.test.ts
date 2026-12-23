// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ query: vi.fn(), one: vi.fn(), resolver: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: m.query, queryOne: m.one }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
vi.mock("@/lib/ai/knowledge/busca", () => ({ resolverAcervoDoAgente: m.resolver }));
import { lerAcervoInsights } from "./acervo";
import { CONFIGURACAO_INSIGHTS } from "./contratos";
const cfg = { ...CONFIGURACAO_INSIGHTS, usar_acervo_agente: true, agente_id: "00000000-0000-4000-8000-000000000001" };
beforeEach(() => { vi.clearAllMocks(); m.one.mockResolvedValue({ id: cfg.agente_id, versao_id: "publicada", atualizada_em: "agora" }); m.resolver.mockResolvedValue(["fonte"]); m.query.mockResolvedValue([{ id: "fonte", nome: "FAQ", estado: "ready", versao_id: "indice", atualizada_em: "agora" }]); });
describe("conhecimento autorizado do agente nos insights", () => {
  it("reutiliza o resolvedor publicado e elimina fontes repetidas", async () => {
    const r = await lerAcervoInsights("empresa", { ...cfg, fontes_ids: ["fonte"] });
    expect(r.ids).toEqual(["fonte"]);
    expect(m.resolver).toHaveBeenCalledWith({ admin: true }, "empresa", cfg.agente_id);
    expect(m.query.mock.calls[0]?.[1]).toEqual(["empresa", ["fonte"]]);
  });
  it("agente de outra empresa ou arquivado não fornece materiais", async () => {
    m.one.mockResolvedValue(null);
    await expect(lerAcervoInsights("outra", cfg)).rejects.toMatchObject({ name: "acervo_indisponivel" });
    expect(m.resolver).not.toHaveBeenCalled();
    expect(m.one.mock.calls[0]?.[1]).toEqual(["outra", cfg.agente_id]);
  });
  it("material preparando permanece visível, mas não participa da busca", async () => {
    m.query.mockResolvedValue([{ id: "fonte", nome: "FAQ", estado: "building", versao_id: "indice", atualizada_em: "agora" }]);
    const r = await lerAcervoInsights("empresa", cfg);
    expect(r.ids).toEqual([]);
    expect(r.materiais[0]?.estado).toBe("building");
  });
  it("não amplia silenciosamente o limite de vinte materiais", async () => {
    m.resolver.mockResolvedValue(Array.from({ length: 21 }, (_, i) => `fonte-${i}`));
    await expect(lerAcervoInsights("empresa", cfg)).rejects.toMatchObject({ name: "acervo_limite" });
    expect(m.query).not.toHaveBeenCalled();
  });
});
