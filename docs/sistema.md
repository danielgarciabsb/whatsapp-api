# Guia do sistema WhatsApp API

[Início](../README.md) · [API REST](api-rest.md) · [Instalação local](#instalação-local) · [Docker Compose](#docker-compose) · [Kubernetes](#kubernetes) · [Diagnóstico](#diagnóstico)

O serviço associa uma conta WhatsApp a uma instância e permite enviar texto e imagens pelo painel ou pela API. A integração usa Baileys e é independente da API oficial do WhatsApp. Use uma conta de teste e destinatários que autorizaram o contacto. O funcionamento pode mudar e a conta pode ser bloqueada.

## Instalação local

Use Node.js 22.18 ou superior com npm. Execute os comandos na raiz do projeto.

```sh
npm ci --ignore-scripts
npm run setup
npm run build
npm start
```

1. Abra [o painel local](http://localhost:3000) e entre com o valor de `API_TOKEN` definido na instalação. O comando `npm run setup` cria um token aleatório em `.env` e preserva um ficheiro existente.
2. Em **Configurações → Acesso ao painel**, escolha os métodos de acesso e guarde. Ao ativar **Basic Auth**, introduza o utilizador e a palavra-passe na janela nativa do navegador para entrar.
3. No WhatsApp do telemóvel, abra **Dispositivos associados** e escolha **Associar um dispositivo**. Leia o QR Code no painel. O código renova-se automaticamente.
4. Aguarde **Conectado**. Escolha o separador **Pessoas**, **Grupos** ou **Canais**.
5. Abra **Documentação** para consultar o guia do sistema ou usar o Swagger. Os botões de execução do Swagger fazem pedidos reais, incluindo envio e desconexão.

Em **Configurações → Fuso horário**, escolha o fuso usado nas datas, nos agendamentos, nos totais diários e no preenchimento das mensagens. A preferência fica guardada neste navegador. Selecione **Fuso do navegador** para voltar à deteção automática. Os agendamentos já confirmados e as janelas de envio mantêm os respetivos fusos.

No cabeçalho, use a lua para ativar o tema escuro ou o sol para voltar ao tema claro. O navegador guarda a sua escolha.

## Acesso ao painel

Em **Configurações → Acesso ao painel**, escolha os métodos de acesso. Com **Basic Auth** ativo, o navegador pede essas credenciais na janela nativa, mesmo ao abrir diretamente Configurações ou Conversas. A [documentação](http://localhost:3000/docs) é pública. Para executar pedidos no Swagger, abra a documentação a partir do painel autenticado.

Com apenas **Basic Auth** ativo, o painel abre após a janela nativa. Se também ativar **Chave de API**, escolha o método no formulário. A opção **Basic Auth** usa a autenticação já validada pelo navegador. Os métodos alternativos pedem as respetivas credenciais.

A **Chave de API (API_TOKEN)** usa o valor definido na instalação. O método fica ativo por omissão, incluindo após a reposição de fábrica. Para deixar de aceitar o token no acesso ao painel, desmarque **Ativar método** em **Chave de API (API_TOKEN)** e guarde. Os pedidos REST diretos continuam a usar `X-API-Key: <API_TOKEN>`.

Com uma sessão autenticada, use o botão de olho junto de **API Key** para revelar o token. Se o servidor obtiver o token de um `.env` local, introduza a nova chave no mesmo campo, escolha **Trocar chave de API** e confirme. A troca atualiza o ficheiro, invalida a chave antiga e encerra as sessões do painel. Se o token vier do ambiente do processo, altere-o na configuração do serviço.

Para desligar a janela nativa, desmarque **Ativar método** em **Basic Auth** e guarde. Se guardar todos os métodos desativados, qualquer pessoa com acesso ao endereço pode abrir e usar o painel. Desativar Basic Auth conserva as credenciais guardadas. Para reativá-lo com os mesmos dados, deixe os campos em branco. Defina uma palavra-passe diferente de `API_TOKEN`. O servidor aplica limites separados de dez tentativas por minuto por endereço IP à janela nativa e à criação de sessões.

A configuração aplica-se a toda a instalação, incluindo antes de associar uma conta e depois de mudar de conta WhatsApp. Os verificadores scrypt de Basic Auth ficam na base `data/channels.sqlite`. As credenciais do webhook pertencem à conta associada e são usadas para entregar eventos ao recetor. [Armazenamento de credenciais da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

A sessão do painel dura até oito horas. O token da sessão fica em memória no servidor e no separador. Num acesso normal, o navegador pode reutilizar as credenciais Basic da janela nativa. Quando a autenticação está ativa, **Sair** revoga a sessão e mostra a seleção dos métodos ativos, mesmo se houver só um. A marca de saída continua válida ao recarregar ou abrir outro endereço do painel. Para voltar a entrar, envie a credencial do método escolhido pelo formulário. Se escolher **Basic Auth**, introduza o utilizador e a palavra-passe na página. Guardar alterações nos métodos ou nas credenciais revoga as sessões do painel e encerra os fluxos de eventos. Para acesso remoto, sirva o painel por HTTPS. **Desconectar**, em **Configurações → Conta WhatsApp**, desassocia a conta WhatsApp. [Basic Auth no navegador](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication#basic_authentication_scheme) · [Gestão de sessões da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

Se usava uma chave personalizada do painel ou Bearer Token, use agora o valor de `API_TOKEN` da instalação.

### Recuperar o acesso ao painel

1. Defina temporariamente `UI_AUTH_RECOVERY=true` para suspender a janela de Basic Auth. No serviço local, edite `.env` ou o ambiente do processo e reinicie. No Compose, edite `.env` e execute `docker compose up -d` para recriar o contentor. No Kubernetes, execute `kubectl set env statefulset/whatsapp-api UI_AUTH_RECOVERY=true` e aguarde `kubectl rollout status statefulset/whatsapp-api`.
2. No formulário de acesso, escolha a chave associada a **API_TOKEN** e entre com o valor atual de `API_TOKEN`. Em **Configurações → Acesso ao painel**, reveja os métodos de acesso e confirme que consegue iniciar sessão.
3. Volte a definir `UI_AUTH_RECOVERY=false` e aplique a configuração da mesma forma. Os clientes REST continuam a usar `X-API-Key: <API_TOKEN>` durante todo o processo.

## Usar o painel

| Página | Acesso | O que fazer |
| --- | --- | --- |
| [Painel](http://localhost:3000/) | Após iniciar sessão | Associar a conta, consultar o estado e enviar mensagens. |
| [Configurações](http://localhost:3000/settings) | Engrenagem à esquerda de Documentação | Gerir o acesso ao painel, a conta, o idioma, o histórico e o webhook das conversas. Consulte [Armazenamento](#armazenamento) para verificar o espaço livre. Abra **Diagnóstico** para consultar o estado e a capacidade da fila de envios. |
| [Documentação](http://localhost:3000/docs) | Cabeçalho do painel | Pesquisar o guia do sistema ou executar pedidos autenticados no Swagger. |
| [Conversas](http://localhost:3000/chat) | Cabeçalho do painel | Receber mensagens, consultar conversas e responder diretamente. A primeira abertura ativa o histórico e reconecta uma vez. |

### Conversas

A primeira abertura ativa a importação do histórico e pode reconectar a conta. As respostas seguem diretamente para o WhatsApp, fora da fila e dos limites de campanhas. Os envios do painel também aparecem na conversa correspondente.

Em **Conversas**, a pesquisa inclui contactos sem histórico. Se ainda não houver mensagens locais, a agenda também aparece na barra lateral. Escolher um contacto abre a conversa sem enviar mensagens. Após **Limpar dados**, a primeira abertura de **Conversas** pede as conversas recentes ao telemóvel. Se o histórico continuar vazio, mantenha o telemóvel ligado à Internet e use **Atualizar conversas** após 30 segundos. A lista e as mensagens disponíveis dependem do que o WhatsApp reenviar.

Use **Nova conversa** para escolher um contacto, um grupo ou um número internacional. Pode citar uma mensagem ou enviar texto e uma imagem com legenda. O painel marca as mensagens como lidas quando a conversa está aberta e o separador está visível.

Na barra lateral, passe o rato sobre uma conversa ou use **Tab** para mostrar a seta. No telemóvel, a seta está sempre visível. Selecione a seta ou clique com o botão direito na conversa para abrir o menu sem a marcar como lida. Pode fechá-lo com **Esc** ou clicando fora.

- **Arquivar conversa** move a conversa para **Arquivadas**, onde pode desarquivá-la.
- **Fixar conversa** mantém a conversa no topo, com um alfinete. A última conversa fixada aparece primeiro.
- **Marcar como não lida** mostra um ponto verde até voltar a abrir a conversa ou escolher **Marcar como lida**. Os recibos anteriores mantêm-se. O arquivo, a fixação e a leitura sincronizam com o WhatsApp.
- **Adicionar aos favoritos** usa os mesmos favoritos de **Pessoas**, **Grupos** e **Nova mensagem**. Para um contacto individual, o número precisa de estar disponível.
- **Limpar conversa** pede confirmação e remove o histórico e os anexos locais. A conversa permanece na lista com a fixação e o favorito. O histórico no telemóvel mantém-se.

Para receber mensagens na sua integração com o painel fechado, configure o [webhook](webhook-whatsapp.md) em **Configurações → Conversas**.

### Pessoas e grupos

- Em **Pessoas**, **Grupos** e **Canais**, toque na estrela para adicionar ou remover um favorito. Em cada lista, os favoritos sobem para o topo por ordem alfabética. Os restantes mantêm a ordem original. Em **Nova mensagem**, os favoritos aparecem primeiro, por ordem alfabética e com o ícone de cada tipo, mesmo durante a pesquisa. Para ver alterações feitas noutro dispositivo, volte a carregar o painel da mesma conta e instância.
- Em **Pessoas**, pesquise por nome ou número e selecione **Enviar mensagem** junto ao contacto. Para um número que não esteja na lista, selecione **Nova mensagem**. Introduza `+` ou `00`, o indicativo do país e o número (8 a 15 dígitos com o indicativo). Sem prefixo, o painel também considera a região do navegador. Se houver duas interpretações, escolha o destinatário na lista ou indique o número completo com `+`.
- Em **Grupos**, pesquise pelo nome e selecione **Enviar mensagem** junto a **Copiar ID**. Confirme o nome e o ID na janela. Se as permissões mudarem, atualize a lista de grupos.

A lista mostra os contactos sincronizados pelo WhatsApp com nome e número disponíveis. Pode ser parcial. O painel atualiza a lista automaticamente enquanto o separador **Pessoas** estiver ativo. Use **Atualizar contactos** para consultar a cópia local de imediato.

A aplicação pede a sincronização dos contactos ao ligar, sem descarregar o histórico de conversas. Guarda os nomes, números e identificadores em `data/session.sqlite` por conta. Ao reabrir uma sessão com a agenda local vazia, por exemplo após **Limpar dados**, pede de novo a lista completa ao WhatsApp. Quando já existem contactos guardados, pede apenas as alterações. **Desconectar** apaga os contactos locais juntamente com a sessão. **Sair** preserva esses dados.

Use **📷 Anexar imagem** junto aos emojis, arraste ficheiros para o editor ou cole-os. Pode acrescentar imagens até um total de **10 por mensagem**. A pré-visualização mostra a ordem e a quantidade. Use os botões sob cada miniatura para substituir ou remover essa imagem. Cada ficheiro JPEG, PNG ou WebP pode ter até **5 MiB e 25 megapíxeis**. Se algum ficheiro for inválido ou a seleção exceder o limite, os anexos anteriores ficam intactos.

A partir de duas imagens, o WhatsApp recebe um álbum pela ordem de seleção. A legenda opcional fica na primeira imagem e aceita texto, formatação, emojis, mensagens predefinidas e placeholders. Os modelos guardam apenas o texto.

Pode enviar ou agendar álbuns para pessoas, grupos, canais e seleções múltiplas. Cada álbum conta como um envio por destinatário. O histórico mostra a quantidade de imagens e a legenda. O servidor guarda cada imagem uma vez por envio no SQLite até à conclusão ou ao cancelamento. Se o envio parar a meio, confirme as imagens recebidas na conversa antes de repetir.

O texto preenchido pode ter até 4096 pontos de código Unicode. Pode incluir acentos, emojis e quebras de linha. O texto precisa de conteúdo visível. O painel e a API rejeitam caracteres nulos e sequências Unicode inválidas.

Se a resposta se perder, volte a abrir o formulário ou recarregue a página no mesmo separador e autentique-se. O painel consulta o recibo sem repetir o envio. Guarda em `sessionStorage` apenas a chave da tentativa pendente por sessão WhatsApp. O token e a mensagem ficam fora desse armazenamento. Confirme a conversa antes de autorizar um novo envio. Ao fechar o separador, pode perder a chave.

Durante uma reconexão, o envio fica bloqueado. Se a associação mudar, o painel limpa os rascunhos e as seleções e ignora respostas da sessão anterior. Se alguém alterar os destinatários de um canal enquanto escreve, feche a janela e reveja a lista antes de enviar, mesmo que a contagem se mantenha.

O painel apresenta **Mensagem enviada** e o ID devolvido pelo WhatsApp. A janela fica aberta e o campo de texto fica pronto para escrever a mensagem seguinte. A entrega e a leitura continuam por confirmar. Em caso de erro, a janela mantém o texto e os anexos e indica o motivo. Se o painel indicar que a mensagem não foi enviada, escolha **Enviar** para tentar novamente. Se o resultado for incerto, consulte o histórico e confirme a conversa antes de iniciar outro envio.

### Bloqueados

1. Em **Pessoas**, **Grupos** ou **Canais**, escolha **Bloquear** junto ao destinatário e confirme. No telemóvel, toque no símbolo de proibição. Pode combinar a pesquisa com **Todos**, **Bloqueados** ou **Não bloqueados**.
2. Em **Bloqueados**, consulte o total e a data de cada bloqueio. Pesquise pelo nome, número ou ID e filtre por tipo. Para adicionar um número fora dos contactos, escolha **Selecionar múltiplos para bloqueio**, escreva o número com indicativo internacional e confirme o destino.
3. Para remover o bloqueio, escolha **Desbloquear** e confirme. Os envios que falharam ficam no histórico. Para enviar novamente, inicie um novo envio.

Para alterar vários destinatários, marque as caixas na lista **Bloqueados** para desbloquear ou abra **Selecionar múltiplos para bloqueio**. Os favoritos aparecem primeiro, seguidos de **Pessoas**, **Grupos** e **Canais**. Cada destinatário aparece uma única vez, com o ícone do seu tipo. **Selecionar todos** aplica-se aos resultados visíveis. A seleção mantém-se ao pesquisar e filtrar. Use **Limpar seleção** para recomeçar ou carregue no botão com a contagem e confirme a lista completa.

O símbolo de proibição e a etiqueta **Bloqueado** indicam quem fica de fora de **Selecionar todos** e de **Nova mensagem**. Por predefinição, um membro bloqueado impede o envio a todo o canal. Em **Configurações → Limites de envio**, ative **Permitir envio parcial nos canais** e guarde para enviar apenas aos membros não bloqueados. Bloquear só o canal permite contactar os membros individualmente. Os agendamentos futuros mantêm-se pendentes. Se desbloquear o destinatário antes da hora agendada, o envio segue normalmente. Se o bloqueio persistir, a fila aplica a opção de envio parcial da conta. Os membros excluídos ao criar o agendamento não são acrescentados ao desbloqueá-los. Os resultados anteriores mantêm-se.

Os [bloqueios da aplicação](api-rest.md#bloqueios-de-destinatários) ficam em `data/channels.sqlite` por conta até ao desbloqueio manual ou à exclusão do canal. Desconectar e limpar o histórico preservam a lista. A lista nativa do WhatsApp continua independente.

### Mensagens predefinidas e placeholders

Na página **Placeholders** (`/placeholders`), consulte ou copie os campos automáticos. Crie os seus valores comuns à conta, como `empresa` ou `assinatura`. Pode escrever várias linhas, links e formatação WhatsApp. A lista identifica os modelos que impedem excluir ou renomear um campo.

Em **Mensagens predefinidas** (`/templates`), crie, pesquise, duplique, edite e exclua modelos. Experimente `Olá, {primeironome}! — {empresa}` e confirme a pré-visualização com dados de exemplo.

Ao criar, editar ou duplicar um modelo, escolha **Abrir em página inteira** para continuar em `/compose`. **Voltar** mantém o nome e o texto na janela de edição. **Guardar** grava o modelo e regressa à lista com a pesquisa atual. **Cancelar** descarta as alterações.

**Usar mensagem** abre uma cópia no formulário de envio. O editor em janela ou página inteira permite inserir campos, escolher uma mensagem ou guardar o texto atual como modelo. Confirme a substituição de um rascunho antes de continuar.

Em canais e seleções, escolha um dos destinos na pré-visualização. Se a lista incluir algum grupo, o painel bloqueia os [placeholders de telefone](api-rest.md#pré-visualizar-e-enviar) mesmo ao pré-visualizar um contacto. Use chavetas duplas como `{{nome}}` para preservar as chavetas simples na mensagem.

Ao agendar, o servidor guarda o fuso escolhido, o texto original e os valores personalizados usados. A pré-visualização usa a hora atual. A data, a hora e a saudação finais correspondem à submissão de cada destinatário. Em **Histórico**, consulte o texto original e a mensagem enviada.

### Canais e relatórios

Um canal é uma lista de destinatários guardada localmente para a conta ligada. Cada contacto ou grupo da lista recebe a mensagem na respetiva conversa.

O nome exige texto Unicode visível sem NUL. A criação e a edição admitem até 1000 destinatários por omissão (`BATCH_LIMIT`). Pode consultar canais antigos maiores e reduzir a lista para voltar a guardar. O painel verifica se o nome ou a lista mudaram antes de editar ou excluir. Se houver conflito, volte a abrir o canal e reveja os dados. Cada novo envio guarda o nome do canal nesse momento. Os registos antigos sem nome guardado mostram o nome atual.

1. Abra **Canais** e escolha **Criar canal**. Dê um nome à lista e escolha pelo menos um destinatário.
2. Pesquise por nome ou número. Os grupos aparecem primeiro, identificados pela etiqueta verde **Grupo**. As pessoas aparecem depois. Cada categoria está ordenada alfabeticamente. Para um número manual, introduza o indicativo e escolha **Adicionar**.
3. Reveja a contagem em **Selecionados**. Desmarque um item para o remover. Escolha **Guardar**. A lista fica disponível para a conta atual.
4. Para canais com mais de três destinatários, selecione **Destinatários** para ver a lista completa. **Editar** permite substituir o nome e os destinatários para envios futuros.
5. Escolha **Enviar mensagem**. Confirme o canal e a quantidade de destinatários antes de enviar. O detalhe atualiza o progresso a cada dois segundos. Fechar a janela permite continuar a usar o painel enquanto o servidor processa o envio.
6. Abra **Histórico** para consultar as prévias das mensagens. Selecione uma entrada para ler o texto completo, o estado de cada destinatário e o identificador ou erro. Os envios antigos sem texto guardado apresentam uma indicação de indisponibilidade.

Ao guardar novos membros num canal, o sistema inclui-os nos agendamentos futuros que usam esse canal, mesmo em pausa ou numa seleção múltipla. Cada destinatário aparece uma única vez por envio. A hora, a mensagem e os anexos mantêm-se. Remover um membro do canal retira-o de imediato dos envios ainda por recolher que usam esse canal, incluindo agendamentos e envios na fila. Numa seleção múltipla, o destino mantém-se se ainda estiver noutro canal escolhido. As submissões já entregues ao WhatsApp não podem ser retiradas.

**Excluir** pede confirmação e remove o canal e o respetivo histórico quando já não há envios ativos. **Cancelar** ou Esc conserva os dados. O sistema não consegue retirar mensagens já submetidas ao WhatsApp.

### Enviar a vários destinos

Marque as caixas nas abas **Pessoas**, **Grupos** e **Canais**. A seleção mantém-se ao pesquisar e trocar de aba. Remova um item pelo × ou escolha **Limpar seleção**. Os botões de envio individual continuam a enviar apenas para a respetiva linha.

Escolha **Enviar aos selecionados** para rever os destinos antes de escrever e enviar. Cada número ou ID de grupo aparece uma única vez, mesmo que pertença a vários canais. Um grupo e o número de um participante são conversas distintas. Se a lista de destinatários de um canal mudar ou o canal deixar de existir depois de o selecionar, retire da seleção os canais assinalados com ⚠ e volte a escolher os que pretende usar. Reveja os destinos antes de enviar.

O envio fica em **Histórico → Seleção múltipla** com um resultado por destino. A seleção não cria um canal reutilizável. A aba **Histórico** permite consultar o progresso mesmo depois de fechar o modal.

### Agendar mensagens

Em **Agendar para**, escolha um dia e ajuste a hora. Para um único envio, prima **Aplicar horários** e depois **Agendar**. No telemóvel, toque em **Calendário** para recolher ou mostrar os dias.

- Cada dia tem horários independentes. Selecione a data no calendário ou no resumo para a editar. Use **Adicionar horário** para incluir outra hora ou **Adicionar intervalo** para repetir durante o dia. Por exemplo, das 08:00 às 12:00 a cada 30 minutos são nove envios, incluindo as 12:00. O primeiro intervalo substitui a hora sugerida se ainda não a tiver alterado.
- Em **Copiar horários para outros dias**, escolha os destinos no calendário, mesmo noutro mês. Pode adicionar aos horários existentes ou substituí-los. Reveja o total antes de copiar. Alterações posteriores afetam apenas o dia em edição.
- Expanda os horários no resumo para excluir **×** ou repor **+** uma ocorrência de um intervalo. Horários sobrepostos contam uma só vez. Verifique o fuso e o total antes de aplicar. O painel rejeita horas passadas ou inexistentes na mudança da hora e avisa se o conjunto exceder o limite configurado.
- **Cancelar** descarta as alterações feitas no calendário. Ao retomar um rascunho no mesmo fuso, os intervalos e as exclusões continuam editáveis. Se mudar de fuso, o painel conserva os instantes e apresenta-os como horários individuais. Em **Agendamentos**, pode editar ou cancelar cada envio separadamente.

Em **Agendamentos**, pesquise por texto, nome, número ou ID e filtre por tipo de envio e datas. As duas datas são inclusivas no fuso horário do painel. **Mensagens distintas** mostra cada texto original uma vez, com a quantidade de agendamentos. Mensagens sem legenda ficam juntas em **Imagem**.

Marque as caixas individuais ou use **Selecionar todos** para incluir todas as páginas dos resultados filtrados. A seleção mantém-se ao mudar de página e é limpa ao alterar um filtro. Prima **Cancelar selecionados**, reveja os destinatários e horários e confirme. O cancelamento remove os registos do histórico. Se algum envio tiver mudado ou já estiver em processamento, a operação é recusada por inteiro.

### Limites e janela de envio

Em **Configurações → Limites de envio**, ajuste o intervalo mínimo, as quotas por hora e por dia e a janela semanal (dias, horas, dia inteiro e fuso horário). A configuração inicial é de 120 segundos, 20 tentativas por hora e 50 em 24 horas. A janela de envio está desativada por omissão. Se a ativar sem alterar o horário, os envios decorrem de segunda a sexta das 09:00 às 18:00 em `Europe/Lisbon`. Guardar sem indicar a janela preserva a já configurada; desativar a janela remove a restrição. Fora dela, os envios assíncronos ficam na fila até à próxima abertura sem consumir quota, e os envios síncronos recebem `429` com `Retry-After` em segundos. O painel apresenta a previsão de conclusão quando existe espera. Consulte os [controlos da API](api-rest.md#controlos-de-envio) para o formato completo.

O alerta de envio repetido fica desativado por omissão. Ative **Alertar antes de envio repetido** para pedir confirmação antes de reenviar a mesma mensagem ao mesmo destinatário nos últimos dez minutos. O modal permite cancelar ou enviar novamente. Com o alerta desativado, os envios repetidos são submetidos sem confirmação.

**Desativar intervalo** exige duas confirmações. Sem a pausa entre mensagens, o WhatsApp poderá bloquear o número temporária ou permanentemente por suspeita de spam. A segunda confirmação aplica a alteração de imediato à conta, incluindo à fila e aos agendamentos, sem guardar outras edições do formulário. As quotas, os horários e as restantes proteções mantêm-se. Com o intervalo desativado, o interruptor fica cinzento à esquerda e o aviso permanece visível. Deslize para a direita para reativar o intervalo com o último valor guardado, sem confirmação. O interruptor volta a ficar verde.

Use **＋ Adicionar horário** para criar vários períodos nos mesmos dias e **Remover** para eliminar uma linha. Ao guardar, o painel ordena os períodos pela hora de início. Pode terminar um período às 11:00 e começar outro às 11:00. Se houver sobreposição, corrija os campos assinalados. Um período das 22:00 às 02:00 começa no dia selecionado e termina no seguinte. **Todo o dia** permite enviar durante os dias selecionados e desativa a edição das horas.

Ao criar ou editar um canal, marque **Definir janela de envio personalizada** para restringir o horário global. Se a conta permite 09:00–11:00 e 12:00–18:00 e o canal permite 10:00–13:00 e 15:00–19:00 no mesmo fuso, os envios decorrem das 10:00 às 11:00, das 12:00 às 13:00 e das 15:00 às 18:00. A fila retoma automaticamente em cada abertura comum, mesmo após um reinício durante a pausa. Desmarque a opção para voltar à janela global. Com a janela global desativada, continuam a aplicar-se os horários dos canais. Os envios diretos seguem apenas a janela global.

Numa seleção múltipla, cada destinatário recebe uma mensagem e aguarda a abertura de todos os canais selecionados que o incluem. Outros destinos podem avançar entretanto. A conta partilha o intervalo e as quotas. Alterar um horário atualiza também as previsões dos destinos pendentes e agendados. Se faltar uma abertura comum, o servidor recusa novos envios e mostra um aviso em **Filas** para os já aceites. Corrija os horários para retomar o envio.

### Histórico de envios

O filtro **Em curso** inclui a fila e os envios em processamento. **Agendada** identifica as mensagens que aguardam a hora marcada. **Enviada** indica sucesso em todos os destinos. O filtro **Com falhas** reúne mensagens que falharam e lotes com pelo menos uma falha. Abra **Resultados** para verificar cada destinatário. Se aparecer **Interrompida**, confirme a conversa antes de tentar novamente.

Os três indicadores no topo do painel abrem o histórico da conta ligada, substituindo a pesquisa e os filtros anteriores.

- **Enviadas hoje** conta cada destinatário com submissão confirmada pelo WhatsApp. A entrega e a leitura podem continuar por confirmar.
- **Agendadas** conta os agendamentos pendentes de qualquer data. Um lote agendado conta uma vez.
- **Falhas hoje** inclui os destinos com falha ou envio interrompido. Em **Ver detalhes**, abra **Resultados** e confira a conversa antes de tentar novamente.

O dia começa à meia-noite no fuso horário escolhido. Um lote com dois sucessos e uma falha aparece nos dois filtros e acrescenta dois a **Enviadas hoje** e um a **Falhas hoje**. Os totais refletem o histórico local e mudam ao excluir registos. Enquanto há envios em curso, **Acompanhar** abre os envios cujo processamento ainda decorre.

Abra **Histórico** para consultar os envios da conta ligada pelo painel e pela API. Filtre por tipo, estado, mensagem, nome ou número. Também pode colar o ID do envio ou o ID da mensagem no WhatsApp, incluindo o de um destinatário de um canal ou seleção múltipla. Use **Atualizar** para consultar os envios mais recentes. Escolha **Resultados** para copiar o ID do envio e consultar o estado, o texto e o ID da mensagem de cada destinatário. Em **Agendamentos**, os envios mais próximos aparecem primeiro. Um aviso em cada agendamento identifica os destinatários e canais bloqueados. O aviso desaparece quando todos forem desbloqueados. **Ver detalhes** mostra o conteúdo e os destinatários antes de qualquer cancelamento.

Use **Reenviar** num envio terminado para abrir o compositor preenchido, sem enviar automaticamente. O texto original e o destinatário de pessoas, grupos e canais são restaurados. Uma seleção múltipla abre apenas com o texto e as imagens disponíveis. As imagens restauram-se do cache local quando ainda existem; se já tiverem sido excluídas, o compositor preenche apenas o texto e avisa que as imagens já não estão disponíveis.

**Excluir** remove um registo terminado após confirmação. No detalhe de um canal, use **Excluir envio**. Ambas as opções removem o mesmo registo e os respetivos resultados, preservando o canal e as mensagens no WhatsApp. As imagens em cache do registo também são eliminadas.

O ficheiro `data/channels.sqlite` mantém o texto, o destino e o resultado dos novos envios diretos, incluindo falhas. Os envios anteriores para pessoas e grupos não foram guardados. O histórico de canais existente continua disponível. O cache de reenvio guarda até 50 imagens em `data/image-cache` (ou em `IMAGE_CACHE_DIR`) e elimina as mais antigas primeiro (`IMAGE_CACHE_LIMIT`). Desconectar a conta preserva o histórico e o cache locais.

### Idioma da aplicação e das mensagens

Em cada abertura, o painel usa o idioma principal do navegador ou inglês se esse idioma não estiver disponível. Só uma alteração em Configurações guarda a preferência em `localStorage` nesse navegador. A reposição de fábrica volta a ativar a deteção automática. A região usada para interpretar números nacionais continua a ser a do navegador.

O editor usa o idioma da interface para preencher datas, horas e saudações. Por exemplo, com inglês e uma mensagem enviada às 14h, `{greeting}, {primeironome}!` produz `Good afternoon, João!`. O texto livre, os nomes e os valores personalizados permanecem iguais. A fila guarda o idioma escolhido ao agendar.

Os idiomas disponíveis são `pt-PT`, `pt-BR`, `en`, `es`, `fr`, `de`, `it`, `nl`, `zh` (chinês simplificado), `hi` (hindi), `ar` (árabe), `bn` (bengali), `ru` (russo), `id` (indonésio) e `ur` (urdu). As traduções são locais. Para acrescentar um idioma, copie `public/locales/pt-PT.json` para um ficheiro com o código BCP 47, traduza os valores e indique `label` e `dir` (`ltr` ou `rtl`). Preserve as chaves, as variáveis e os identificadores em `fields`. Um nome automático deve identificar o mesmo campo em todos os idiomas que o utilizam. Pode acrescentar palavras-chave de emojis em `public/emoji/<código>.json` (dados Unicode CLDR, licença nessa pasta). Reinicie o servidor e execute `npm test`, `npm run test:panel` e `npm run test:chat`. As traduções em falta usam português de Portugal.

## Arquitetura

```mermaid
flowchart TD
  Painel["Painel e Swagger"] -->|Sessão do painel| API["Fastify"]
  Cliente["Integração externa"] -->|X-API-Key| API
  API -->|Envios| Fila["Idempotência e capacidade"]
  Fila --> BD[("channels.sqlite")]
  BD --> Worker["Alternância e intervalo mínimo"]
  Worker --> Circuito["Circuit breaker"]
  API -->|Consultas externas| Circuito
  Circuito --> WA["WhatsApp / Baileys"]
  Worker -->|Resultados| BD
  WA --> Sessao[("session.sqlite")]
  WA --> Rede["WhatsApp"]
```

| Componente | Responsabilidade |
| --- | --- |
| [Entrada do servidor](../src/server.ts) | Carrega configuração, prepara o diretório de dados, inicia a ligação e fecha os recursos ao terminar. |
| [API](../src/api.ts) | Autentica o token, valida pedidos, limita frequência, serve o painel e gera o OpenAPI. |
| [WhatsApp](../src/whatsapp.ts) | Gere associação, QR, reconexão, contactos, grupos e validação de cada envio. |
| [Webhook de conversas](../src/chat-webhook.ts) | Entrega os eventos das mensagens recebidas a partir da fila SQLite e repete falhas temporárias. |
| [Contactos](../src/contacts.ts) | Associa identificadores a números e mantém a cópia local de contactos por conta. |
| [Canais](../src/channels.ts) | Gere listas, seleções e histórico da conta. |
| [Biblioteca](../src/library.ts) | Guarda modelos e valores personalizados por conta e verifica revisões e dependências. |
| [Imagens](../src/images.ts) | Valida o Base64, o formato, as dimensões e a descodificação dos píxeis com Sharp. |
| [Placeholders](../src/placeholders.ts) | Identifica campos, valida o texto e preenche mensagens na pré-visualização e no envio. |
| [Controlos de envio](../src/send-controls.ts) | Guarda limites, suspensões e consumo por conta. |
| [Fila](../src/queue.ts) | Admite cada envio numa transação, guarda as tentativas e retoma os destinos elegíveis. |
| [Resiliência](../src/resilience.ts) | Consolida consultas, limita a duração e suspende chamadas após falhas. |
| [Interface](../public/app.js) | Controla acesso, navegação, pesquisa, modais e atualização de estado e progresso. |

O painel consulta o estado aproximadamente a cada três segundos. Em **Pessoas**, volta a consultar a cópia dos contactos a cada dez segundos. Os grupos são carregados ao ligar e podem ser atualizados manualmente. Os ficheiros da interface são lidos pelo servidor no arranque. Reinicie o processo depois de alterar esses ficheiros.

### Ciclo de um envio

A API verifica o número ou consulta os metadados atuais do grupo antes de submeter cada mensagem. Um grupo suspenso, uma comunidade ou um grupo onde a conta não participa impede o envio. Num grupo reservado a administradores, a conta precisa dessa permissão.

O envio direto devolve o identificador de submissão. Para um canal, o servidor guarda o texto e os destinatários originais e devolve um identificador de envio. A fila SQLite alterna diretos e lotes e preserva a ordem dos destinos de cada lote. Uma falha individual fica registada e o processamento continua. Os [estados do envio](api-rest.md#enviar-e-acompanhar) distinguem falhas individuais de interrupções.

## Dados e continuidade

| Ficheiro | Conteúdo | Ao desconectar |
| --- | --- | --- |
| `data/session.sqlite` | Credenciais, chaves, identificador da associação em `panel_session` e contactos em `panel_contacts` | A sessão anterior e os contactos são removidos. O serviço prepara uma nova sessão. |
| `data/channels.sqlite` | Modelos em `message_templates`, valores em `custom_placeholders`, envios diretos em `direct_sends`, listas em `channels` e `channel_recipients`, texto e estado em `channel_sends`, resultados em `channel_send_results`, fila em `tasks`, imagens temporárias em `send_images`, origens em `send_sources`, quotas em `admissions` e idempotência em `receipts` | Permanecem no volume e voltam a estar acessíveis quando a mesma conta se liga. |
| `data/chat.sqlite` | Conversas, mensagens e configuração e fila do webhook por conta | As conversas e a configuração voltam a estar acessíveis à mesma conta. Os eventos já enfileirados podem continuar a ser enviados para o destino configurado dessa conta. |

Antes de recuperar a fila ou iniciar o WhatsApp, o processo abre uma transação exclusiva em `data/channels.sqlite.instance.sqlite`. A segunda instância recusa o arranque. O SQLite liberta o bloqueio quando o processo termina, incluindo após uma falha abrupta. Nunca apague o ficheiro enquanto o serviço estiver ativo.

O serviço cria e atualiza as tabelas no arranque. A fila guarda o identificador da associação em cada tarefa nova. Assim, mesmo que o SQLite da fila esteja bloqueado durante a desconexão, um novo vínculo da mesma conta não retoma essas tarefas. As tarefas anteriores à atualização conservam a verificação por conta. Os recibos antigos continuam válidos.

Na sincronização de contactos, o serviço remove os sufixos de dispositivo, como `:0`, dos identificadores de telefone e dos identificadores locais (LID). Uma alteração comunicada pelo Baileys substitui a associação anterior e reúne duplicados. As respostas tardias da pesquisa de números só preenchem associações ainda em falta. Ao listar contactos, procura novamente os números em falta e guarda os que o Baileys conseguir resolver.

Ao planear o espaço no volume, conte com até 50 MiB de imagens por envio em fila, incluindo agendamentos. A tabela `send_images` guarda os bytes e o tipo de cada imagem por ID de envio e posição, partilhados entre destinatários. A migração automática coloca a imagem de cada agendamento anterior na primeira posição. A saída da última tarefa elimina as imagens da tabela. O cache de reenvio guarda até 50 imagens em `data/image-cache`, com metadados em `image_cache`; as imagens mais antigas são eliminadas primeiro. A eliminação lógica no SQLite pode deixar dados em páginas livres, no WAL ou em cópias de segurança.

Os canais, modelos e placeholders são associados ao identificador normalizado da conta. A migração SQLite é automática e mantém os dados anteriores. O texto submetido por destinatário só fica disponível para novos envios. O token dá acesso à conta ligada à instância. O histórico de envios contém apenas os envios iniciados pela aplicação. As mensagens recebidas e as enviadas fora do sistema ficam disponíveis em Conversas.

- Após uma queda de ligação ou reinício, a fila retoma apenas destinos assíncronos ainda por submeter, na mesma sessão e dentro do prazo de validade. Aos 30 minutos de base somam-se o tempo previsto de espera na fila e as pausas manuais. Desconectar a conta ou mudar de conta cancela os pendentes. Uma submissão sem resultado confirmado fica `interrupted` e exige verificação manual. As fases `queued` e `checking` antecedem a chamada de envio. O serviço grava `submitting` antes de a iniciar. No arranque, interrompe submissões incertas, envios síncronos incompletos, trabalhos expirados e históricos antigos sem fase registada.
- **Para fazer uma cópia**, pare a instância e copie o diretório de dados completo do ambiente em uso, incluindo os ficheiros auxiliares SQLite existentes. Proteja a cópia como protegeria as credenciais e as mensagens.
- **Para restaurar**, considere que uma cópia antiga pode conter pendentes já enviados depois da cópia. Pare a instância de destino, preserve uma cópia dos dados atuais e aguarde até expirar a validade desses trabalhos. Reponha o conjunto de ficheiros no volume correto, com permissões para o utilizador do serviço. Inicie uma única instância. Verifique a ligação, a conta associada e o histórico antes de enviar. Uma sessão revogada exige nova associação.
- **Para remover um envio**, escolha Excluir no histórico enquanto a respetiva conta estiver ligada. A exclusão não modifica cópias de segurança existentes.

### Armazenamento

Abra [Configurações → Armazenamento](http://localhost:3000/settings#storage-title) para medir o espaço mesmo sem uma conta associada. **Atualizar** repete a leitura. A hora usa o fuso do painel. Se a atualização falhar, a última leitura mantém a data original.

- A primeira barra mostra a ocupação do sistema de ficheiros de `data/`. O espaço utilizado inclui tudo o que está indisponível para o processo, incluindo reservas e dados de outras aplicações. A barra fica amarela a partir de 80% e vermelha a partir de 90%. Em volumes sem quota, a capacidade pode ultrapassar o tamanho pedido no PVC.
- A barra por categoria distribui o total da aplicação pelos tamanhos lógicos dos ficheiros, em unidades decimais. Cada base inclui WAL, SHM e journal. As imagens incorporadas na fila contam apenas em `channels.sqlite`. Os anexos de `chat-media/` são classificados pelo tipo da mensagem. Ficheiros sem correspondência e auxiliares entram em **Outros ficheiros**.
- Use um diretório dedicado para `IMAGE_CACHE_DIR`. Se o cache estiver noutro sistema de ficheiros, aparece uma medição separada. Cada volume mostra a sua parcela da aplicação e o total inclui ambos. A leitura é aproximada durante alterações simultâneas e não elimina dados.

A rota interna `GET /auth/storage` exige uma sessão do painel. Devolve `measuredAt`, `applicationBytes`, `categories` (chave, bytes e percentagem do total), `data` e `externalCache` (nulo se integrado). Cada volume inclui `capacityBytes`, `usedBytes`, `availableBytes`, `usedPercent` e `applicationBytes`. Falhas de leitura devolvem 503 sem detalhes locais.

#### Limpar dados e manter a autenticação

**Limpar dados** aplica-se a todas as contas desta instalação. Confirme o âmbito com **Continuar** e, no segundo diálogo, introduza a chave `API_TOKEN` e escolha **Excluir definitivamente**. A rota interna `POST /auth/storage/clear` verifica a sessão do painel e a chave da instalação, mesmo com acesso livre. A operação é irreversível.

O servidor suspende a fila, cancela tarefas pendentes e aguarda os pedidos em curso. Um envio já submetido ao WhatsApp pode ser entregue. São removidos os contactos locais, conversas e anexos, webhooks e respetivas credenciais, canais, favoritos, bloqueios locais, histórico, agendamentos, modelos, campos personalizados, limites e cache desta instalação. As preferências guardadas pelo painel são limpas. Ficheiros alheios à aplicação, cópias de segurança, `.env` e a configuração da infraestrutura ficam intactos.

A autenticação do painel, a chave da API e a associação ao WhatsApp são preservadas. O servidor reabre a ligação sem pedir a desvinculação do dispositivo. O painel atualiza a medição quando a limpeza termina. As bases de dados recriadas e os dados de autenticação continuam a ocupar espaço. O WhatsApp pode voltar a sincronizar contactos e mensagens.

Se a limpeza for interrompida, reinicie a aplicação com o mesmo volume. A presença do marcador `.storage-clear` permite retomar a limpeza antes de abrir as filas, mantendo a autenticação. A **Reposição de fábrica** é uma operação separada que também remove a associação e o acesso personalizado ao painel.

### Reposição de fábrica

Em **Configurações → Reposição de fábrica**, escolha **Repor definições de fábrica**. Leia o aviso, selecione **Continuar** e introduza o `API_TOKEN` da instalação. Pode cancelar até escolher **Apagar tudo e repor**. A opção funciona mesmo com o WhatsApp desligado.

A reposição é permanente. Apaga a sessão local, conversas, contactos, multimédia, canais, favoritos, modelos, histórico, agendamentos, webhooks, credenciais do painel e definições personalizadas. As mensagens no telemóvel permanecem intactas. Se o WhatsApp estiver desligado, verifique os dispositivos associados no telemóvel.

O servidor preserva o `.env` e as definições de infraestrutura. Se a reposição for interrompida, a limpeza é retomada no arranque antes de ativar as filas. O painel limpa as preferências deste navegador e volta ao primeiro acesso. Os outros navegadores limpam as preferências quando voltarem a abrir a aplicação. Entre com o `API_TOKEN` original e leia o novo QR para associar a conta.

## Configuração

Para ligar um recetor local ao webhook e acompanhar as entregas, consulte o [guia do webhook do WhatsApp](webhook-whatsapp.md).

| Variável | Valor |
| --- | --- |
| `API_TOKEN` | Obrigatório. Use o gerador ou 32 a 256 caracteres aleatórios entre letras ASCII, dígitos, ponto, hífen, sublinhado e til. |
| `UI_AUTH_RECOVERY` | `false` por omissão. Use `true` temporariamente para suspender a janela Basic Auth e voltar a entrar no painel com `API_TOKEN`. |
| `PORT` | Porta HTTP local, por omissão `3000`. |
| `LOG_HTTP` | `true` mostra os registos HTTP estruturados por pedido; por omissão ocultos. Também se ativa com `--http-log`. Erros internos inesperados são sempre registados (no stderr quando `LOG_HTTP` está oculto). |
| `HTTP_PER_MINUTE`, `GROUPS_PER_MINUTE` | 600 pedidos gerais e 15 consultas de grupos por IP. |
| `CHAT_WEBHOOK_ALLOWED_ORIGINS` | Lista opcional, separada por vírgulas, de origens exatas autorizadas para o webhook. Inclua esquema, anfitrião e porta quando aplicável, como `http://integracao.internal:8080,https://outro.internal`. Configure caminho e parâmetros no URL do painel. Vazia por omissão, aceita apenas HTTPS público. |
| `ADMIN_PER_MINUTE`, `LOGOUT_PER_MINUTE` | 30 alterações administrativas e 5 desconexões por IP. |
| `SEND_IP_PER_MINUTE`, `SEND_ACCOUNT_PER_MINUTE` | 10 pedidos por IP e 30 admissões por conta entre todas as rotas de envio. |
| `SEND_CONCURRENCY`, `SEND_INTERVAL_MS` | 1 envio ativo e 120000 ms entre submissões. |
| `SEND_HOURLY_LIMIT`, `SEND_DAILY_LIMIT` | 20 tentativas por hora e 50 por 24 horas, por conta. |
| `SEND_WINDOW_ENABLED`, `SEND_WINDOW_DAYS` | Janela desativada por omissão (`false`). Os dias pré-selecionados são de segunda a sexta (`1,2,3,4,5`). O domingo corresponde a `7`. |
| `SEND_WINDOW_START`, `SEND_WINDOW_END`, `SEND_WINDOW_ALL_DAY` | Das `09:00` às `18:00`, hora local; o início é incluído e o fim é excluído. Se o fim for anterior ao início, termina no dia seguinte. Com `SEND_WINDOW_ALL_DAY=true`, o dia de abertura fica inteiro e as horas são ignoradas. |
| `SEND_WINDOW_TIME_ZONE` | Fuso horário IANA da janela, por omissão `Europe/Lisbon`. |
| `READ_CONCURRENCY` | Consultas externas simultâneas, por omissão o valor de `SEND_CONCURRENCY`. |
| `BLOCKED_TIMEOUT_MS` | 60000 ms com todas as vagas de consulta ou de submissão bloqueadas após os respetivos prazos. |
| `BATCH_LIMIT`, `QUEUE_CAPACITY` | 1000 destinos únicos por lote e 1000 pendentes por conta. |
| `QUEUE_TTL_MS`, `IDEMPOTENCY_TTL_MS` | 1800000 ms (30 min) para assíncronos e 86400000 ms (24 h) para chaves. |
| `IMAGE_CACHE_LIMIT`, `IMAGE_CACHE_DIR` | 50 imagens no cache de reenvio, eliminando as mais antigas primeiro, em `data/image-cache` por omissão (ou no diretório indicado). |
| `SYNC_TIMEOUT_MS`, `EXTERNAL_TIMEOUT_MS` | 20000 ms de prazo síncrono e 20000 ms por operação externa. |
| `CIRCUIT_FAILURES`, `CIRCUIT_COOLDOWN_MS` | 5 falhas transitórias consecutivas e 30000 ms de pausa. |
| `READ_RETRIES`, `RETRY_BASE_MS` | Até 3 repetições e espera inicial de 1000 ms. |

Os limites guardados no painel prevalecem sobre as variáveis de ambiente da conta. O ficheiro `channels.sqlite` guarda a hora de cada tentativa, um hash do destino e um hash do conteúdo original. O registo de utilização é independente do histórico. Os registos com mais de 24 horas são eliminados na tentativa seguinte da conta. As contagens começam com a instalação desta versão e abrangem apenas as submissões feitas pela instância.

Antes do primeiro envio de cada ligação, a aplicação consulta `fetchAccountReachoutTimelock`. Um aviso ativo em `reachoutTimeLock`, uma rejeição de envio com código 463 ou 429 ou o fecho da ligação com código 403 ou 429 suspendem a conta por precaução. O código 463 também pode indicar a falta de um token de privacidade. Estes sinais não identificam por si só a causa de um bloqueio. Um erro 429 do próprio servidor HTTP não suspende a conta. Sem confirmação de que o bloqueio terminou, a retoma manual falha. A suspensão persiste após reiniciar.

A conta tem circuitos independentes para consultas e submissões. A fila aguarda enquanto algum deles estiver em pausa. Após a espera, cada circuito permite uma operação de teste do mesmo tipo. Consultar contactos não recupera o circuito de envio. O estado agregado dá prioridade a uma pausa, seguida de um teste de recuperação. Uma nova falha transitória prolonga a pausa. As consultas seguras usam esperas de 1, 2 e 4 segundos com variação aleatória dentro do prazo disponível. Uma indicação de espera externa suspende as chamadas. Erros de validação e permissão terminam a tentativa. O servidor inicia os destinos de cada lote pela ordem original. Cada par de envio e destinatário ocupa uma vaga. Após expirar o prazo, a vaga continua ocupada até o Baileys terminar ou a ligação ser invalidada. Uma resposta tardia não altera o resultado guardado.

Um prazo síncrono esgotado durante uma chamada conta como falha do circuito correspondente. Cancelamentos por desconexão ou encerramento ficam excluídos. Se todas as vagas de um tipo continuarem bloqueadas, o servidor recria a ligação preservando a associação. Executa uma reconexão de cada vez e duplica a espera até 16 vezes o intervalo inicial. Uma submissão bem-sucedida repõe o intervalo inicial. Apenas destinos assíncronos ainda por submeter podem ser retomados.

Os valores iniciais são parâmetros de engenharia. O WhatsApp pode impor outras restrições e bloquear a conta. Valide o desempenho do SQLite no volume de destino antes de ajustar a capacidade ou adotar uma fila distribuída.

As variáveis do processo têm precedência sobre `.env`. Reinicie após editar a configuração. Para trocar o token, altere `API_TOKEN` e reinicie. Isso preserva a associação ao WhatsApp.

O servidor escuta em `127.0.0.1`. A sessão em `data/session.sqlite` inclui credenciais e chaves sensíveis. Restrinja o acesso a `.env` e `data/`. Não partilhe o QR Code, o token nem o banco de dados. Os registos HTTP estruturados estão ocultos por omissão. Ative com `LOG_HTTP=true` ou `--http-log` para ver ID do pedido, rota parametrizada, duração, estado e categoria. O servidor omite cabeçalhos, parâmetros, corpo e dados do destinatário. Erros internos inesperados são sempre registados sem expor detalhes ao cliente. Os registos do Baileys estão desativados. O SQLite integrado pode emitir um aviso experimental no Node.js 22.

## Monitorização e encerramento

`GET /health/live` verifica o processo. `GET /health/ready` verifica a escrita nas bases SQLite da fila, da sessão e das conversas, mesmo sem associação ao WhatsApp. As operações locais sujeitas a bloqueios transitórios usam esperas SQLite de até 5 ms e até cinco novas tentativas com pausas assíncronas. Se o logout ficar bloqueado, o marcador `data/session.sqlite.logout` impede reutilizar as credenciais anteriores. Liberte o armazenamento e reinicie para concluir a limpeza.

Configure o Prometheus para consultar `GET /metrics` com a chave de API. Observe o histograma `whatsapp_http_duration_seconds`, ocupação, idade e capacidade em `whatsapp_queue_*`, contadores `whatsapp_sends_*_total`, `whatsapp_retries_total` e `whatsapp_http_rejected_total` (429). Em `whatsapp_circuit_state`, 0 indica funcionamento normal, 1 pausa e 2 teste de recuperação. Os contadores reiniciam com o processo.

| Métrica | O que mede |
| --- | --- |
| `whatsapp_pending_reads` | Consultas em curso, incluindo as que ultrapassaram o prazo |
| `whatsapp_blocked_reads`, `whatsapp_blocked_submissions` | Operações ainda pendentes após o prazo local |
| `whatsapp_automatic_reconnects_total` | Tentativas de recuperação de vagas bloqueadas |
| `whatsapp_channel_conflicts_total` | Alterações e exclusões recusadas por revisão desatualizada |
| `whatsapp_receipt_recoveries_total` | Consultas que encontraram um recibo |
| `whatsapp_submissions_uncertain_total` | Submissões interrompidas sem resultado confirmado |
| `whatsapp_storage_failures_total` | Falhas de armazenamento detetadas pela API, fila ou gestão da sessão e dos contactos |
| `whatsapp_circuit_transitions_total` | Mudanças de estado por tipo de operação, com `kind="read"` ou `kind="send"` |

O servidor limita a receção do pedido a 25 s, a inatividade da ligação a 30 s e o keep-alive a 5 s. Ao receber SIGTERM ou SIGINT, suspende novas submissões, aguarda as que estão em curso e fecha as bases de dados. O prazo máximo é de 25 s. Compose e Kubernetes concedem 30 s.

## Docker Compose

Escolha apenas um modo de execução por conta. Prepare o `.env` com `npm run setup` ou, sem Node.js, copie `.env.example` para `.env` e defina um token forte.

```sh
docker compose config --quiet
docker compose up --build -d
docker compose logs -f whatsapp-api
```

O Compose publica a porta apenas em `127.0.0.1`. O volume nomeado `session` monta `/app/data` e inclui as bases SQLite, `chat-media/`, `image-cache/` e os ficheiros auxiliares. A imagem declara o mesmo volume. Em `docker run`, monte explicitamente o volume existente para o reutilizar. O Compose usa `tmpfs` separado para `/tmp`.

O projeto padrão é `whatsapp-api` e a imagem é `whatsapp-api:1.0.0`. Se já usava outro nome de projeto, mantenha-o com `-p <projeto-anterior>` em todos os comandos para reutilizar o volume de sessão. Na primeira atualização de uma instalação existente, execute `docker compose down --remove-orphans` para parar o serviço antigo. Em seguida, execute `docker compose up --build -d`. Use o mesmo `-p` em ambos os comandos se aplicável. Use `docker compose down` para parar preservando o volume. A opção `-v` pode destruir os dados. Consulte [cópias e mudança de ambiente](../k8s/README.md#mudar-entre-execução-local-compose-e-kubernetes).

## Kubernetes

O [guia Kubernetes](../k8s/README.md) explica a criação do Secret, instalação por Kustomize, atualização, expansão, cópias, restauro e a alternativa de PV local. A instalação padrão usa um StatefulSet de uma réplica e o PVC dinâmico `session-whatsapp-0` de 10 GiB. O Deployment com estratégia `Recreate` é uma alternativa exclusiva.

**Instalações anteriores de 1 GiB** devem seguir a [migração do controlador](../k8s/README.md#migração-do-statefulset-anterior) antes de aplicar o Kustomize. O PVC existente é reutilizado e pode ser expandido separadamente.

## Diagnóstico

| Sintoma | Como verificar e resolver |
| --- | --- |
| Serviço não inicia | Confira a versão do Node.js, a disponibilidade da porta, o formato do token e as permissões de escrita em `data/`. |
| O painel abre mas os envios estão bloqueados | Consulte `GET /api/status`. As sondas do Kubernetes verificam o servidor HTTP. A ligação ao WhatsApp precisa de estar em `connected`. |
| O QR desaparece ou expira | Aguarde o próximo ciclo de atualização do painel. Se já estiver ligado, o QR deixa de ser necessário. |
| A ligação permanece interrompida | Verifique a rede, os dispositivos associados e se há outra instância a usar a conta. Em falhas transitórias o intervalo de nova tentativa aumenta até 30 segundos. |
| Contacto em falta | Atualize a lista. A sincronização pode omitir contactos sem nome ou número. Use **Nova mensagem** com o número internacional. |
| Grupo sem permissão | Atualize **Grupos** e confirme participação e permissões de administrador. |
| Canais ausentes após mudar de ambiente | Confirme que se ligou à mesma conta e montou o volume correto. O diretório local, o volume Compose e o PVC são independentes. |
| Envio com falhas ou interrompido | Abra o detalhe do histórico. Confirme as conversas sem resultado antes de repetir para evitar mensagens duplicadas. |
| Acesso ao painel recusado | Confirme o método escolhido e as credenciais. Se tiver perdido o acesso, siga o procedimento de recuperação acima. |

## Desenvolvimento e validação

- `npm run dev` executa o TypeScript com recarregamento automático.
- `npm test` compila e executa testes com Fastify, sockets simulados e SQLite temporário. Os testes não contactam destinatários.
- `npm run test:load` usa Fastify com pedidos simulados, SQLite temporário em disco e WhatsApp simulado. Mede o p95 de admissão de 100 pedidos e testa uma rajada de 1.000, duas instâncias, encerramento abrupto, expiração e indisponibilidade. O ensaio continuado acompanha a memória, as operações pendentes e a drenagem de 40 rondas de 75 envios. Para prolongá-lo, execute `LOAD_ROUNDS=300 npm run test:load` em Bash. Os ensaios de carga usam quotas próprias.
- Instale o Chromium com `npx playwright install chromium`. Execute `npm run test:panel` para o painel e `npm run test:chat` para Conversas. Ambos usam um servidor local isolado e simulam o WhatsApp em janelas de computador e telemóvel.
- Para validar com uma conta de teste, leia o QR, consulte os grupos, reinicie o mesmo serviço e confirme que volta a ligar sem novo QR. Envie uma mensagem individual e outra para um grupo com autorização prévia. Confirme a receção nos dispositivos de teste. Por fim, desconecte a conta e verifique se aparece um novo QR.
