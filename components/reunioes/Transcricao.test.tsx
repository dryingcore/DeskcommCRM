import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RetratoTranscricao } from "@/lib/reunioes/transcricao/contratos";
const m = vi.hoisted(() => ({ chamar: vi.fn(), t: (s: string) => s }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => m.t }));
vi.mock("./api", () => ({ chamar: m.chamar }));
import { PainelTranscricao, SinalTranscricao, useTranscricao } from "./Transcricao";
const dados: RetratoTranscricao = {
  habilitada: true,
  configurado: true,
  pode_controlar: true,
  sessoes: [],
  trechos: [],
  tem_anteriores: false,
  parciais: [],
};
function estado(d: RetratoTranscricao) {
  return {
    dados: d,
    erro: null,
    ocupado: false,
    controlar: vi.fn().mockResolvedValue(undefined),
    anteriores: vi.fn().mockResolvedValue(undefined),
    recarregar: vi.fn().mockResolvedValue(undefined),
  };
}
describe("Painel de transcrição", () => {
  it("organizador confirma o envio cloud antes de iniciar", async () => {
    const e = estado(dados);
    render(<PainelTranscricao estado={e} />);
    fireEvent.click(screen.getByRole("button", { name: "Iniciar transcrição", exact: true }));
    expect(e.controlar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "O áudio dos microfones será enviado ao provedor cloud conectado.",
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Iniciar transcrição", exact: true }).at(-1)!,
    );
    await waitFor(() => expect(e.controlar).toHaveBeenCalledWith("iniciar"));
  });
  it("convidado vê estado e fala como texto sem controle de captura", () => {
    const e = estado({
      ...dados,
      pode_controlar: false,
      sessoes: [
        {
          id: "sessao",
          estado: "ativa",
          provedor: "deepgram",
          modelo: "nova-3",
          idioma: "pt-BR",
          criada_em: "2026-12-06T10:00:00Z",
          encerrada_em: null,
          erro_codigo: null,
        },
      ],
      trechos: [
        {
          id: "1",
          sessao_id: "sessao",
          participante_id: "p",
          nome: "Participante",
          texto: "<script>não executa</script>",
          inicio_em: "2026-12-06T10:00:01Z",
          fim_em: "2026-12-06T10:00:02Z",
        },
      ],
    });
    render(<PainelTranscricao estado={e} />);
    expect(screen.getByText("<script>não executa</script>")).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText(/Seu microfone é enviado ao provedor cloud/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pausar transcrição" })).toBeNull();
  });
  it("falha visível orienta próximo passo", () => {
    render(<SinalTranscricao estado={{ ...estado(dados), erro: "rede" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Abra o painel");
  });
  it("poll usa cursor sem perder falas anteriores", async () => {
    const fala = (id: string, texto: string) => ({
      id,
      texto,
      sessao_id: "sessao",
      participante_id: "p",
      nome: "Pessoa",
      inicio_em: "2026-12-06T10:00:00Z",
      fim_em: "2026-12-06T10:00:01Z",
    });
    m.chamar
      .mockResolvedValueOnce({ ...dados, trechos: [fala("1", "Primeira fala")] })
      .mockResolvedValueOnce({ ...dados, trechos: [fala("2", "Segunda fala")] });
    function Harness() {
      const e = useTranscricao("/api/v1/reunioes/a", false);
      return (
        <>
          <button onClick={() => void e.recarregar()}>Atualizar falas</button>
          <PainelTranscricao estado={e} />
        </>
      );
    }
    render(<Harness />);
    await screen.findByText("Primeira fala");
    fireEvent.click(screen.getByRole("button", { name: "Atualizar falas" }));
    await screen.findByText("Segunda fala");
    expect(screen.getByText("Primeira fala")).toBeVisible();
    expect(m.chamar).toHaveBeenLastCalledWith(
      "/api/v1/reunioes/a",
      "/transcricao?depois=1",
      undefined,
      undefined,
    );
  });
});
