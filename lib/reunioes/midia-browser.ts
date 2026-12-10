const identidade = (texto: string) => texto;
export function indisponibilidadeDaTela(
  seguro: boolean,
  capturaDisponivel: boolean,
  t = identidade,
) {
  if (!seguro) return t("Para compartilhar a tela, abra a reunião por HTTPS ou localhost.");
  if (!capturaDisponivel)
    return t(
      "Este navegador não permite compartilhar a tela. Você ainda pode assistir às telas dos participantes.",
    );
  return null;
}

export function mensagemDeErroDaTela(erro: unknown, t = identidade) {
  const nome = erro && typeof erro === "object" && "name" in erro ? erro.name : "";
  if (nome === "NotAllowedError" || nome === "AbortError")
    return t(
      "O compartilhamento não foi iniciado. Escolha uma tela e autorize o compartilhamento para tentar novamente.",
    );
  if (nome === "NotReadableError")
    return t(
      "O sistema não permitiu capturar a tela. Confira a permissão de gravação de tela e tente novamente.",
    );
  if (nome === "InvalidStateError")
    return t("Clique novamente em Compartilhar tela com a janela da reunião em foco.");
  return t(
    "Não foi possível compartilhar a tela. Confira as permissões do navegador e tente novamente.",
  );
}
