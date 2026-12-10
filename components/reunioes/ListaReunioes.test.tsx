import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ListaReunioes } from "./ListaReunioes";
import { chamar } from "./api";
import type { Reuniao } from "@/lib/reunioes/contratos";

vi.mock("./api", () => ({ chamar: vi.fn() }));
vi.mock("./ConfiguracaoTranscricao", () => ({ ConfiguracaoTranscricao: () => null }));
vi.mock("./Transcricao", () => ({ HistoricoTranscricao: () => null }));
const cfg = { habilitado: true, servidor_pronto: true, retencao_dias: 90 };
function reuniao(
  id: string,
  titulo: string,
  estado: Reuniao["estado"],
  criador_id = "outro",
): Reuniao {
  return {
    id,
    titulo,
    estado,
    criador_id,
    organization_id: "org",
    contato_id: null,
    sala: id,
    agendada_em: null,
    criada_em: "2026-12-10T12:00:00Z",
    encerrada_em: null,
  };
}
const itens = [
  reuniao("1", "Revisão comercial", "aberta", "eu"),
  reuniao("2", "Planejamento", "planejada"),
  reuniao("3", "Retrospectiva", "encerrada"),
  reuniao("4", "Fechamento", "encerrando"),
];
const props = { usuarioId: "eu", administra: false, podeCriar: true, podeConfigurar: false };
beforeEach(() => {
  vi.mocked(chamar)
    .mockReset()
    .mockResolvedValue({ reunioes: itens, configuracao: cfg, cursor: null });
  vi.stubGlobal("PointerEvent", MouseEvent);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("lista de reuniões", () => {
  it("combina busca sem acento e estado, mantendo encerramentos pendentes acessíveis", async () => {
    render(<ListaReunioes {...props} />);
    await screen.findByText("Revisão comercial");
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar por assunto" }), {
      target: { value: "revisao" },
    });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Revisão comercial")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Estado da reunião" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: "Em andamento" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.getByText("Fechamento")).toBeVisible();
    expect(screen.queryByText("Retrospectiva")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "não existe" } });
    expect(screen.getByText("Nenhuma reunião encontrada")).toBeVisible();
    fireEvent.click(
      within(screen.getByRole("search")).getByRole("button", { name: "Limpar filtros" }),
    );
    expect(screen.getAllByRole("article")).toHaveLength(4);
  });
  it("preserva permissões de convite e ações de cada estado", async () => {
    render(<ListaReunioes {...props} />);
    await screen.findByText("Revisão comercial");
    const artigos = screen.getAllByRole("article");
    expect(within(artigos[0]!).getByRole("button", { name: "Convidar" })).toBeVisible();
    expect(within(artigos[1]!).queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
    expect(
      within(artigos[2]!).queryByRole("link", { name: "Abrir reunião" }),
    ).not.toBeInTheDocument();
    expect(within(artigos[2]!).getByRole("button", { name: "Histórico" })).toBeVisible();
    expect(
      within(artigos[3]!).queryByRole("button", { name: "Concluir encerramento" }),
    ).not.toBeInTheDocument();
  });
  it("mantém paginação sob filtros e aplica a busca também aos novos resultados", async () => {
    vi.mocked(chamar).mockResolvedValueOnce({
      reunioes: itens,
      configuracao: cfg,
      cursor: "proxima",
    });
    render(<ListaReunioes {...props} administra />);
    await screen.findByText("Revisão comercial");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "outra" } });
    expect(screen.getByText("Há mais reuniões. Carregue mais para ampliar a busca.")).toBeVisible();
    vi.mocked(chamar).mockResolvedValueOnce({
      reunioes: [reuniao("5", "Outra conversa", "planejada")],
      cursor: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais reuniões" }));
    expect(await screen.findByText("Outra conversa")).toBeVisible();
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Carregar mais reuniões" }),
    ).not.toBeInTheDocument();
    expect(vi.mocked(chamar).mock.calls[1]?.[1]).toContain("cursor=proxima");
  });
});
