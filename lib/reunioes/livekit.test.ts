// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { AccessToken, TokenVerifier } from "livekit-server-sdk";
vi.mock("@/lib/env", () => ({
  env: {
    REUNIOES_LIVEKIT_URL: "ws://localhost:7880",
    REUNIOES_LIVEKIT_API_KEY: "teste",
    REUNIOES_LIVEKIT_API_SECRET: "segredo-sintetico-de-teste-32-caracteres",
    SUPABASE_SERVICE_ROLE_KEY: "cursor-sintetico",
  },
}));
vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: async (chave: string) => ({
    valor:
      (
        {
          REUNIOES_LIVEKIT_URL: "ws://localhost:7880",
          REUNIOES_LIVEKIT_API_KEY: "teste",
          REUNIOES_LIVEKIT_API_SECRET: "segredo-sintetico-de-teste-32-caracteres",
        } as Record<string, string>
      )[chave] ?? "",
  }),
}));
import { tokenDaSala } from "./livekit";
import { verificarEvento } from "./eventos";
import { lerCursor, criarCursor } from "./pagina";
import { scrubUrl } from "@/lib/sentry/scrub";
const segredo = "segredo-sintetico-de-teste-32-caracteres";
describe("credenciais e eventos de mídia", () => {
  it("emite token curto limitado à sala, sem criação nem alteração de identidade", async () => {
    const token = await tokenDaSala("sala-teste", "dc001122-0000-4000-8000-000000000001", "Pessoa");
    const claims = await new TokenVerifier("teste", segredo).verify(token);
    expect(claims.sub).toBe("dc001122-0000-4000-8000-000000000001");
    expect(claims.video).toMatchObject({
      room: "sala-teste",
      roomJoin: true,
      roomCreate: false,
      canUpdateOwnMetadata: false,
    });
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
    expect(payload.exp - payload.nbf).toBeLessThanOrEqual(180);
  });
  it("verifica assinatura e checksum do corpo antes de aceitar webhook", async () => {
    const corpo = JSON.stringify({
      id: "dc001122-0000-4000-8000-000000000001",
      event: "room_finished",
      createdAt: String(Math.floor(Date.now() / 1000)),
      room: { name: "sala", sid: "RM_teste" },
    });
    const token = new AccessToken("teste", segredo, { ttl: "1m" });
    token.sha256 = createHash("sha256").update(corpo).digest("base64");
    const assinatura = await token.toJwt();
    expect((await verificarEvento(corpo, assinatura)).event).toBe("room_finished");
    await expect(verificarEvento(corpo.replace('"sala"', '"outra"'), assinatura)).rejects.toThrow();
    await expect(verificarEvento(corpo, "forjada")).rejects.toThrow();
  });
  it("cursor preserva microssegundos e não aceita alteração de posição", () => {
    const entrada = {
      data: "2026-12-05T12:00:00.123456Z",
      id: "dc001122-0000-4000-8000-000000000001",
    };
    const c = criarCursor(entrada.data, entrada.id);
    expect(lerCursor(c)).toEqual(entrada);
    expect(() => lerCursor(c + "x")).toThrow();
    expect(() => lerCursor("malformado")).toThrow();
  });
  it("telemetria não recebe o segredo do link de convidado", () => {
    const segredo = "a".repeat(43);
    for (const caminho of [
      `/reunioes/convite/${segredo}`,
      `/api/public/reunioes/${segredo}/entrar`,
    ])
      expect(scrubUrl("https://crm.example" + caminho)).not.toContain(segredo);
  });
});
