/** Limite compartilhado pelo snapshot, elegibilidade direta e contrato do cartão. */
export const LIMITE_RESPOSTA_PRONTA = 1800;

export function snapshotDaFaq(item: {
  id: string;
  question: string;
  answer: string;
  updated_at: string;
}) {
  return {
    source_type: "faq",
    pergunta: item.question,
    faq_id: item.id,
    // Respostas longas permanecem nos chunks, sem cópias integrais por metadata.
    resposta: item.answer.length <= LIMITE_RESPOSTA_PRONTA ? item.answer : undefined,
    faq_atualizada_em: item.updated_at,
  };
}
