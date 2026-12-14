// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  tx: vi.fn(),
  query: vi.fn(),
  one: vi.fn(),
  audit: vi.fn(),
  release: vi.fn(),
  anterior: false,
}));
vi.mock("@/lib/db", () => ({ query: m.query, queryOne: m.one }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: m.tx, release: m.release }) }),
}));
vi.mock("../service", () => ({
  exigirAtivo: async () => {},
  obter: async () => ({ criador_id: "u", estado: "aberta" }),
  podeEncerrar: () => true,
  ErroReuniao: class extends Error {},
}));
vi.mock("./configuracao", () => ({
  resolverStt: async () => ({
    provedor: "deepgram",
    modelo: "nova-3",
    idioma: "pt-BR",
    regiao: "global",
  }),
}));
import { controlarTranscricao } from "./service";
const a = { orgId: "org", reuniaoId: "r", usuarioId: "u", participanteId: null, administra: false };
beforeEach(() => {
  vi.clearAllMocks();
  m.anterior = false;
  m.query.mockResolvedValue([]);
  m.one.mockResolvedValue({ transcricao_habilitada: true, vencido: false });
  m.tx.mockImplementation(async (s: string) => ({
    rows: s.startsWith("select estado,criador_id")
      ? [{ estado: "aberta", criador_id: "u" }]
      : s.startsWith("select transcricao_habilitada")
        ? [{ transcricao_habilitada: true }]
        : s.startsWith("select id from public.reunioes_transcricoes") && m.anterior
          ? [{ id: "anterior" }]
          : [],
  }));
});
describe("transcrição automática sem reativar pausas", () => {
  it("cria a primeira sessão quando entra o organizador", async () => {
    await controlarTranscricao(a, "iniciar", { somentePrimeiraVez: true });
    expect(
      m.tx.mock.calls.some(([sql]) =>
        String(sql).startsWith("insert into public.reunioes_transcricoes"),
      ),
    ).toBe(true);
    expect(m.audit).toHaveBeenCalledOnce();
  });
  it("uma sessão anterior pausada ou encerrada impede reinício automático", async () => {
    m.anterior = true;
    await controlarTranscricao(a, "iniciar", { somentePrimeiraVez: true });
    expect(
      m.tx.mock.calls.some(([sql]) =>
        String(sql).startsWith("insert into public.reunioes_transcricoes"),
      ),
    ).toBe(false);
    expect(m.audit).not.toHaveBeenCalled();
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("o organizador ainda pode retomar explicitamente", async () => {
    m.anterior = true;
    await controlarTranscricao(a, "iniciar");
    expect(
      m.tx.mock.calls.some(([sql]) =>
        String(sql).startsWith("insert into public.reunioes_transcricoes"),
      ),
    ).toBe(true);
  });
});
