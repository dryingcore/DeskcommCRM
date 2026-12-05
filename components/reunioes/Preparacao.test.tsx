import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Preparacao } from "./Preparacao";
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => traduzir }));
const traduzir = (s: string) => s;
const capturar = vi.fn(),
  enumerar = vi.fn();
beforeEach(() => {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: capturar, enumerateDevices: enumerar },
  });
  enumerar.mockReset();
  enumerar.mockResolvedValue([]);
  capturar.mockReset();
});
afterEach(cleanup);
const props = { titulo: "Sala", convidado: false, pendente: false, erro: null, onEntrar: vi.fn() };
describe("preparação de mídia local", () => {
  it("começa desligada e não captura mídia antes da escolha", async () => {
    render(<Preparacao {...props} />);
    await waitFor(() => expect(enumerar).toHaveBeenCalled());
    expect(capturar).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Câmera desligada", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
  it("captura só câmera e encerra o stream ao desmontar", async () => {
    const parar = vi.fn();
    capturar.mockResolvedValue({ getTracks: () => [{ stop: parar }], getAudioTracks: () => [] });
    const tela = render(<Preparacao {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Câmera desligada", exact: true }));
    await waitFor(() =>
      expect(capturar).toHaveBeenCalledWith({ audio: false, video: { deviceId: undefined } }),
    );
    await waitFor(() => expect(enumerar).toHaveBeenCalledTimes(2));
    tela.unmount();
    expect(parar).toHaveBeenCalledOnce();
  });
  it("captura atrasada também é encerrada se a prévia saiu da tela", async () => {
    let resolver!: (s: unknown) => void;
    capturar.mockReturnValue(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    const parar = vi.fn();
    const tela = render(<Preparacao {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Câmera desligada", exact: true }));
    tela.unmount();
    await act(async () =>
      resolver({ getTracks: () => [{ stop: parar }], getAudioTracks: () => [] }),
    );
    expect(parar).toHaveBeenCalledOnce();
  });
  it("falha não publica dispositivo silenciosamente: permite desligar e entrar", async () => {
    capturar.mockRejectedValue(new DOMException("Negado", "NotAllowedError"));
    const entrar = vi.fn();
    render(<Preparacao {...props} onEntrar={entrar} />);
    fireEvent.click(screen.getByRole("button", { name: "Câmera desligada", exact: true }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Entrar na reunião", exact: true })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Câmera ligada", exact: true }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Entrar na reunião", exact: true })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Entrar na reunião", exact: true }));
    expect(entrar).toHaveBeenCalledWith("", {
      microfone: false,
      camera: false,
      audioId: "",
      videoId: "",
    });
  });
});
