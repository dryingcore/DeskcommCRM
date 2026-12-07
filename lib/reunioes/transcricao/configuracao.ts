import "server-only";
import { query, queryOne } from "@/lib/db";
import { decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { audit } from "@/lib/audit";
import { ErroReuniao, exigirModulo } from "../service";
import {
  PROVEDORES_STT,
  opcoesSttSchema,
  salvarSttSchema,
  type CredencialStt,
  type EstadoStt,
  type OpcoesStt,
} from "./contratos";

interface Linha extends OpcoesStt {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
  last4: string;
}
const padrao = opcoesSttSchema.parse({ provedor: "deepgram" });
async function daInstalacao(): Promise<CredencialStt | null> {
  const valores = await Promise.all([
    valorDaInstalacao("REUNIOES_STT_PROVEDOR"),
    valorDaInstalacao("REUNIOES_STT_MODELO"),
    valorDaInstalacao("REUNIOES_STT_IDIOMA"),
    valorDaInstalacao("REUNIOES_STT_REGIAO"),
    valorDaInstalacao("REUNIOES_STT_API_KEY"),
  ]);
  const opcoes = opcoesSttSchema.safeParse({
    provedor: valores[0]?.valor || "deepgram",
    modelo: valores[1]?.valor || "nova-3",
    idioma: valores[2]?.valor || "pt-BR",
    regiao: valores[3]?.valor || "global",
  });
  const chave = valores[4]?.valor;
  return opcoes.success && chave ? { ...opcoes.data, chave } : null;
}
export async function resolverStt(orgId?: string): Promise<CredencialStt | null> {
  if (!orgId) return daInstalacao();
  const linha = await queryOne<Linha>(
    "select * from public.reunioes_stt_credenciais where organization_id=$1",
    [orgId],
  );
  if (!linha) return daInstalacao();
  // Uma chave própria inválida não muda silenciosamente quem paga a conta.
  try {
    return {
      ...opcoesSttSchema.parse({
        provedor: linha.provedor,
        modelo: linha.modelo,
        idioma: linha.idioma,
        regiao: linha.regiao,
      }),
      chave: decryptKey(linha),
    };
  } catch {
    return null;
  }
}
export async function estadoStt(orgId?: string): Promise<EstadoStt> {
  if (orgId) await exigirModulo(orgId);
  const propria = orgId
    ? await queryOne<Linha>(
        "select * from public.reunioes_stt_credenciais where organization_id=$1",
        [orgId],
      )
    : null;
  const cfg = await resolverStt(orgId);
  return {
    configurado: !!cfg,
    origem: propria ? "empresa" : cfg ? "instalacao" : "ausente",
    last4: propria?.last4 ?? cfg?.chave.slice(-4) ?? null,
    opcoes: cfg
      ? { provedor: cfg.provedor, modelo: cfg.modelo, idioma: cfg.idioma, regiao: cfg.regiao }
      : padrao,
    provedores: Object.entries(PROVEDORES_STT).map(([id, p]) => ({ id, nome: p.nome })),
  };
}
export async function salvarStt(
  orgId: string,
  usuarioId: string,
  entrada: unknown,
  requestId: string,
) {
  const dados = salvarSttSchema.parse(entrada);
  await exigirModulo(orgId);
  if (dados.usar_padrao)
    await query("delete from public.reunioes_stt_credenciais where organization_id=$1", [orgId]);
  else {
    if (dados.chave) {
      let segredo;
      try {
        segredo = encryptKey(dados.chave);
      } catch {
        throw new ErroReuniao(
          "upstream_unavailable",
          "O cofre desta instalação está indisponível. Nenhuma chave foi salva.",
          503,
        );
      }
      await query(
        `insert into public.reunioes_stt_credenciais(organization_id,provedor,modelo,idioma,regiao,ciphertext,iv,tag,last4)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(organization_id) do update set provedor=excluded.provedor,modelo=excluded.modelo,idioma=excluded.idioma,regiao=excluded.regiao,ciphertext=excluded.ciphertext,iv=excluded.iv,tag=excluded.tag,last4=excluded.last4,atualizada_em=now()`,
        [
          orgId,
          dados.provedor,
          dados.modelo,
          dados.idioma,
          dados.regiao,
          segredo.ciphertext,
          segredo.iv,
          segredo.tag,
          segredo.last4,
        ],
      );
    } else {
      const alteradas = await query<{ organization_id: string }>(
        "update public.reunioes_stt_credenciais set provedor=$2,modelo=$3,idioma=$4,regiao=$5,atualizada_em=now() where organization_id=$1 returning organization_id",
        [orgId, dados.provedor, dados.modelo, dados.idioma, dados.regiao],
      );
      if (!alteradas.length)
        throw new ErroReuniao(
          "validation_error",
          "Informe a chave para conectar o serviço desta empresa.",
          422,
        );
    }
  }
  void audit({
    action: "reunioes.stt_configurado",
    organizationId: orgId,
    actorUserId: usuarioId,
    requestId,
    metadata: { provedor: dados.provedor, origem: dados.usar_padrao ? "instalacao" : "empresa" },
  });
  return estadoStt(orgId);
}
export async function testarStt(orgId?: string) {
  const cfg = await resolverStt(orgId);
  if (!cfg)
    throw new ErroReuniao(
      "validation_error",
      "Conecte um serviço de transcrição antes de validar a chave.",
      422,
    );
  const host = PROVEDORES_STT[cfg.provedor].regioes[cfg.regiao];
  let resposta: Response;
  try {
    resposta = await fetch(`https://${host}/v1/auth/token`, {
      headers: { Authorization: `Token ${cfg.chave}` },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new ErroReuniao(
      "upstream_unavailable",
      "Não foi possível alcançar o serviço de transcrição.",
      503,
    );
  }
  await resposta.body?.cancel();
  if (!resposta.ok)
    throw new ErroReuniao(
      "upstream_unavailable",
      resposta.status === 401 || resposta.status === 403
        ? "O provedor recusou a credencial. Confira a chave e as permissões na conta do serviço."
        : "O provedor não conseguiu validar a credencial agora.",
      503,
    );
  return {
    mensagem:
      "Credencial aceita pelo provedor. A transmissão de áudio será confirmada ao iniciar a transcrição na reunião.",
  };
}
