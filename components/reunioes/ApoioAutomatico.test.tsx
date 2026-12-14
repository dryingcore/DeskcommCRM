import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ chamar: vi.fn() }));
const traduzir = (s: string) => s;
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => traduzir }));
vi.mock("./api", () => ({ chamar: m.chamar }));
import { useApoioAutomatico } from "./ApoioAutomatico";
beforeEach(() => {
  vi.clearAllMocks();
  m.chamar.mockResolvedValue({ transcricao: "preparada" });
});
describe("início automático conectado", () => {
  it("só solicita a preparação quando o organizador está conectado e autorizado", async () => {
    const { rerender } = renderHook(({ ativo }) => useApoioAutomatico("/r", ativo), {
      initialProps: { ativo: false },
    });
    expect(m.chamar).not.toHaveBeenCalled();
    rerender({ ativo: true });
    await waitFor(() =>
      expect(m.chamar).toHaveBeenCalledWith(
        "/r",
        "/insights",
        { acao: "iniciar_apoio" },
        expect.any(AbortSignal),
      ),
    );
    rerender({ ativo: true });
    expect(m.chamar).toHaveBeenCalledOnce();
  });
  it("mostra falta de provedor e permite nova tentativa explícita", async () => {
    m.chamar.mockResolvedValue({ transcricao: "sem_provedor" });
    const { result } = renderHook(() => useApoioAutomatico("/r", true));
    await waitFor(() => expect(result.current.erro).toMatch(/Conecte um provedor/));
  });
});
