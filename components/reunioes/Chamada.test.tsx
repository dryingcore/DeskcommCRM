import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chamada } from "./Chamada";
import { chamar } from "./api";

const modelo = vi.hoisted(() => ({
  publicar: vi.fn(),
  compartilhar: vi.fn(),
  enumerar: vi.fn(),
  trocar: vi.fn(),
  telaAtiva: false,
  participantes: [
    { identity: "local", name: "Ana", isLocal: true, isMicrophoneEnabled: false },
    { identity: "remoto", name: "Bia", isLocal: false, isMicrophoneEnabled: false },
  ],
}));
const traduzir = (s: string) => s;
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => traduzir }));
const room = {
  state: "connected",
  on: vi.fn(),
  off: vi.fn(),
  disconnect: vi.fn(),
  switchActiveDevice: modelo.trocar,
  localParticipant: { name: "Ana" },
};
vi.mock("@livekit/components-react", () => ({
  useRoomContext: () => room,
  useConnectionState: () => "connected",
  useAudioPlayback: () => ({ canPlayAudio: true }),
  useLocalParticipant: () => ({
    localParticipant: {
      identity: "local",
      publishData: modelo.publicar,
      setScreenShareEnabled: modelo.compartilhar,
    },
    isCameraEnabled: false,
    isMicrophoneEnabled: false,
    isScreenShareEnabled: modelo.telaAtiva,
  }),
  useParticipants: () => modelo.participantes,
  useTracks: () => modelo.participantes.map((participant) => ({ participant, source: "camera" })),
  useIsSpeaking: () => false,
  isTrackReference: () => false,
  RoomAudioRenderer: () => null,
}));
vi.mock("./Transcricao", () => ({
  useTranscricao: () => ({}),
  SinalTranscricao: () => null,
  PainelTranscricao: () => null,
}));
vi.mock("./api", () => ({
  chamar: vi.fn(async (_base: string, path: string) => {
    if (path === "/convites") return { convite: "convite-sintetico" };
    return {
      reuniao: { estado: "aberta" },
      pode_encerrar: true,
      mensagens: [],
      tem_anteriores: false,
      participantes: [
        { id: "local", mao_levantada: false },
        { id: "remoto", mao_levantada: true },
      ],
    };
  }),
}));
const props = {
  titulo: "Reunião",
  base: "/qa",
  convidado: false,
  participanteId: "local",
  erroInicial: null,
};
const abrir = async (nome: string) => {
  fireEvent.pointerDown(screen.getByRole("button", { name: nome }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  return screen.findByRole("menu");
};
beforeEach(() => {
  vi.clearAllMocks();
  modelo.telaAtiva = false;
  modelo.compartilhar.mockResolvedValue(undefined);
  modelo.trocar.mockResolvedValue(true);
  modelo.enumerar.mockResolvedValue([]);
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getDisplayMedia: vi.fn(),
      enumerateDevices: modelo.enumerar,
    },
  });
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

describe("controles da chamada", () => {
  it("inicia apoio ao conectar o organizador sem abrir painéis", async () => {
    render(<Chamada {...props} permitirInsights />);
    await waitFor(() =>
      expect(chamar).toHaveBeenCalledWith(
        "/qa",
        "/insights",
        { acao: "iniciar_apoio" },
        expect.any(AbortSignal),
      ),
    );
  });
  it("convidado não solicita apoio privado automaticamente", async () => {
    render(<Chamada {...props} permitirInsights convidado />);
    await screen.findByText("Mãos levantadas · 1");
    expect(vi.mocked(chamar).mock.calls.some((c) => c[1] === "/insights")).toBe(false);
  });
  it("mostra aviso persistente com o nome, badge no vídeo e mãos primeiro na lista", async () => {
    render(<Chamada {...props} />);
    await screen.findByText("Mãos levantadas · 1");
    const aviso = screen.getByText("Mãos levantadas · 1").closest('[role="status"]')!;
    expect(aviso).toHaveTextContent("Bia");
    expect(
      within(screen.getByRole("article", { name: "Bia" })).getByText("Mão levantada"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ver participantes" }));
    const painel = screen.getByRole("complementary", { name: "Participantes" });
    expect(within(painel).getAllByRole("listitem")[0]).toHaveTextContent("Bia");
  });

  it("renderiza emojis reais no menu dentro da chamada e no sinal enviado", async () => {
    const tela = render(<Chamada {...props} />);
    const menu = await abrir("Reações");
    expect(tela.container.querySelector("[data-reunioes-chamada]")?.contains(menu)).toBe(true);
    const palma = within(menu).getByRole("menuitem", { name: "Reagir 👏" });
    expect(palma).toHaveTextContent("👏");
    expect(palma.querySelector("svg")).toBeNull();
    expect(palma.querySelector("img")).toHaveAttribute("src", "/reunioes/emojis/1f44f.svg");
    fireEvent.click(palma);
    await screen.findByLabelText("Reação de Você: 👏");
    const [bytes, opcoes] = modelo.publicar.mock.calls[0]!;
    expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual({ emoji: "👏" });
    expect(opcoes).toEqual({
      reliable: false,
      topic: "crm.reunioes.reacao",
    });
  });

  it("carrega dispositivos ao abrir por pointerdown e permite selecionar", async () => {
    modelo.enumerar.mockResolvedValue([{ deviceId: "mic", kind: "audioinput", label: "USB" }]);
    render(<Chamada {...props} />);
    await abrir("Dispositivos");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Microfone: USB" }));
    await waitFor(() => expect(modelo.trocar).toHaveBeenCalledWith("audioinput", "mic"));
  });

  it("explica lista vazia e falha com nova tentativa, em vez de menu invisível", async () => {
    modelo.enumerar.mockRejectedValueOnce(new Error("sem permissão"));
    render(<Chamada {...props} />);
    await abrir("Dispositivos");
    await screen.findByText("Não foi possível listar os dispositivos.");
    fireEvent.click(screen.getByRole("menuitem", { name: "Tentar novamente" }));
    await screen.findByText("Nenhum dispositivo disponível. Confira as permissões do navegador.");
    expect(modelo.enumerar).toHaveBeenCalledTimes(2);
  });

  it("mantém o diálogo de encerramento dentro do elemento de tela cheia", async () => {
    const tela = render(<Chamada {...props} />);
    await screen.findByRole("button", { name: "Mais ações" });
    await abrir("Mais ações");
    fireEvent.click(screen.getByRole("menuitem", { name: "Encerrar" }));
    const dialogo = await screen.findByRole("dialog");
    expect(tela.container.querySelector("[data-reunioes-chamada]")?.contains(dialogo)).toBe(true);
  });

  it("inicia captura no clique sem esperar rede e usa codec interoperável", async () => {
    render(<Chamada {...props} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Compartilhar tela" }));
      expect(modelo.compartilhar).toHaveBeenCalledWith(
        true,
        { audio: false },
        { videoCodec: "vp8" },
      );
    });
  });

  it("explica cancelamento sem retirar a pessoa da reunião", async () => {
    modelo.compartilhar.mockRejectedValue(new DOMException("cancelado", "NotAllowedError"));
    render(<Chamada {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar tela" }));
    await screen.findByText(/O compartilhamento não foi iniciado/);
    expect(room.disconnect).not.toHaveBeenCalled();
  });

  it("informa ausência da API e mantém a opção de parar uma captura já ativa", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
    const tela = render(<Chamada {...props} />);
    await screen.findByRole("button", { name: "Mais ações" });
    expect(screen.getByRole("button", { name: "Compartilhar tela" })).toBeDisabled();
    expect(screen.getByText(/Você ainda pode assistir/)).toBeVisible();
    modelo.telaAtiva = true;
    tela.rerender(<Chamada {...props} />);
    expect(screen.getByRole("button", { name: "Parar compartilhamento" })).toBeEnabled();
  });
});
