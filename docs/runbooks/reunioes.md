# Operar reuniões integradas

## Versão do fork e atualização

A branch `main` acompanha o código original. A distribuição com reuniões e transcrição é
`custom`; os PRs de desenvolvimento são integrados nela. Para conferir o atraso real, atualize
as referências com `git fetch origin` e `git fetch upstream` e execute
`git rev-list --left-right --count origin/custom...upstream/main`: o segundo número deve ser zero
após uma sincronização. Os commits a mais são as alterações do fork.

Antes de integrar a `main`, traga também as tags oficiais com `git fetch upstream --tags`.
Compare os IDs de `git ls-remote --tags upstream` e `git ls-remote --tags origin` e espelhe
somente as tags oficiais faltantes, sem forçar ou sobrescrever uma tag divergente. A automação
de release reconhece assim as versões já cortadas no original, inclusive quando a atualização
traz fragmentos de release já consumidos. O workflow de reuniões publica as imagens da
distribuição `custom` pelo commit aprovado.

Atualizações entram por merge em uma branch `sync/reunioes-upstream-*`, com PR para `custom`.
O CI valida o módulo, isolamento, atualização com dados e imagens. A instância deve receber a
imagem publicada pelo commit aprovado e o baseline correspondente, pelo procedimento de
atualização da instalação, com backup prévio. Sincronizar Git não atualiza uma instância que já
está rodando. Preserve os arquivos locais de configuração e os overrides de rede e proxy.

As migrations privadas já aplicadas ficam intactas em `supabase/legacy-fork/`, fora da numeração
do original. Suas definições permanecem integralmente no baseline. Não execute esses arquivos
históricos manualmente numa instalação: os testes os usam para provar compatibilidade.

## Habilitar

1. Administração → Módulos: instalar **Reuniões**. As tabelas nascem nessa operação; remover o módulo é lógico e preserva o histórico.
2. Administração → Configuração da instalação → Reuniões online: informar endereço público `wss://`, chave e segredo do projeto LiveKit. Endereço interno é opcional. A troca vale sem reiniciar o app; o segredo não é devolvido ao navegador.
3. No servidor LiveKit, desabilitar criação automática: `room: { auto_create: false }`. No Cloud, desligar Automatically create rooms on participant join. Configure o webhook assinado para `https://SEU-CRM/api/v1/webhooks/reunioes`, com a mesma chave usada pelo CRM. Não basta esconder a tela: criação automática permitiria que um token antigo recriasse uma sala encerrada.
4. Na empresa, Atendimento → Reuniões → Configurar: ativar e escolher o prazo do chat. Criar reunião, abrir e copiar o convite quando necessário. O link expira em sete dias; Histórico oferece Revogar convites externos. Quem recebe o link pode ler o histórico do encontro depois de confirmar a entrada.

O app exige HTTPS para câmera, microfone e tela compartilhada fora de localhost. Publicar o CRM por proxy HTTP não publica a mídia: LiveKit precisa de TLS, ICE e TURN acessíveis aos participantes. A configuração de rede depende do servidor escolhido; siga a [documentação oficial de implantação](https://docs.livekit.io/transport/self-hosting/deployment/). A instalação comum do CRM não inicia nem publica serviço de mídia.

As variáveis `REUNIOES_LIVEKIT_URL`, `REUNIOES_LIVEKIT_SERVER_URL`, `REUNIOES_LIVEKIT_API_KEY` e `REUNIOES_LIVEKIT_API_SECRET` são piso de configuração para automação, todas opcionais. O painel prevalece sobre esse piso. Elas não são `NEXT_PUBLIC_*` e não exigem reconstrução da imagem.

## Desenvolvimento local

Com a stack local existente:

```bash
pnpm reunioes:local
pnpm local:up
```

O primeiro comando gera credenciais em `.env.local` e `.runtime/reunioes/livekit.yaml`, com permissão restrita, e inicia a imagem fixada em `docker-compose.reunioes.yml`. Repetir preserva as chaves. O app precisa ser recriado para carregar as variáveis novas. O script recusa sobrescrever credenciais já configuradas fora desse setup. Portas de sinalização 7880/TCP e mídia 7881/TCP e 7882/UDP ficam em loopback. Abra **http://localhost:3000**. Acesso por IP HTTP na rede local não habilita câmera/microfone no navegador.

O compose é apenas local. Não o use como topologia de produção ou prova de conectividade de convidados pela internet. O script conecta o LiveKit à rede da stack existente, por alias interno. O webhook usa `http://app:3000` nessa rede, independente da porta publicada no host. Teste com app fora do Docker deve ajustar apenas o arquivo local em `.runtime`, que não é versionado nem enviado à imagem.

Para o roteiro de aceite, use o app **buildado**, não `next dev`:

```bash
pnpm reunioes:qa
```

O comando cria uma empresa e duas contas sintéticas no Supabase local, instala o módulo pela função oficial e executa `playwright.reunioes.config.ts`. As credenciais ficam em `.runtime/reunioes/qa.json` e nunca são impressas. O script exige ambiente local; não altera o onboarding da conta do dono. O roteiro prova criação ligada ao contato sem negócio, prévia sem token, mídia entre equipe e convidado, chat, mão, reação, saída no celular, reentrada, reconexão com mídia desligada e encerramento com histórico. `REUNIOES_QA_BASE_URL` permite outra porta local. Capturas e traces ficam em `test-results/reunioes`, ignorados pelo Git.

A configuração de QA tem projetos Chromium, Firefox e WebKit, executados com um worker. Prepare os navegadores de teste com `pnpm exec playwright install --with-deps chromium firefox webkit`; para executar apenas o roteiro Chromium existente, use `pnpm reunioes:qa --project chromium`. Os casos de controles medem menus e diálogos realmente pintados em tela cheia, teclado e celular, com temas claro/escuro. Os casos de mídia medem publicação, vídeo recebido e encerramento com fonte controlada nos três motores; Chromium e Firefox também usam a API nativa com fontes sintéticas dos navegadores de teste. O fim externo é simulado pela entrega dos callbacks registrados, pois o Firefox ignora `ended` sintético no MediaStreamTrack. Essas provas não validam o seletor do sistema, permissões de captura em hardware real ou Safari no macOS/iOS. Nenhum navegador é executado em paralelo por essa configuração.

## Falhas e limites

- **Mãos levantadas**: o aviso no alto da chamada informa nomes e quantidade; Ver participantes abre a lista com essas pessoas primeiro. Abaixar a mão remove o destaque. Reações mostram os emojis escolhidos por alguns segundos.
- **Menus durante a chamada**: Dispositivos, Reações, Mais ações e seus diálogos ficam dentro da área em tela cheia. Dispositivos informa quando não há entradas ou falta permissão e oferece nova tentativa após erro.
- **Compartilhamento de tela**: clique em Compartilhar tela e escolha a fonte no seletor do navegador. Precisa de HTTPS ou localhost e de um navegador com captura de tela. Permissões do sistema, como gravação de tela no macOS ou o seletor do ambiente Linux, também precisam permitir a captura. Parar compartilhamento ou o controle nativo do navegador encerra a transmissão. Navegadores sem a API podem assistir a telas; a interface explica quando não podem iniciar uma captura. O áudio da tela não é solicitado.
- **Falta conectar o servidor**: conferir os campos da instalação. “Configurado” significa campos válidos; a entrada ainda pode falhar por TLS/rede/chave incorreta.
- **Aguarde o organizador**: o convidado chegou antes de a reunião abrir. Pode tentar entrar novamente depois da abertura.
- **Encerramento pendente**: a intenção está gravada e nenhum token novo sai. Repetir Concluir encerramento; o scheduler também tenta a cada cinco minutos. Conferir disponibilidade do LiveKit.
- **Chat temporariamente desatualizado**: o aviso some quando uma consulta volta a funcionar. Sinais de mídia não substituem o banco; mensagens confirmadas voltam pelo cursor.
- **Convite deixou de valer**: pedir um link novo ao organizador. Revogação de mídia ativa é reforçada pelo cron em até uma rodada; não é uma revogação instantânea de JWT já emitido.
- **Mídia funciona no localhost mas falha em outra rede**: validar HTTPS/WSS, ICE e TURN com dispositivos e redes reais. O teste local não cobre Safari/iOS, Firefox, Android, firewall corporativo ou qualidade de áudio em hardware real.
- **Retenção**: remove o texto do chat e da transcrição vencidos; participantes e auditoria permanecem. Não configura gravação nem envio de resumo.

O cron `/api/v1/cron/reunioes` usa o segredo existente do scheduler e aparece no crontab distribuído. Sem tabelas, sai sem efeito. Desinstalar/desativar não apaga histórico. A especificação de acesso, persistência e privacidade está em [Reuniões integradas](../specs/reunioes.md).

## Conectar a transcrição cloud

1. Use uma imagem do app que inclua a migration de transcrição, aplique a atualização pelo procedimento do fork e mantenha Reuniões instalado. Não recrie nem zere o banco existente.
2. Reuniões → Configurar → Conectar transcrição: escolha modelo, idioma e região, informe a API key do Deepgram, salve e clique em Testar credencial salva. O teste valida a chave; a permissão de streaming só se confirma na primeira chamada. Não envie chaves pelo chat ou em issues.
3. Como alternativa já suportada pelo CRM para outras IAs, quem administra a instalação pode cadastrar uma chave padrão em Administração → Configuração da instalação. A empresa usa essa chave apenas quando não tem chave própria. A opção Usar padrão da instalação remove a chave própria; confira quem pagará o consumo. Trocas valem para novas sessões; pause e inicie novamente uma sessão existente.
4. Ative Permitir transcrição nesta empresa e salve.
5. No servidor, acrescente `docker-compose.transcricao.yml` aos arquivos de compose **já usados pela instalação**, mantendo os overrides do proxy, selecione `--profile transcricao`, e faça `pull transcricao` seguido de `up -d --no-build transcricao`. Use `TRANSCRICAO_IMAGE=ghcr.io/dryingcore/deskcommcrm-transcricao:COMMIT_PUBLICADO` para fixar a versão publicada pelo workflow Reuniões — transcrição cloud do fork. O segredo interno é o mesmo do app; não publique a porta do serviço.
6. Ao entrar o organizador, a primeira transcrição inicia automaticamente quando permitida e configurada. A prévia informa o processamento cloud. Para retomar uma sessão anterior, abra Transcrição e confirme Iniciar transcrição. A chave nunca aparece na chamada. Pausar interrompe novas falas; o texto confirmado continua no Histórico.

Em desenvolvimento local, use a mesma rede do app e o overlay local existente, passando `.env.local` ao compose sem exibir seu conteúdo. O serviço tem teto de 384 MB e usa STT cloud, sem modelo local. Não faça build na máquina para operar: puxe a imagem publicada pelo CI.

Uma instância atende uma reunião por vez. Sem instância disponível a solicitação falha após cerca de 30 segundos; o painel orienta a verificar o serviço e iniciar novamente. Não há fila duradoura de áudio: falas durante falhas não são recuperadas. Em credencial recusada, confira permissões, saldo e região no Deepgram. A transcrição pode errar e não deve ser tratada como registro literal garantido.

## Preparar e usar insights

Atualize aplicativo **e worker** para os artefatos do mesmo commit. O processamento usa o worker existente (`event_log`), sem serviço ou modelo local adicional. A atualização aplica o apêndice do baseline apenas onde reuniões já está instalado. As migrations privadas, incluindo insights, ficam em `supabase/legacy-fork/` para não disputar a sequência do projeto original.

Mantenha `docker-compose.transcricao.yml` também na recriação do **worker**. Esse overlay limita seu recuo ocioso a cinco segundos; o compose padrão pode esperar trinta segundos, ultrapassando a janela das falas automáticas. O modo opcional faz consultas mais frequentes ao banco, sem acrescentar processos. Essa espera de fila não inclui o tempo da transcrição, da pesquisa e do modelo cloud.

Transcrição e insights iniciam por padrão quando o organizador entra numa nova reunião, desde que a empresa permita a transcrição e tenha um provedor conectado. Os insights acompanham convidados externos, inclusive quem entrar depois. Não é preciso abrir os painéis para iniciar. Na lista de reuniões, o organizador encontra **Preparar insights** antes da chamada. A configuração reúne objetivo, participantes e materiais; **Configurar IA da reunião** abre somente as duas tarefas de IA, já expandidas, com acesso ao cadastro de chave. Uma chave válida escolhida para o ponto funciona mesmo sem chave para o provedor padrão da empresa. Em **Configurar insights**, selecione o lead e use **Iniciar acompanhamento**; **Pausar insights** interrompe a análise sem encerrar a chamada. A transcrição precisa estar ativa; se estiver parada, o painel oferece acesso a ela, preservando sua confirmação de início. Em **Documentos desta reunião**, envie os anexos e espere o estado Disponível; falta de chave de conhecimento aparece como falha. Corrija em IA › Conhecimento e use Tentar preparar novamente, sem reenviar o arquivo. Sem conclusão em três minutos, essa mesma saída fica disponível. O arquivo original não é conservado; o texto preparado é o contexto privado.

Em IA › Provedores, configure **Identificar perguntas na reunião** e **Sugerir resposta na reunião**, usando credenciais e modelos da empresa. Prefira testar acesso ao modelo escolhido: nomes aposentados não garantem acesso pelo provedor. Nenhum modelo é imposto pelo módulo.

Durante a chamada, abra **Insights** para ver somente as sugestões. A engrenagem **Configurar insights** concentra os ajustes; **Voltar aos insights** retorna aos cartões. Para a primeira conferência, selecione o lead na configuração e use **Analisar última fala do lead**, **Analisar uma fala anterior** ou o botão na Transcrição. Confira a fonte citada. Em **Acompanhar por padrão**, escolha convidados externos ou pessoas selecionadas. Pausar persiste após reconectar; retome explicitamente pelos controles. O convidado não recebe o painel. Compartilhar a tela inteira pode mostrar qualquer painel que esteja na tela do vendedor.

Acima da pergunta, cada cartão mostra os tempos registrados da análise: **Fila**, **Identificação**, **Busca**, **Geração** e **Total**. Identificação mede a chamada completa à IA, sem separar seu raciocínio interno. Busca reúne a recuperação dos materiais e a pesquisa web, quando usada. Total soma fila e processamento; não inclui a transcrição nem a atualização do navegador. Se uma análise produzir vários insights, os cartões compartilham suas durações, incluindo as buscas e gerações acumuladas. Etapas sem medição aparecem como **—**; cartões antigos sem medições mostram **Tempos não registrados**. Os valores vêm do trabalho associado a cada insight, inclusive no histórico, e aparecem quando o processador conclui a análise.

Pesquisa web é opcional. A gestão conecta uma chave Tavily em Conectar pesquisa cloud; **Testar com uma busca cloud** usa a chave salva e gera uma consulta cobrada pelo provedor. O organizador libera apenas sites específicos ou, explicitamente, web aberta. Há teto de cinco buscas por reunião. Sem chave ou em erro do serviço, o painel mostra a falha; confira a conexão e analise novamente.

Ao parar ou reconfigurar, trabalhos anteriores perdem autorização. A transcrição e a mídia não dependem do sucesso da IA. Sugestões já obtidas aparecem em **Histórico de insights**, enquanto a retenção permitir. O feedback Incorreto é usado nas próximas sugestões da mesma reunião, sem publicar aprendizado no acervo.

Validação real exige chamada com STT cloud, modelo e embeddings conectados. Testes com resultados simulados validam comportamento e fronteiras, sem provar qualidade, latência ou cobrança de uma conta cloud real.

### Conhecimento do agente, JEV e respostas prontas

Em **Configurar insights → Conhecimento para os insights**, ative **Usar conhecimentos de um agente** e escolha o agente. A reunião consulta seus materiais publicados, junto dos materiais selecionados manualmente e anexos exclusivos. O total é limitado a vinte materiais da empresa; as mudanças de publicação serão verificadas na próxima análise. Confira os estados mostrados e use **Revisar conhecimento dos agentes** para preparar materiais indisponíveis.

**Permitir respostas prontas do acervo** é uma escolha separada, desligada nas configurações antigas. Ela permite aproveitar uma resposta completa de FAQ com fonte vigente e adequada ao assunto. Não transforma automaticamente parágrafos de documentos em respostas prontas. Uma FAQ indexada antes desse recurso precisa ser preparada novamente para fornecer a identidade e a resposta completa da versão indexada. Enquanto isso, continua disponível como evidência para elaboração pela IA.

**Configurar classificação com JEV** leva à tarefa de identificar perguntas e objeções da reunião. Ao clicar em **Religar**, a tela explica quando falta autorização para contexto e abre **Autorizar contexto da conversa?**. O administrador marca o aceite e confirma **Autorizar e religar**; a tarefa passa de **Pausada** para **Só observa**. Depois pode escolher **Deixar o Jev decidir**. O aceite fica registrado com responsável e data, sem precisar confirmá-lo novamente ao pausar e religar. O administrador deve autorizar o alcance de conversa e escolher observar ou decidir; a tarefa não começa a enviar contexto por apenas haver uma chave cadastrada. Observando, a IA de linguagem continua classificando. Decidindo, o JEV classifica falas claras, com prazo curto; ambiguidade, baixa confiança ou falha voltam à IA de linguagem. O modelo vinculado à geração continua sendo o escolhido pela empresa.

Se o classificador de reserva confirmar uma única pergunta, a correspondência lexical com uma FAQ vigente pode dispensar a geração mesmo quando o JEV sinalizar baixa confiança ou ambiguidade. Essa comparação preserva números, moedas, qualificadores e nomes de plano; diferenças meramente gramaticais podem reutilizar a busca antecipada. O conjunto para comparação lexical é completo e limitado a 500 trechos de FAQ: acima disso ou com snapshots inconsistentes, permanece o fluxo conservador anterior. Uma descrição como “plano caro” não substitui o nome de plano já conhecido; uma troca explícita para um plano sem fonte compatível continua removendo a referência anterior. O motivo da reserva distingue baixa confiança, ambiguidade e múltiplos pedidos.

A correspondência semântica reaproveita os candidatos da busca vetorial existente, sem um segundo embedding. Com respostas prontas habilitadas e JEV decidindo, o JEV pode confirmar uma paráfrase, o tipo da oportunidade e a adequação integral de uma das cinco FAQs: intenção, entidade, condições e contexto exigem confiança mínima de 0,95; ambiguidade e múltiplas intenções não podem superar 0,05. Isso dispensa identificação e geração pelo modelo de linguagem quando confirmado. Similaridade vetorial sozinha nunca libera a cópia. Uma condição do mesmo assunto continua valendo; uma negação anterior de outro assunto precisa ser reconhecida como independente. A conferência aceita até 16 turnos e cinco referências, com orçamento de 1.500 bytes UTF-8 para fala, contexto e referências completos. Contexto que não caiba integralmente nesse orçamento, referência desconhecida, conflito, falha ou incerteza conserva a reserva. Um veto semântico não é sobrescrito pelo seletor lexical.

Cada trabalho usa a fala exata da âncora e somente contexto anterior de até 45 segundos, capturados na concessão. O fluxo de áudio não identifica um enunciado completo: fragmentos conservam seus pedidos e entram no contexto, sem agrupamento automático por proximidade. A fila disputa a vaga assim que encontra o evento, sem a antiga espera fixa de 650 ms: esperar não modifica uma âncora que exclui falas futuras. O polling e a ocupação das vagas ainda podem causar fila. Há no máximo duas análises em processamento no banco inteiro, inclusive entre réplicas; duas na mesma reunião exigem perguntas autônomas. Referências implícitas, correções e continuações permanecem seriais. A publicação revalida o limite da reunião e duplicidade sob mutex; referências têm watermark da âncora para impedir que uma conclusão antiga sobrescreva uma nova. Não há serviço adicional nem modelo local.

**Correspondência** mede a conferência semântica separadamente do JEV de classificação. Se o JEV estiver decidindo, a pesquisa web estiver desligada e o contexto completo couber em 1.500 bytes UTF-8, a reserva pode identificar e elaborar a resposta na mesma chamada ao ponto **Sugerir resposta**. Ela aguarda as fontes buscadas em paralelo com o JEV e as reutiliza mesmo quando a pergunta é reescrita. Referências de plano são atualizadas antes do embedding e da classificação. Contextos maiores, modo observação, pesquisa web ou múltiplas intenções sinalizadas pelo JEV conservam o fluxo separado. No modo observação, a identificação continua podendo começar antes do término da busca.

**Análise e resposta** mede a chamada combinada, sem inventar durações separadas para identificação e geração. Um lote inesperado pode conter até três oportunidades; um item sem fundamento na busca inicial recebe consulta e elaboração específicas, com seu tempo de Geração registrado. A validação de citação, fonte, acesso, configuração e versão do acervo continua por item. Um lote aguarda a elaboração completa antes de publicar o primeiro cartão; portanto é necessário comparar a primeira e a última resposta, não só o tempo total. Uma FAQ literal escolhida depois da chamada combinada mostra a origem do acervo e a etapa combinada realizada, sem afirmar que toda geração foi dispensada.

O evento estruturado `reunioes.insights_faq_conferida` registra pontuações sanitizadas, critérios recusados e correlação entre `trabalho_id` e `chamada_id`, sem texto da fala, contexto ou respostas. O trabalho de insight não é gravado em `llm_calls.job_id`, cuja FK pertence à fila de outro domínio. Os cortes de confiança permanecem os mesmos. Esses caminhos reduzem chamadas e espera em casos elegíveis; nenhuma duração fixa é garantida. A latência real depende de STT, fila, rede e provedores, e precisa ser medida nas métricas de novas falas com a configuração real.

Os cartões indicam **Resposta pronta do acervo** ou **Gerada pela IA**; quando a FAQ é confirmada sem chamada combinada, a geração aparece como **Dispensada**. As etapas paralelas podem se sobrepor e não devem ser somadas para obter o total. **Transcrição** estima o intervalo entre `fim_em` do áudio e `recebido_em` do texto final: inclui finalização pelo provedor, transporte e persistência. O fim do áudio usa a origem do fluxo no worker e o offset do provedor; não mede a captura física do microfone e depende do alinhamento dos relógios. A duração da própria fala não entra como latência.

**Total** soma essa estimativa à fila e ao processamento; **Até a tela** soma a mesma estimativa à primeira visualização medida desde o texto recebido. O banco preserva a régua histórica de `recebimento_ate_tela_ms`, sem somar a transcrição duas vezes. Sem timestamps válidos, inclusive se o fim do áudio estiver depois do recebimento, a interface mostra **Transcrição —**, **Total sem transcrição** e **Texto até a tela**. Não substitui ausência por zero. Cartões históricos com timestamps existentes também podem apresentar a estimativa, sem regravar medições.

Se uma resposta pronta estiver inadequada, marque **Incorreto**. A mesma FAQ deixa de ser elegível para reutilização naquela reunião; o acervo de outras reuniões não é alterado automaticamente. Se o material mudar durante a análise, o painel pede conferir os materiais e analisar novamente.

**Busca antecipada** mede a consulta iniciada junto ao JEV; **Busca** mede a espera posterior por fontes, inclusive web quando autorizada. **Publicação** mede a transação de gravação até seu retorno; a chegada à tela inclui eventual espera até abrir o painel. A incerteza indicada junto à tela cobre apenas a rede da medição de exibição, não a estimativa do áudio. O histórico não produz novas amostras de primeira visualização. Sem timestamp de recebimento, o painel não inventa essa medição.

No acompanhamento, as sugestões ficam separadas dos formulários. **Analisar última fala do lead** usa a última fala concluída dos participantes escolhidos, sem procurar num seletor. **Analisar uma fala anterior** preserva a seleção manual. A falha mostrada é a do trabalho mais recente; uma análise concluída não mantém avisos de falhas antigas. Modelos e pesquisa cloud continuam sendo configurados pela gestão, sem iniciar testes pagos automaticamente.
