/** Preparação pura: o orçamento é conservador (bytes UTF-8), não chars/4. */
export const ORCAMENTO_CONTEXTO_TOKENS = 1500;
export interface FalaContexto {
  nome: string;
  texto: string;
  id?: string;
}
export interface ReferenciaAssunto {
  nome: string;
  fonte_id: string;
  versao_id: string;
  trecho_id: string;
}
export function prepararContexto(
  fala: string,
  contexto: FalaContexto[],
  referencias: ReferenciaAssunto[] = [],
) {
  // Um token não custa mais que os bytes de entrada: prefere reserva a truncar
  // uma negação/condição e declarar a fala inteira compreendida.
  const custo = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
  const atuais = referencias.slice(-5);
  const recente: FalaContexto[] = [];
  if (custo({ fala, referencias: atuais, contexto: recente }) > ORCAMENTO_CONTEXTO_TOKENS)
    return { fala, contexto: [], referencias: atuais, cabe: false };
  for (const turno of contexto.slice(-8).reverse()) {
    const proximo = [turno, ...recente];
    if (custo({ fala, referencias: atuais, contexto: proximo }) > ORCAMENTO_CONTEXTO_TOKENS) break;
    recente.unshift(turno);
  }
  return { fala, contexto: recente, referencias: atuais, cabe: true };
}

export function normalizarPergunta(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
