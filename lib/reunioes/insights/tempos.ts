/** Fim do áudio estimado pelo worker até a persistência da transcrição final. */
export function estimarTempoTranscricao(
  fimEm: string | Date | null | undefined,
  recebidoEm: string | Date | null | undefined,
): number | null {
  if (!fimEm || !recebidoEm) return null;
  const recebido = recebidoEm instanceof Date ? recebidoEm.getTime() : Date.parse(recebidoEm);
  const fim = fimEm instanceof Date ? fimEm.getTime() : Date.parse(fimEm);
  const duracao = recebido - fim;
  // Relógios inconsistentes ou datas ausentes não são uma transcrição de 0 ms.
  return Number.isFinite(duracao) && duracao >= 0 ? duracao : null;
}
