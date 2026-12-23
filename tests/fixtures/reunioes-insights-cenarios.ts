/** Cem cenários determinísticos da política de FAQ. Não medem qualidade/latência de modelos cloud. */
const perguntas = [
  ["Qual o prazo de entrega?", "De três a cinco dias úteis."],
  ["Como funciona o suporte?", "Pelo chat no horário comercial."],
  ["Como cancelar a assinatura?", "Solicite o cancelamento pelo painel."],
  ["Como alterar o cadastro?", "Abra seu perfil e salve as alterações."],
  ["Como solicitar segunda via?", "Abra a cobrança e selecione segunda via."],
  ["Qual o horário de atendimento?", "De segunda a sexta, das 9h às 18h."],
  ["Como acompanhar o pedido?", "Consulte o código de rastreamento no painel."],
  ["Como funciona a devolução?", "Consulte as condições cadastradas na política de devolução."],
  ["Como agendar uma demonstração?", "Escolha um horário disponível na agenda."],
  ["Como atualizar o aplicativo?", "Use a loja de aplicativos do seu dispositivo."],
  ["Como recuperar a senha?", "Use a opção de recuperação na tela de entrada."],
  ["Como adicionar um usuário?", "Abra a equipe e envie um convite."],
  ["Como emitir uma nota?", "Abra a venda e selecione emitir nota."],
  ["Como exportar um relatório?", "Abra o relatório e selecione exportar."],
  ["Como mudar o endereço?", "Abra o perfil e atualize o endereço cadastrado."],
  ["Como confirmar uma reserva?", "Confira os dados e selecione confirmar."],
  ["Como consultar o estoque?", "Abra o catálogo e consulte a disponibilidade."],
  ["Como começar uma jornada?", "Abra o início e selecione iniciar jornada."],
  ["Como enviar um documento?", "Abra os materiais e selecione adicionar arquivo."],
  ["Como registrar uma atividade?", "Abra as atividades e selecione criar atividade."],
] as const;

export const CENARIOS_INSIGHTS = perguntas.flatMap(([pergunta, resposta], i) => [
  { id: `${i}-literal`, pergunta, resposta, fala: pergunta, pronta: true },
  {
    id: `${i}-grafia`,
    pergunta,
    resposta,
    fala: pergunta.toUpperCase().replace("?", "!!"),
    pronta: true,
  },
  {
    id: `${i}-condicao`,
    pergunta,
    resposta,
    fala: `${pergunta.slice(0, -1)} para minha filial internacional?`,
    pronta: false,
  },
  { id: `${i}-negacao`, pergunta, resposta, fala: `Não quero isso. ${pergunta}`, pronta: false },
  {
    id: `${i}-multipla`,
    pergunta,
    resposta,
    fala: `${pergunta} E qual a política de parcelamento?`,
    pronta: false,
  },
]);
