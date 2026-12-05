import "server-only";
import { z } from "zod";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { valorDaInstalacao } from "@/lib/instalacao/config";
const schema = z.object({
  url: z.url().refine((v) => /^wss?:\/\//.test(v)),
  servidor: z.union([z.literal(""), z.url().refine((v) => /^(?:https?|wss?):\/\//.test(v))]),
  chave: z.string().min(1).max(1024),
  segredo: z.string().min(32).max(8192),
});
export type ConfigLiveKit = z.infer<typeof schema>;
/** Usa o cofre e o painel existentes: troca pela tela vale sem reiniciar o app. */
export async function configuracaoLiveKit(): Promise<ConfigLiveKit> {
  const [url, servidor, chave, segredo] = await Promise.all([
    valorDaInstalacao("REUNIOES_LIVEKIT_URL"),
    valorDaInstalacao("REUNIOES_LIVEKIT_SERVER_URL"),
    valorDaInstalacao("REUNIOES_LIVEKIT_API_KEY"),
    valorDaInstalacao("REUNIOES_LIVEKIT_API_SECRET"),
  ]);
  return schema.parse({
    url: url.valor ?? "",
    servidor: servidor.valor ?? "",
    chave: chave.valor ?? "",
    segredo: segredo.valor ?? "",
  });
}
export async function servidorPronto(): Promise<boolean> {
  try {
    await configuracaoLiveKit();
    return true;
  } catch {
    return false;
  }
}
export async function clienteLiveKit(cfg?: ConfigLiveKit): Promise<RoomServiceClient> {
  const c = cfg ?? (await configuracaoLiveKit());
  return new RoomServiceClient((c.servidor || c.url).replace(/^ws/, "http"), c.chave, c.segredo, {
    requestTimeout: 8,
  });
}
export async function tokenDaSala(
  sala: string,
  identidade: string,
  nome: string,
  cfg?: ConfigLiveKit,
): Promise<string> {
  const c = cfg ?? (await configuracaoLiveKit());
  const token = new AccessToken(c.chave, c.segredo, {
    identity: identidade,
    name: nome,
    ttl: "3m",
  });
  token.addGrant({
    room: sala,
    roomJoin: true,
    roomCreate: false,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
  });
  return token.toJwt();
}
