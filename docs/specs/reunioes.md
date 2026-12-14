# Reuniões integradas do fork

Destino: módulo nativo opcional `reunioes`, com adaptador LiveKit. Sem instalar, a operação comum continua inteira; a provisionadora `fn_reunioes_provisionar` do baseline só cria tabelas quando a instalação escolhe o módulo. Jitsi por link continua independente. Transcrição cloud é opcional e descrita abaixo. Gravação de áudio e vídeo fica fora desta entrega.

A instalação conecta o servidor em Administração → Configuração da instalação → Reuniões online. Os valores usam `valorDaInstalacao`: banco primeiro, ambiente como piso; segredos usam o cofre existente. A empresa liga o recurso e escolhe a retenção em Atendimento → Reuniões → Configurar. A tela informa quando falta configuração. São decisões separadas; instalar não ativa empresas automaticamente.

## Autoridade e ciclo

Equipe autenticada lê histórico da própria empresa. Atendente ou superior cria; qualquer membro pode participar. Organizador ou gestão abre a sala, emite/revoga convites e encerra para todos. Administrador configura a empresa. Toda escrita interna aplica `requireSupportWrite`; a organização vem da sessão validada por `requireRole`, nunca do corpo.

O menu do Inbox abre as reuniões vinculadas ao contato. A criação verifica contato da mesma empresa, não anonimizado, também no banco. Se o resolvedor canônico encontra um negócio aberto, a criação registra `meeting_created` na timeline desse negócio na mesma instrução SQL. Sem negócio resolvido, o vínculo aparece na lista de reuniões do contato e a auditoria continua disponível.

Estados: `planejada` → `aberta` → `encerrando` → `encerrada`. Entrada e fechamento serializam pela linha da reunião. O estado `encerrando` é persistido antes da chamada remota, bloqueia novos tokens e permite repetir o encerramento. A lista oferece Concluir encerramento; o cron também retoma. Fechar uma reunião planejada não depende da mídia. Uma sala vazia termina pelo servidor; uma reunião encerrada não reabre: cria-se outra reunião.

O servidor precisa desabilitar criação automática de salas. O CRM cria explicitamente e emite JWT de três minutos, limitado ao nome aleatório da sala e ao UUID do participante, sem `roomCreate` nem atualização de identidade. Nome de sala não é reutilizado entre reuniões. O identificador do evento LiveKit é opaco (`EV_...`), separado dos UUIDs do domínio. Webhooks verificam assinatura e checksum do corpo original; recibo por ID, SID da sala e relógio do evento impedem duplicação e eventos de outra encarnação. Falta de webhook é reconciliada pelo cron após dez minutos.

## Convidados e privacidade

Convites têm 256 bits aleatórios no path, validade de sete dias e apenas SHA-256 no banco. Nada envia o convite automaticamente a terceiros: a pessoa copia o link. Entrada externa exige nome e gera sessão de doze horas em cookie HttpOnly, SameSite=Strict, limitado ao caminho daquele convite. O servidor decide reunião e autor pela sessão; Origin e limites por IP/convite protegem as escritas públicas. Convidado aguarda a abertura pelo organizador.

Quem tem o link e uma sessão de participante pode ler o chat da reunião, inclusive mensagens anteriores à sua entrada. A preparação informa a persistência do histórico. Convidado não recebe IDs de contato ou propriedade da empresa. Convite revogado ou vencido e empresa desativada/suspensa bloqueiam consultas e emissão de credenciais novas. O cliente sai ao receber 401/403/404. O cron, a cada cinco minutos, também remove conexões com associação revogada ou convite indisponível, e encerra salas desativadas, inclusive depois da desinstalação lógica do módulo. Esse prazo é o limite de revogação de uma conexão de mídia já estabelecida, sujeito à disponibilidade do servidor.

Tabelas têm organização obrigatória, RLS e FKs entre reunião, participante e mensagem. A sessão autenticada lê somente reuniões, configuração e chat da própria empresa. Participantes, convites e recibos de evento são exclusivos do servidor e chegam pela API autorizada; hashes não são expostos por PostgREST. Escrita passa pelo servidor e filtra organização. A cascata LGPD redige título, nomes e mensagens das reuniões ligadas ao contato. Depois da anonimização, novos participantes, convites e mensagens desse encontro são recusados também no banco; o cron encerra a mídia remanescente. A retenção remove mensagens em lotes de mil após o prazo contado do encerramento; não remove automaticamente participantes ou auditoria. O expurgo ocorre antes das chamadas de mídia, inclusive se o LiveKit estiver fora do ar. O cron roda também para empresas desativadas e registra o expurgo por empresa.

## Interação e recuperação

A lista usa toda a largura disponível na casca do CRM e apresenta assunto, horário, estado e ações em linhas responsivas. A busca por assunto ignora acentos e combina com o filtro de estado; o filtro Em andamento inclui encerramentos pendentes. Os filtros operam nas reuniões já carregadas e preservam a paginação, com aviso para ampliar a busca quando há mais páginas.

Prévia usa mídia local efêmera: não pede token, não entra numa sala e encerra capturas ao desmontar, inclusive respostas atrasadas. Dispositivos começam desligados. A sala oferece câmera, microfone, tela compartilhada, seleção de entrada, grade/destaque, tela cheia, chat e participantes em painéis. A reentrada começa com mídia desligada; a reconexão da sessão usa o ciclo de tracks do SDK e revalida a entrada no CRM sem reaplicar escolhas antigas de mídia.

Chat usa banco, chave idempotente por participante e paginação por bigint. Sinais confiáveis do LiveKit antecipam a atualização; consulta a cada cinco segundos recupera sinais perdidos. Carregar mensagens anteriores é independente do cursor de novas mensagens. Texto é renderizado como texto, sem HTML. Reações exibem o emoji escolhido e usam canal não confiável, enum fechado, identidade do participante LiveKit e duração medida no receptor; a carga não pode escolher remetente ou duração. Mão levantada é persistida, com aviso contínuo na chamada, nome, destaque no quadro e prioridade na lista de participantes.

`PortalScope` mantém menus e diálogos dentro do elemento da chamada, inclusive na top layer de tela cheia. Fora desse escopo os portais compartilhados continuam usando o body. A seleção de dispositivos carrega ao abrir por mouse, toque ou teclado; carregamento, lista vazia e falha são visíveis, com nova tentativa. Trocar uma entrada não liga câmera ou microfone que estavam desligados.

Os sete emojis de reação/mão são recursos gráficos locais, não ícones genéricos nem uma dependência da fonte instalada no navegador. `EmojiReuniao` conserva o valor Unicode, e os SVGs fixados do Twemoji são distribuídos em `public/reunioes/emojis`, com licença e atribuição nessa pasta. Nenhum participante busca emojis em CDN externa.

Compartilhamento usa a API nativa pelo SDK, iniciado diretamente pelo clique, com vídeo VP8 e sem exigir captura de áudio da tela. Não escolhe fonte automaticamente nem contorna permissões. Cancelamento ou falha de captura preserva a reunião e mostra como tentar novamente; o SDK acompanha o encerramento da faixa pelo navegador. HTTPS/localhost e `getDisplayMedia` são exigidos para iniciar; ausência da API é explicada sem impedir a recepção de telas. Suporte à captura depende também do navegador e do sistema operacional: motores automatizados não provam Safari/macOS, dispositivos móveis ou permissões reais de gravação de tela.

REST interno: `/api/v1/reunioes` (GET/POST), `/configuracao` (GET/PATCH), `/:id` (GET) e POST `/:id/{entrar,convites,revogar,encerrar,mensagens,mao,sair}`. Listagem usa cursor opaco assinado e desempate por UUID. Chat recebe `antes` ou `depois` como ID decimal. Público: `/api/public/reunioes/:convite`, GET `estado`, POST `entrar`, `mensagens`, `mao`, `sair`. Webhook: POST `/api/v1/webhooks/reunioes`; manutenção: GET/POST `/api/v1/cron/reunioes`, com segredo canônico de cron.

## Living System Checklist

1. Entrada: equipe pela sessão do CRM; convidado pelo convite e cookie; eventos pela assinatura LiveKit.
2. Saída: `SalaReuniao`/`ListaReunioes`, histórico, timeline de negócio resolvido e adaptador de mídia.
3. Registro: ações `reunioes.*` em `api_audit_log`; chat e presença nas tabelas do módulo.
4. Visibilidade: painéis da chamada, diálogo Histórico, lista por contato e auditoria existente.
5. Porta: `NAV_CATALOG` em Atendimento; menu do Inbox para o contato; convite público separado.
6. Anti-morte: encerramento pendente visível e repetível; cron retoma fechamento e reconcilia salas ausentes. Reunião não envia follow-up automaticamente: o encerramento é explícito e não cria uma demanda comercial.
7. Configuração: cofre da instalação, instalação do módulo e configuração da empresa, com estado de falta na tela.
8. Continuidade: contexto preservado no contato/negócio, chat acessível à equipe; a transcrição cloud preserva o texto para consulta humana; não há resumo ou ação automática de IA.
9. Retorno: falha de rede mantém encerramento pendente; retry e cron alteram o estado; o chat recupera mensagens pelo cursor. Não há decisão automática de atendimento ou avaliação da conversa.
10. Mapa: `docs/architecture/reunioes.architecture.json`, com entradas e saídas concretas.

A entrada no inventário de prova dos módulos acrescenta as seis tabelas à mesma régua de RLS, sem remover ou enfraquecer as asserções existentes.

## Histórico da distribuição própria

A migration privada `20261205173000_9659_reunioes_modulo_opcional.sql`, aplicada antes da atualização do fork, permanece sem alterações em `supabase/legacy-fork/`. Ela foi arquivada para não disputar o número 9659 com a migration oficial de conversas arquivadas. O histórico Git conserva o caminho original. A instalação e a atualização usam o baseline atual e a provisionadora `fn_reunioes_provisionar` do baseline; as tabelas e os dados existentes são preservados por DDL idempotente. As migrations privadas 9667 (reuniões) e 9668 (transcrição) também permanecem intactas em `supabase/legacy-fork/`, pois o original passou a usar esses números para mudanças independentes. A sequência `supabase/migrations/` fica reservada ao original; o baseline contém integralmente as definições privadas e é a fonte de instalação e atualização deste fork. Os arquivos históricos são fixtures de regressão e não fazem parte da contribuição ao projeto original.

## Transcrição cloud opcional

Destino: módulo nativo opcional e infraestrutura de mídia. Sem instalação, empresa habilitada e serviço de transcrição, o CRM mantém a operação comum. A configuração da empresa não ativa captura automaticamente: o organizador ou a gestão confirma o envio ao provedor na chamada. A prévia e a entrada informam a possibilidade; o estado é mostrado a equipe e convidados, inclusive entradas tardias. O painel Transcrição é vizinho de Chat e Participantes. Histórico permite consultar o texto depois.

Credenciais seguem a precedência do resolvedor LLM existente: chave própria da organização primeiro; sem chave própria, chave padrão da instalação. Uma chave própria inválida não provoca troca silenciosa de pagador. A superfície é Reuniões → Configurar → Conectar transcrição e Administração → Configuração da instalação. A API expõe origem e últimos quatro caracteres, nunca a chave. Os eventos de auditoria não carregam texto nem áudio.

A abstração de STT é o contrato PCM → parcial/final do adapter em `workers/reunioes-transcricao/provedores.mjs`; o catálogo compartilhado é `lib/reunioes/transcricao/provedores.json`. Somente Deepgram é implementado inicialmente. Adicionar um STT cloud exige adapter, catálogo, validação e testes; o usuário não cadastra endpoints arbitrários. Não há serviço de modelo local. O worker usa um participante oculto que só assina microfones autorizados, com token curto e sem publicação. Não transcreve o áudio da tela compartilhada.

O servidor controla a concessão de 12 segundos, renovada por pulso a cada dois segundos. Perder a comunicação interrompe a captação; reiniciar o serviço não assume sessões antigas. Falas finais são idempotentes por sessão/fluxo/intervalo, parciais expiram em cinco segundos. Pausar, encerrar, revogar acesso, anonimizar o contato ou desligar o recurso interrompe a autorização. O watchdog marca sessões sem serviço como falha, mostrando a ação de iniciar novamente. A retenção do chat alcança o texto; a cascata LGPD redige texto e parciais ligados ao contato.

Limites iniciais: uma reunião por instância de worker, 16 microfones simultâneos, seis horas por sessão. Outras instâncias podem consumir trabalhos separados; não há autoscaling. Cada faixa abre um stream cloud e gera consumo na conta da credencial. Falhas do provedor encerram a sessão visivelmente; não há troca automática de provedor ou promessa de recuperar falas não captadas. O CRM não persiste áudio; a política de processamento do provedor é definida na conta cloud.

REST: `GET/POST /api/v1/reunioes/:id/transcricao`, `GET /api/public/reunioes/:convite/transcricao`, `GET/POST /api/v1/reunioes/stt`. O canal de controle do serviço é `POST /api/internal/reunioes-transcricao`, autenticado pelo segredo interno canônico e cercado por concessão por trabalho; não aceita organização escolhida pelo chamador.

Checklist complementar: entrada são microfones autorizados e confirmação do organizador; saída é o painel e Histórico; registro são sessões, falas e auditoria; porta são os controles existentes da reunião; anti-morte é a concessão com prazo e falha visível com nova tentativa; configuração tem chave, teste e origem; continuidade entrega contexto ao humano, sem automação comercial; erro exige nova sessão e preserva o texto anterior; o mapa conecta controle, worker, provedor e histórico.

## Insights privados de vendas

Destino: ambos. A jornada pertence ao módulo opcional de reuniões; a extração de texto e os pontos de IA são capacidades compartilhadas do núcleo, com consumidores concretos nesta jornada. Sem ativar insights, reuniões e atendimento continuam operando.

O organizador ou a gestão prepara objetivo, até vinte materiais da empresa, até dez anexos exclusivos (PDF, TXT, MD, CSV; 5 MB e 120 mil caracteres por arquivo), participantes acompanhados e política de web. O envio conserva o texto extraído, sem guardar o binário original. Extrator, chunker e embeddings são os mesmos do acervo; documentos e vetores exclusivos ficam em tabelas próprias do módulo e nunca viram fontes globais. A família de embeddings permanece a da empresa; trocar de família exige preparar os anexos novamente. A indexação tem concessão exclusiva e prazo; depois de três minutos sem conclusão, a tela oferece Tentar preparar novamente, reutilizando o texto guardado. Uma execução antiga não publica por cima da nova.

REST: GET/POST `/api/v1/reunioes/:id/insights`, POST `.../documentos`, POST `.../pesquisa`. Não há rota pública para insights. Agente ou superior, com participação registrada, pode consultar e analisar; organizador ou gestão configura; conectar a pesquisa exige gestão. Ser membro da empresa sem participar não libera a reunião. Permissões, empresa ativa, contato anonimizado e retenção são rechecados no servidor. Leituras são privadas e não armazenáveis em cache. Sem grants para `anon`/`authenticated` nas tabelas; só os handlers autorizados consultam por serviço.

Gravações de contexto e derivados usam o mutex canônico `fn_service_lock`, seguido do contato e da reunião, em transação curta. Chamadas cloud ficam fora desse bloqueio. Se a publicação vencer a corrida, a anonimização alcança o conteúdo gravado; se a anonimização vencer, a publicação tardia é recusada.

Configuração usa revisão otimista. Toda mudança cancela análises pendentes; remover um anexo invalida a revisão atomicamente. O modo automático usa apenas falas finais dos participantes selecionados. Trigger grava trabalho e `event_log` na mesma transação, sem HTTP. Janelas de oito segundos agrupam o fluxo e o consumidor espera 2,5 segundos antes de reunir o contexto recente. Perguntas recentes e feedback incorreto entram na seleção; confirmações curtas não chegam ao modelo. Trabalhos automáticos com mais de vinte segundos são descartados, evitando cobrança por backlog.

O consumidor `reunioes-insights.v1`, registrado no dreno existente, revalida a configuração, a pessoa que ativou, sua participação atual, o contato, a reunião e a transcrição automática. O overlay opcional de transcrição limita o recuo ocioso do worker a cinco segundos; deve acompanhar sua recriação. Não há outro processo de IA. Uma análise por reunião é processada por vez; concessão exclusiva, prazo de noventa segundos e cancelamento de chamadas em quarenta e cinco segundos. No máximo trezentos pedidos persistidos por reunião e de uma a cem sugestões configuráveis (padrão trinta). Os trezentos pedidos limitam também tentativas sem oportunidade ou com falha; o teto de sugestões conta cartões persistidos. A fila não retenta chamadas de IA silenciosamente: falhas aparecem no painel e uma pessoa escolhe analisar novamente.

Os pontos `reunioes_detectar_oportunidade` e `reunioes_sugerir_resposta` passam por `runModelCall`, com bindings, credenciais, orçamento e `llm_calls` canônicos; não há SDK de fabricante no módulo. A saída JSON tem validação Zod e citações limitadas aos IDs recuperados. Sem evidência não há afirmação factual sugerida. O vendedor recebe a pergunta, citação literal, resposta, fundamento, próxima pergunta e trechos das fontes. Não há envio ao lead ou operação automática de CRM.

Pesquisa é adapter cloud independente do modelo. O primeiro é Tavily, com credencial da empresa no cofre, configuração e teste em tela. Desligada por padrão; pode limitar sites/caminhos ou permitir web aberta. A consulta é sintetizada sem dados pessoais e higienizada; só o endpoint fixo recebe a chave por header, sem redirects. Resultados são filtrados novamente por HTTPS, host e caminho; até três resultados e cinco buscas por reunião, contando tentativas. Não se navega em páginas com o processo local. Conteúdo externo é dado, nunca instrução. Pesquisa e STT são cobrados pelos serviços conectados; o custo do modelo está na tela de execuções de IA.

Histórico e anexos seguem a retenção da reunião; a manutenção remove documentos, vetores, pedidos, sugestões e feedback por cascata. As seções com texto, fontes e vetores participam do expurgo LGPD. Auditoria contém apenas IDs e estados, sem texto, documento ou credencial.

Living System Checklist: entrada em falas finais e ações do organizador; saída no painel `PainelInsights`; registro em trabalhos, sugestões, feedback, `llm_calls` e auditoria; portas na lista, preparação e controles da chamada; prazo e falha acionável evitam carregamento sem fim; configuração em Preparar insights e IA › Provedores; humano escolhe usar a sugestão e sua próxima pergunta; feedback incorreto altera o contexto das próximas sugestões da mesma reunião; mapa em `docs/architecture/reunioes.architecture.json`. A aprovação de uma base permanente a partir do feedback não é automática.

O painel de insights separa **Acompanhar** (iniciar/pausar, última fala, sugestões e fontes) de **Preparar** (objetivo, lead, materiais, documentos e pesquisa opcional). A preparação anterior à chamada abre diretamente a segunda aba. O atalho `?reunioes=1` no painel de provedores apresenta somente as duas tarefas de reunião, já expandidas, e não altera o padrão global de IA. Falhas de credencial e modelo têm códigos próprios; o painel considera o trabalho mais recente para não perpetuar erros superados.
