# WhatsApp API

Aplicação local para associar **uma conta** por QR Code e enviar texto e imagens para números individuais, grupos ou canais. Cada canal é uma lista de destinatários guardada na aplicação. O painel está disponível em 15 idiomas e o Swagger em português. O serviço usa Node.js, TypeScript, Fastify, Baileys e SQLite.

**Integração não oficial.** O funcionamento pode mudar e a conta pode ser bloqueada. Use uma conta de teste e envie apenas para destinatários que autorizaram o contacto. Consulte as [orientações do WhatsApp](https://faq.whatsapp.com/361005896189245/?eea=0&locale=pt_BR).

## Documentação

| Guia | Conteúdo |
| --- | --- |
| [API REST](docs/api-rest.md) | 84 operações HTTP, incluindo 26 de Conversas, com autenticação, exemplos com curl, respostas e limites |
| [Webhook do WhatsApp](docs/webhook-whatsapp.md) | Configuração, gestão da fila, recetor Python, teste de entrega e download de multimédia |
| [Sistema](docs/sistema.md) | Instalação, painel, arquitetura, SQLite, cópias de segurança, Docker e Kubernetes |
| [OpenAPI 3.0.3](docs/openapi.json) | Ficheiro para importar no Postman ou noutra ferramenta de integração |
| [Swagger local](http://localhost:3000/docs#swagger) | Especificação interativa do serviço em execução |

## Início rápido

Use Node.js 22.18 ou superior com npm. Execute os comandos na raiz do projeto.

```sh
npm ci --ignore-scripts
npm run setup
npm run build
npm start
```

1. Abra [o painel local](http://localhost:3000) e entre com o valor de `API_TOKEN` definido na instalação. O comando `npm run setup` cria um token aleatório em `.env` e preserva um ficheiro existente.
2. Em **Configurações → Acesso ao painel**, escolha os métodos de acesso e guarde. Ao ativar **Basic Auth**, use as respetivas credenciais na janela nativa do navegador.
3. No WhatsApp do telemóvel, abra **Dispositivos associados** e escolha **Associar um dispositivo**. Leia o QR Code no painel. O código renova-se automaticamente.
4. Aguarde **Conectado**. Escolha o separador **Pessoas**, **Grupos** ou **Canais**.
5. Abra **Documentação** e escolha [Sistema](http://localhost:3000/docs#sistema) para consultar o guia passo a passo. Pesquise por assunto ou abra os tópicos pelo título. Na aba [API REST (Swagger)](http://localhost:3000/docs#swagger), os botões de execução fazem pedidos reais, incluindo envio e desconexão.

Em **Configurações → Fuso horário**, escolha o fuso usado nas datas, nos agendamentos, nos totais diários e no preenchimento das mensagens. A preferência fica guardada neste navegador. Selecione **Fuso do navegador** para voltar à deteção automática. Os agendamentos já confirmados e as janelas de envio mantêm os respetivos fusos.

No cabeçalho, use a lua para ativar o tema escuro ou o sol para voltar ao tema claro. O navegador guarda a sua escolha.

### Acesso ao painel

O painel usa o mesmo `API_TOKEN` do ficheiro `.env` que os clientes REST usam em `X-API-Key`. Em **Configurações → Acesso ao painel**, **Chave de API (API_TOKEN)** está ativa por omissão e volta a ficar ativa após uma reposição de fábrica. Ao desativar esse método e guardar, o painel deixa de aceitar o token para iniciar sessão. Se **Basic Auth** também estiver desativado, o painel abre sem pedir credenciais. A autenticação dos pedidos REST diretos continua a usar o `API_TOKEN`.

Com **Basic Auth** ativo, o navegador pede as credenciais na janela nativa, incluindo nos acessos diretos a Configurações, Conversas e Documentação. Se Basic Auth for o único método ativo, o painel abre logo a seguir. Se também ativar **Chave de API**, o painel mostra a escolha do método. Selecionar Basic Auth aproveita a validação do navegador. Para abrir o painel sem autenticação, desative todos os métodos e guarde. As credenciais de Basic Auth ficam disponíveis para reativação. Quando o painel está aberto, confirme uma alteração dos métodos de acesso com o API_TOKEN atual.

Com uma sessão autenticada, use o botão de olho junto de **API Key** para revelar o token. Se o servidor obtiver o token de um `.env` local, introduza a nova chave no mesmo campo, escolha **Trocar chave de API** e confirme. A troca atualiza o ficheiro, invalida a chave antiga e encerra as sessões do painel. Se o token vier do ambiente do processo, altere-o na configuração do serviço.

A configuração pode ser feita antes do emparelhamento e aplica-se a toda a instalação. Quando a autenticação está ativa, **Sair** revoga a sessão e abre a seleção dos métodos ativos. Escolha um método e introduza a respetiva credencial. Se escolher **Basic Auth**, introduza o utilizador e a palavra-passe no formulário. A validação da janela nativa é usada no acesso normal.

Se perder o acesso, defina temporariamente `UI_AUTH_RECOVERY=true` e volte a iniciar o serviço para suspender o pedido de Basic Auth. Escolha **Chave de API (API_TOKEN)** no formulário, entre com `API_TOKEN` e reveja os métodos em **Configurações → Acesso ao painel**. Volte a definir `UI_AUTH_RECOVERY=false` e aplique a configuração. [Recuperação por tipo de implantação](docs/sistema.md#recuperar-o-acesso-ao-painel)

### Modalidade Conversas

O cabeçalho tem duas modalidades: **Envio** (o painel e a API de campanhas descritos abaixo) e **Conversas**, uma caixa de entrada semelhante ao WhatsApp Web. Escolha **Conversas** para alternar na mesma sessão do painel. No telemóvel, a lista e a conversa abrem uma de cada vez.

O guia REST descreve o histórico, o envio, as ações sobre mensagens e os eventos em tempo real das Conversas. [API de Conversas](docs/api-rest.md#conversas)

Em **Configurações → Conversas**, guarde o URL e ative o webhook para enviar novas mensagens recebidas à sua integração, mesmo com o painel fechado. Abra **Fila do webhook** para consultar as entregas pendentes, antecipar tentativas ou cancelar entregas. [Guia do webhook com recetor Python](docs/webhook-whatsapp.md)

Na primeira abertura de **Conversas**, a aplicação ativa a importação do histórico e reconecta uma vez a conta WhatsApp. As conversas antigas, grupos, contactos e mensagens recebidas ficam guardados em `data/chat.sqlite`; os ficheiros multimédia são descarregados apenas quando pedidos e ficam em `data/chat-media`. A modalidade Envio mantém o compositor, agendamentos, canais, limites e histórico próprios. As respostas escritas nas conversas são enviadas diretamente, não entram na fila nem nos limites de campanhas.

As mensagens recebidas em tempo real aparecem sem recarregar a página. As não lidas só são marcadas como lidas quando a conversa está aberta e o separador está visível. O botão **＋** abre **Nova conversa**: permite procurar nos contactos sincronizados, escolher um grupo ou introduzir um número internacional para iniciar uma conversa e enviar a primeira mensagem. Quando ainda não há histórico local, a barra lateral mostra os contactos sincronizados e o botão **Atualizar** permite voltar a pedir conversas recentes ao telemóvel. A pesquisa também encontra contactos sem conversa. O WhatsApp pode não reenviar as mensagens antigas. Os envios feitos pela modalidade Envio são também registados na conversa correspondente. É possível responder com texto, citação, emojis pelo seletor do compositor e uma imagem JPEG, PNG ou WebP até 5 MiB com legenda opcional, consultar estados de envio/leitura e abrir imagens, vídeos, áudios, documentos e stickers recebidos. Quando o WhatsApp entrega uma foto, vídeo ou áudio de visualização única a este dispositivo, pode abri-lo uma vez em Conversas. Quando entrega apenas o aviso, Conversas indica que a multimédia está indisponível. O tema claro/escuro aplica-se também a Conversas. Se o resultado de uma resposta for incerto, confirme na conversa antes de repetir. **Desconectar** preserva as conversas locais, mas outra conta não vê os dados da anterior.

Escolha **Enviadas hoje**, **Agendadas** ou **Falhas hoje** para abrir o [histórico filtrado](docs/sistema.md#histórico-de-envios). Durante um envio, **Acompanhar** mostra os envios em curso. A capacidade e o estado da fila estão em **Configurações → Diagnóstico**.

Para mudar de conta, abra a página **Configurações** (`/settings`) à esquerda de **Documentação** e escolha **Desconectar**. A confirmação apaga a sessão local do WhatsApp. Se a ligação estiver indisponível ou o pedido falhar, confirme a remoção no telemóvel.

### Reposição de fábrica

Em **Configurações → Reposição de fábrica**, escolha **Repor definições de fábrica**. Leia o aviso, selecione **Continuar** e introduza o `API_TOKEN` da instalação. Pode cancelar até escolher **Apagar tudo e repor**. A opção funciona mesmo com o WhatsApp desligado.

A reposição é permanente. Apaga a sessão local, conversas, contactos, multimédia, canais, favoritos, modelos, histórico, agendamentos, webhooks, credenciais do painel e definições personalizadas. As mensagens no telemóvel permanecem intactas. Se o WhatsApp estiver desligado, verifique os dispositivos associados no telemóvel.

O servidor preserva o `.env` e as definições de infraestrutura. Se a reposição for interrompida, a limpeza é retomada no arranque antes de ativar as filas. O painel limpa as preferências deste navegador e volta ao primeiro acesso. Os outros navegadores limpam as preferências quando voltarem a abrir a aplicação. Entre com o `API_TOKEN` original e leia o novo QR para associar a conta.

### Enviar pelo painel

Pode enviar texto e imagens a uma pessoa, a um grupo ou a uma [lista de destinatários](#canais).

- Em **Pessoas**, pesquise por nome ou número e selecione **Enviar mensagem** junto ao contacto. Para um número que não esteja na lista, selecione **Nova mensagem**. Introduza `+` ou `00`, o indicativo do país e o número (8 a 15 dígitos com o indicativo). Sem prefixo, o painel também considera a região do navegador. Se houver duas interpretações, escolha o destinatário na lista ou indique o número completo com `+`.
- Em **Grupos**, pesquise pelo nome e selecione **Enviar mensagem** junto a **Copiar ID**. Confirme o nome e o ID na janela. Se as permissões mudarem, atualize a lista de grupos.

Em **Agendar para**, escolha um dia e ajuste a hora. Para um único envio, prima **Aplicar horários** e depois **Agendar**. No telemóvel, toque em **Calendário** para recolher ou mostrar os dias.

- Cada dia tem horários independentes. Selecione a data no calendário ou no resumo para a editar. Use **Adicionar horário** para incluir outra hora ou **Adicionar intervalo** para repetir durante o dia. Por exemplo, das 08:00 às 12:00 a cada 30 minutos são nove envios, incluindo as 12:00. O primeiro intervalo substitui a hora sugerida se ainda não a tiver alterado.
- Em **Copiar horários para outros dias**, escolha os destinos no calendário, mesmo noutro mês. Pode adicionar aos horários existentes ou substituí-los. Reveja o total antes de copiar. Alterações posteriores afetam apenas o dia em edição.
- Expanda os horários no resumo para excluir **×** ou repor **+** uma ocorrência de um intervalo. Horários sobrepostos contam uma só vez. Verifique o fuso e o total antes de aplicar. O painel rejeita horas passadas ou inexistentes na mudança da hora e avisa se o conjunto exceder o limite configurado.
- **Cancelar** descarta as alterações feitas no calendário. Ao retomar um rascunho no mesmo fuso, os intervalos e as exclusões continuam editáveis. Se mudar de fuso, o painel conserva os instantes e apresenta-os como horários individuais. Em **Agendamentos**, pode editar ou cancelar cada envio separadamente.

Em **Agendamentos**, pesquise por texto, nome, número ou ID e filtre por tipo de envio e datas. As duas datas são inclusivas no fuso horário do painel. **Mensagens distintas** mostra cada texto original uma vez, com a quantidade de agendamentos. Mensagens sem legenda ficam juntas em **Imagem**.

Marque as caixas individuais ou use **Selecionar todos** para incluir todas as páginas dos resultados filtrados. A seleção mantém-se ao mudar de página e é limpa ao alterar um filtro. Prima **Cancelar selecionados**, reveja os destinatários e horários e confirme. O cancelamento remove os registos do histórico. Se algum envio tiver mudado ou já estiver em processamento, a operação é recusada por inteiro.

O painel toca um aviso curto ao guardar um modelo, placeholder, canal ou favorito, ao aplicar um modelo, idioma ou tema e ao confirmar a submissão de uma mensagem. Nos envios para vários destinos, o aviso só toca uma vez e após a conclusão sem falhas. O agendamento, a navegação, as atualizações automáticas, os erros e os cancelamentos são silenciosos.

A lista mostra os contactos sincronizados pelo WhatsApp com nome e número disponíveis. Pode ser parcial. O painel atualiza a lista automaticamente enquanto o separador **Pessoas** estiver ativo. Use **Atualizar contactos** para consultar a cópia local de imediato.

A aplicação pede a sincronização dos contactos ao ligar, sem descarregar o histórico de conversas. Guarda os nomes, números e identificadores em `data/session.sqlite` por conta. **Desconectar** apaga os contactos locais juntamente com a sessão. **Sair** preserva esses dados.

Use **📷 Anexar imagem** junto aos emojis, arraste ficheiros para o editor ou cole-os. Pode acrescentar imagens até um total de **10 por mensagem**. A pré-visualização mostra a ordem e a quantidade. Use os botões sob cada miniatura para substituir ou remover essa imagem. Cada ficheiro JPEG, PNG ou WebP pode ter até **5 MiB e 25 megapíxeis**. Se algum ficheiro for inválido ou a seleção exceder o limite, os anexos anteriores ficam intactos.

A partir de duas imagens, o WhatsApp recebe um álbum pela ordem de seleção. A legenda opcional fica na primeira imagem e aceita texto, formatação, emojis, mensagens predefinidas e placeholders. Os modelos guardam apenas o texto.

Pode enviar ou agendar álbuns para pessoas, grupos, canais e seleções múltiplas. Cada álbum conta como um envio por destinatário. O histórico mostra a quantidade de imagens e a legenda. O servidor guarda cada imagem uma vez por envio no SQLite até à conclusão ou ao cancelamento. Se o envio parar a meio, confirme as imagens recebidas na conversa antes de repetir.

O texto preenchido admite até 4096 pontos de código Unicode. Pode incluir acentos, emojis e quebras de linha. O texto precisa de conteúdo visível. O painel e a API rejeitam caracteres nulos e sequências Unicode inválidas.

Se a resposta se perder, volte a abrir o formulário ou recarregue a página no mesmo separador e autentique-se. O painel consulta o recibo sem repetir o envio. Guarda em `sessionStorage` apenas a chave da tentativa pendente por sessão WhatsApp. O token e a mensagem ficam fora desse armazenamento. Confirme a conversa antes de autorizar um novo envio. Ao fechar o separador, pode perder a chave.

Durante uma reconexão, o envio fica bloqueado. Se a associação mudar, o painel limpa os rascunhos e as seleções e ignora respostas da sessão anterior. Se alguém alterar os destinatários de um canal enquanto escreve, feche a janela e reveja a lista antes de enviar, mesmo que a contagem se mantenha.

O painel apresenta **Mensagem enviada** e o ID devolvido pelo WhatsApp. A janela fica aberta e o campo de texto fica pronto para escrever a mensagem seguinte. A entrega e a leitura continuam por confirmar. Em caso de erro, a janela mantém o texto e os anexos e indica o motivo. Se o painel indicar que a mensagem não foi enviada, escolha **Enviar** para tentar novamente. Se o resultado for incerto, consulte o histórico e confirme a conversa antes de iniciar outro envio.

### Idioma da aplicação e das mensagens

O painel escolhe o idioma do navegador na primeira visita. Altere o idioma da interface em Configurações. A escolha fica em `localStorage` e mantém a sessão e os rascunhos. A região usada para interpretar números nacionais continua a ser a do navegador.

O editor usa sempre o idioma definido em Configurações para preencher datas, horas e saudações. Por exemplo, com inglês e uma mensagem enviada às 14h, `{greeting}, {primeironome}!` produz `Good afternoon, João!`. O texto livre, os nomes e os valores personalizados permanecem iguais. A fila guarda o idioma escolhido ao agendar.

Os idiomas disponíveis são `pt-PT`, `pt-BR`, `en`, `es`, `fr`, `de`, `it`, `nl`, `zh` (chinês simplificado), `hi` (hindi), `ar` (árabe), `bn` (bengali), `ru` (russo), `id` (indonésio) e `ur` (urdu). As traduções são locais. Para acrescentar um idioma, copie `public/locales/pt-PT.json` para um ficheiro com o código BCP 47, traduza os valores e indique `label` e `dir` (`ltr` ou `rtl`). Preserve as chaves, as variáveis e os identificadores em `fields`. Um nome automático deve identificar o mesmo campo em todos os idiomas que o utilizam. Pode acrescentar palavras-chave de emojis em `public/emoji/<código>.json` (dados Unicode CLDR, licença nessa pasta). Reinicie o servidor e execute `npm test`, `npm run test:panel` e `npm run test:chat`. As traduções em falta usam português de Portugal.

### Mensagens predefinidas e placeholders

1. Em **Placeholders** (`/placeholders`), crie `empresa` com o valor `Minha Empresa`. Consulte os campos automáticos e copie os que quiser utilizar.
2. Em **Mensagens predefinidas** (`/templates`), escolha **Criar mensagem** e guarde, por exemplo, `{saudacao}, {primeironome}! Hoje é {data}. — {empresa}`.
3. Escolha **Usar mensagem** ou **Escolher mensagem predefinida** no editor. Pode alterar a cópia e conferir o resultado para cada destinatário. **Guardar como predefinida** cria um modelo a partir de um rascunho.

O painel preenche também mensagens livres, com o fuso horário escolhido. Use `{{nome}}` para enviar `{nome}` literalmente. Para grupos, use o nome do grupo e retire os placeholders de telefone. A biblioteca pertence à conta e permanece após desconectar. A fila guarda os valores personalizados ao aceitar cada envio. A hora e a data são calculadas no momento da submissão de cada mensagem.

Na API, envie `templateId` para usar um modelo com preenchimento automático. Para texto livre em `message`, o preenchimento é opcional. Envie `"resolvePlaceholders": true` e, se necessário, `"locale": "en"` e `"timeZone": "Europe/Lisbon"`. Consulte os [campos disponíveis e exemplos de pré-visualização](docs/api-rest.md#mensagens-predefinidas-e-placeholders).

### Bloquear destinatários

Escolha **Bloquear** junto a uma pessoa, grupo ou canal e confirme. Em [**Bloqueados**](docs/sistema.md#bloqueados), pesquise, consulte as datas, desbloqueie ou adicione números fora dos contactos. O bloqueio fica associado à conta nesta aplicação. Por predefinição, um membro bloqueado impede o envio a todo o canal. Em **Configurações → Limites de envio**, ative **Permitir envio parcial nos canais** e guarde para enviar apenas aos membros não bloqueados. Os agendamentos futuros mantêm-se pendentes. Se desbloquear o destinatário antes da hora agendada, o envio segue normalmente. Se o bloqueio persistir, a fila aplica a opção de envio parcial da conta. Desbloquear permite novos envios e preserva as falhas no histórico.

### Enviar a vários destinos

Marque as caixas nas abas **Pessoas**, **Grupos** e **Canais**. A seleção mantém-se ao pesquisar e trocar de aba. Remova um item pelo × ou escolha **Limpar seleção**. Os botões de envio individual continuam a enviar apenas para a respetiva linha.

Escolha **Enviar aos selecionados** para rever os destinos antes de escrever e enviar. Cada número ou ID de grupo aparece uma única vez, mesmo que pertença a vários canais. Um grupo e o número de um participante são conversas distintas. Se a lista de destinatários de um canal mudar ou o canal deixar de existir depois de o selecionar, retire da seleção os canais assinalados com ⚠ e volte a escolher os que pretende usar. Reveja os destinos antes de enviar.

O envio fica em **Histórico → Seleção múltipla** com um resultado por destino. A seleção não cria um canal reutilizável. A aba **Histórico** permite consultar o progresso mesmo depois de fechar o modal.

### Histórico de envios

Abra **Histórico** para consultar os envios da conta ligada pelo painel e pela API. Filtre por tipo, estado, mensagem, nome ou número. Também pode colar o ID do envio ou o ID da mensagem no WhatsApp, incluindo o de um destinatário de um canal ou seleção múltipla. Use **Atualizar** para consultar os envios mais recentes. Escolha **Resultados** para copiar o ID do envio e consultar o estado, o texto e o ID da mensagem de cada destinatário. Em **Agendamentos**, os envios mais próximos aparecem primeiro. **Ver detalhes** mostra o conteúdo e os destinatários antes de qualquer cancelamento.

Use **Reenviar** num envio terminado para abrir o compositor preenchido, sem enviar automaticamente. O texto original e o destinatário de pessoas, grupos e canais são restaurados. Uma seleção múltipla abre apenas com o texto e as imagens disponíveis. As imagens restauram-se do cache local quando ainda existem; se já tiverem sido excluídas, o compositor preenche apenas o texto e avisa que as imagens já não estão disponíveis.

**Excluir** remove um registo terminado após confirmação. No detalhe de um canal, use **Excluir envio**. Ambas as opções removem o mesmo registo e os respetivos resultados, preservando o canal e as mensagens no WhatsApp. As imagens em cache do registo também são eliminadas.

O cache de reenvio guarda até 50 imagens em `data/image-cache` (ou em `IMAGE_CACHE_DIR`) e elimina as mais antigas primeiro (`IMAGE_CACHE_LIMIT`). Desconectar a conta preserva o histórico e o cache locais.

Em **Configurações → Excluir todo o histórico**, confirme duas vezes para apagar os registos locais de todos os envios terminados da conta ligada, incluindo falhas. Os agendamentos e envios em curso são preservados.

O ficheiro `data/channels.sqlite` mantém o texto, o destino e o resultado dos novos envios diretos, incluindo falhas. Os envios anteriores para pessoas e grupos não foram guardados. O histórico de canais existente continua disponível. Desconectar a conta preserva o histórico local.

### Armazenamento

Em [Configurações → Armazenamento](http://localhost:3000/settings#storage-title), consulte o espaço livre, a ocupação do disco e a distribuição por categoria, mesmo sem WhatsApp associado. A leitura é feita ao abrir as configurações ou ao selecionar **Atualizar**. Os [alertas de capacidade](docs/sistema.md#armazenamento) surgem aos 80% e 90%.

Para apagar os dados locais de **todas as contas** e manter a autenticação do WhatsApp e do painel, escolha **Limpar dados**. Leia o aviso e selecione **Continuar**. Na segunda confirmação, introduza o `API_TOKEN` da instalação e selecione **Excluir definitivamente**. Pode cancelar em qualquer uma das etapas.

A limpeza elimina as conversas locais, multimédia, contactos sincronizados, canais, histórico, modelos, cache, webhooks e definições. Cancela os envios pendentes. A ligação ao WhatsApp reinicia com a mesma sessão. As mensagens do telemóvel permanecem intactas e alguns dados podem voltar a ser sincronizados.

O Compose preserva o volume `session`. Em [Kubernetes](k8s/README.md), novas instalações pedem 10 GiB. Para manter um PVC anterior, siga a [migração](k8s/README.md#migração-do-statefulset-anterior) antes de aplicar os manifestos.

### Configuração e instalação

Consulte o [guia do sistema](docs/sistema.md) para [variáveis de ambiente](docs/sistema.md#configuração), [Docker Compose](docs/sistema.md#docker-compose), [Kubernetes](docs/sistema.md#kubernetes), [persistência](docs/sistema.md#dados-e-continuidade) e [diagnóstico](docs/sistema.md#diagnóstico).

## API REST

As sondas públicas `GET /health/live` e `GET /health/ready` verificam o processo e a disponibilidade do servidor com SQLite, mesmo sem ligação ao WhatsApp. Os clientes REST usam `X-API-Key: <API_TOKEN>`. Com o acesso livre ativo, qualquer pessoa com acesso ao endereço do painel pode consultar o QR Code e usar as funções do painel. Com Basic Auth ativo, `/docs` pede a mesma autenticação nativa que as outras páginas do painel. Os clientes REST podem obter a especificação em `/docs/json`.

| Método | Caminho | Resposta |
| --- | --- | --- |
| GET | `/api/status` | `status`, `paired`, `qrAvailable` e `sessionId` |
| GET | `/api/qrcode` | `qrcode` em data URL PNG ou `null` |
| GET | `/api/blocks` | [Bloqueios da conta](docs/api-rest.md#bloqueios-de-destinatários) |
| PUT | `/api/blocks` | Bloquear ou desbloquear uma pessoa, grupo ou canal |
| PUT | `/api/blocks/batch` | Bloquear ou desbloquear uma seleção de destinatários |
| GET | `/api/favorites` | Favoritos da conta WhatsApp ligada |
| PUT | `/api/favorites` | Adicionar ou remover uma pessoa, grupo ou canal dos favoritos |
| GET | `/api/contacts` | Lista de contactos com `name` e `phone` (indicativo e número sem `+`) |
| GET | `/api/groups` | Lista com `id`, `name` e `canSend` |
| GET, POST | `/api/templates` | Pesquisar ou criar mensagens predefinidas |
| GET, PUT, DELETE | `/api/templates/{id}` | Consultar, editar ou excluir uma mensagem predefinida |
| POST | `/api/templates/{id}/duplicate` | Duplicar uma mensagem predefinida |
| GET, POST | `/api/placeholders` | Consultar o catálogo ou criar um placeholder personalizado |
| GET, PUT, DELETE | `/api/placeholders/{id}` | Consultar, editar ou excluir um placeholder personalizado |
| POST | `/api/messages/preview` | Texto preenchido e comprimento, sem envio |
| POST | `/api/messages/batch/preview` | Destinos únicos e versão da seleção |
| POST | `/api/messages/batch` | Envia ou agenda a seleção revista |
| GET | `/api/messages/batch/{sendId}` | Progresso e resultados por destinatário |
| GET | `/api/messages/receipt` | Consulta o resultado pela `Idempotency-Key` sem enviar |
| POST | `/api/messages/send` | HTTP 202 com `{"id":"…"}` |
| POST | `/api/messages/async` | Recibo com `sendId`, `status` e `total` |
| GET | `/api/messages/async/{sendId}` | Estado, resultado e datas de um envio direto |
| GET | `/api/queue` | Ocupação, capacidade e estado da fila e do circuito |
| GET | `/metrics` | Métricas Prometheus em texto |
| GET | `/api/history` | Histórico filtrado de pessoas, grupos e canais |
| GET | `/api/history/summary` | Resultados por destino entre `from` e `until`, agendamentos pendentes e progresso atual |
| GET | `/api/history/availability` | Indica se há registos que podem ser excluídos |
| GET | `/api/history/{sendId}/images/{position}` | Devolve uma imagem do cache de reenvio em data URL |
| DELETE | `/api/history` | Exclui todos os envios terminados da conta e devolve a quantidade em `deleted` |
| GET, PUT | `/api/history/{sendId}/schedule` | Consultar e editar o texto, os anexos e o horário de um agendamento pendente. Conserve a revisão recebida no GET |
| DELETE | `/api/history/{sendId}` | Use `?cancel=1` para cancelar apenas agendamentos pendentes e preservar os registos já concluídos. Sem esse parâmetro também pode excluir um registo terminado |
| POST | `/api/logout` | `remoteLogoutRequested` indica se houve pedido remoto |
| GET | `/docs` | Guia do sistema e Swagger UI |
| GET | `/docs/json` | Especificação OpenAPI |

A ligação passa pelos estados `connecting`, `disconnected`, `connected` e `reconnecting`. Quando `qrAvailable` for verdadeiro, leia o QR atual. Falhas temporárias provocam novas tentativas com intervalos crescentes até 30 segundos. A revogação no telemóvel inicia uma nova associação. Em caso de conflito entre sessões, verifique os dispositivos associados antes de reiniciar.

### Exemplos com Bash e curl

Na pasta do projeto, carregue o ficheiro gerado localmente. A função fornece o cabeçalho ao curl pela entrada padrão para evitar expor o token nos argumentos do processo.

```bash
source .env
base="http://127.0.0.1:${PORT:-3000}"
whatsapp_api() {
  printf 'X-API-Key: %s\n' "$API_TOKEN" | curl -sS -H @- "$@"
}
whatsapp_api "$base/api/status"
whatsapp_api "$base/api/groups"
```

Substitua os exemplos por destinatários de teste autorizados. Para um número individual, inclua o indicativo internacional e use de 8 a 15 dígitos, sem espaços nem sinal de mais.

```bash
whatsapp_api "$base/api/messages/send" \
  -H 'Content-Type: application/json' \
  -d '{"to":"351912345678","message":"Olá! Esta é uma mensagem de teste."}'
```

Para um número individual, a aplicação só submete a mensagem se a consulta do WhatsApp confirmar o número indicado. Para um grupo, copie o identificador completo. A aplicação volta a verificar a participação e as permissões de envio antes de submeter a mensagem.

```bash
whatsapp_api "$base/api/messages/send" \
  -H 'Content-Type: application/json' \
  -d '{"to":"120363012345678901@g.us","message":"Bom dia, pessoal!"}'
```

Para enviar [imagens com legenda opcional](docs/api-rest.md#imagens-e-legendas), use `image` para uma imagem ou `images` para uma lista de 1 a 10 imagens em Base64 com o prefixo do formato. Os campos são mutuamente exclusivos. O texto ou legenda aceita até 4096 pontos de código Unicode após preenchimento. O identificador devolvido confirma a submissão. A entrega e a leitura pelo destinatário continuam por confirmar. Se houver erro ou timeout, verifique a conversa antes de repetir para evitar duplicados.

Para apagar a sessão local e obter um novo QR Code, execute `whatsapp_api -X POST "$base/api/logout"`.

### Canais

Ao guardar novos membros num canal, o sistema inclui-os nos agendamentos futuros que usam esse canal, mesmo em pausa ou numa seleção múltipla. Cada destinatário aparece uma única vez por envio. A hora, a mensagem e os anexos mantêm-se. Remover um membro do canal retira-o de imediato dos envios ainda por recolher que usam esse canal, incluindo agendamentos e envios na fila. Numa seleção múltipla, o destino mantém-se se ainda estiver noutro canal escolhido. As submissões já entregues ao WhatsApp não podem ser retiradas.

O nome exige texto Unicode visível sem NUL. A criação e a edição admitem até 1000 destinatários por omissão (`BATCH_LIMIT`). Pode consultar canais antigos maiores e reduzir a lista para voltar a guardar. O painel verifica se o nome ou a lista mudaram antes de editar ou excluir. Se houver conflito, volte a abrir o canal e reveja os dados. Cada novo envio guarda o nome do canal nesse momento. Os registos antigos sem nome guardado mostram o nome atual.

Em **Canais**, escolha **Criar canal**. Indique um nome, selecione contactos e grupos ou adicione números internacionais. Os grupos têm uma etiqueta verde **Grupo** à direita. Pesquise por nome ou número e desmarque itens em **Selecionados** para os remover. Guarde a lista e use **Enviar mensagem**. O painel atualiza o progresso a cada dois segundos. **Histórico** mostra os resultados de cada envio. Para canais com mais de três destinatários, selecione **Destinatários** para ver a lista completa.

Com a conta ligada e a mesma chave de API dos exemplos anteriores, crie um canal com pelo menos um destinatário único. Substitua os exemplos por destinatários autorizados.

```bash
whatsapp_api "$base/api/channels" -H 'Content-Type: application/json' \
  -d '{"name":"Equipa Comercial","recipients":["351912345678","120363012345678901@g.us"]}'

canal='ID_DEVOLVIDO_NA_CRIACAO'
whatsapp_api "$base/api/channels/$canal/send" -H 'Content-Type: application/json' \
  -d '{"message":"Bom dia! Reunião às 10h."}'

envio='SEND_ID_DEVOLVIDO_NO_ENVIO'
whatsapp_api "$base/api/channels/$canal/sends/$envio"
```

| Método e caminho | Resultado |
| --- | --- |
| `GET /api/channels` | Canais da conta ligada, com número de destinatários |
| `POST /api/channels` | Canal criado (201) |
| `GET /api/channels/{id}` | Canal com a lista de destinatários |
| `PUT /api/channels/{id}` | Substitui o nome e a lista com o mesmo formato da criação |
| `DELETE /api/channels/{id}` | Elimina o canal e o histórico. Devolve 409 enquanto houver envios ativos |
| `POST /api/channels/{id}/send` | Aceita o pedido (202) com `sendId`, `status: pending` e `total` |
| `GET /api/channels/{id}/sends` | Histórico do mais recente para o mais antigo |
| `GET /api/channels/{id}/sends/{sendId}` | Estado e resultados por destinatário, com `messageId` ou `error` quando disponível |

Cada envio conserva a lista original. A fila processa um destinatário de cada vez, valida números e permissões no momento do envio e continua após falhas. O estado passa de `pending` para `running` e termina em `completed` ou `completed_with_errors`. O resultado `sent` confirma a submissão. Após uma queda de ligação ou reinício, a fila retoma apenas destinos assíncronos ainda por submeter, na mesma sessão e dentro do prazo de validade. Aos 30 minutos de base somam-se o tempo previsto de espera na fila e as pausas manuais. Desconectar a conta ou mudar de conta cancela os pendentes. Uma submissão sem resultado confirmado fica `interrupted` e exige verificação manual.

O ficheiro `data/channels.sqlite` guarda canais, destinatários e relatórios por conta, incluindo o texto de cada novo envio de canal. A lista e o detalhe dos envios devolvem o campo `message`. Nos relatórios anteriores à atualização, esse campo é `null` porque o texto não foi guardado. Usa o mesmo volume de `data/` no Docker e Kubernetes. **Desconectar** apaga a sessão e os contactos sincronizados, mas mantém os canais e relatórios para quando voltar a associar a mesma conta. A limpeza do histórico mantém bloqueios, limites, suspensões e contadores de uso.

A instância mantém um bloqueio exclusivo em `data/channels.sqlite.instance.sqlite`. Uma segunda instância no mesmo volume falha antes de recuperar a fila ou ligar o WhatsApp. A prontidão verifica a escrita nas bases SQLite da fila, da sessão e das conversas. Todas as vagas de consulta ou submissão bloqueadas durante 60 segundos provocam uma reconexão automática com a mesma associação.

### Controlar os envios

Em **Configurações → Limites de envio**, defina o intervalo mínimo entre submissões, as quotas por destinatário e a janela semanal de envio (dias, horas e fuso horário). A configuração inicial é de 120 segundos, 20 tentativas por hora e 50 em 24 horas. A janela de envio está desativada por omissão. Se a ativar sem alterar o horário, os envios decorrem de segunda a sexta das 09:00 às 18:00 em `Europe/Lisbon`. Fora da janela, os envios assíncronos ficam em espera até à próxima abertura sem consumir quota; os envios síncronos recebem `429` com `Retry-After` em segundos e também não consomem quota. Um grupo conta como um destino. O editor apresenta a previsão de conclusão quando existe espera. O tempo real depende da ligação e da fila.

**Desativar intervalo** exige duas confirmações. Sem a pausa entre mensagens, o WhatsApp poderá bloquear o número temporária ou permanentemente por suspeita de spam. A segunda confirmação aplica a alteração de imediato à conta, incluindo à fila e aos agendamentos, sem guardar outras edições do formulário. As quotas, os horários e as restantes proteções mantêm-se. Com o intervalo desativado, o interruptor fica cinzento à esquerda e o aviso permanece visível. Deslize para a direita para reativar o intervalo com o último valor guardado, sem confirmação. O interruptor volta a ficar verde.

Use **＋ Adicionar horário** para criar vários períodos nos mesmos dias e **Remover** para eliminar uma linha. Ao guardar, o painel ordena os períodos pela hora de início. Pode terminar um período às 11:00 e começar outro às 11:00. Se houver sobreposição, corrija os campos assinalados. Um período das 22:00 às 02:00 começa no dia selecionado e termina no seguinte. **Todo o dia** permite enviar durante os dias selecionados e desativa a edição das horas.

Ao criar ou editar um canal, marque **Definir janela de envio personalizada** para restringir o horário global. Se a conta permite 09:00–11:00 e 12:00–18:00 e o canal permite 10:00–13:00 e 15:00–19:00 no mesmo fuso, os envios decorrem das 10:00 às 11:00, das 12:00 às 13:00 e das 15:00 às 18:00. A fila retoma automaticamente em cada abertura comum, mesmo após um reinício durante a pausa. Desmarque a opção para voltar à janela global. Com a janela global desativada, continuam a aplicar-se os horários dos canais. Os envios diretos seguem apenas a janela global.

Numa seleção múltipla, cada destinatário recebe uma mensagem e aguarda a abertura de todos os canais selecionados que o incluem. Outros destinos podem avançar entretanto. A conta partilha o intervalo e as quotas. Alterar um horário atualiza também as previsões dos destinos pendentes e agendados. Se faltar uma abertura comum, o servidor recusa novos envios e mostra um aviso em **Filas** para os já aceites. Corrija os horários para retomar o envio.

- Os envios usam a lista de **Bloqueados** da conta. Os antigos registos de autorização ou revogação deixaram de ter efeito.
- No relatório de um envio assíncrono, escolha **Pausar**, **Retomar** ou **Cancelar envio**. As mensagens já submetidas podem chegar. Por omissão, é possível reenviar a mesma mensagem ao mesmo destinatário. Ative **Alertar antes de envio repetido** em **Limites de envio** para mostrar um modal de confirmação antes de um envio repetido recente; o operador pode cancelar ou confirmar o envio.
- **Suspender envios** interrompe os destinos pendentes de toda a conta, incluindo agendamentos. O serviço também suspende os envios quando recebe sinais de restrição. Aguarde o fim do bloqueio indicado pelo WhatsApp e escolha **Verificar e retomar**. Os envios interrompidos permanecem no histórico e não são repetidos.

Nenhum intervalo garante que a conta ficará livre de restrições. Os [responsáveis pelo Baileys](https://github.com/WhiskeySockets/Baileys#disclaimer) desaconselham envios automáticos ou em massa. Obtenha consentimento e respeite pedidos de remoção, conforme a [política do WhatsApp Business](https://business.whatsapp.com/policy). Consulte os [controlos da API](docs/api-rest.md#controlos-de-envio).

### Falhas e limites

Os erros seguem o formato `{"error":"…"}`. Por minuto e por IP, há 600 pedidos gerais, 15 consultas de grupos, 10 pedidos de envio partilhados entre rotas, 30 operações administrativas (criar, editar e excluir) e 5 desconexões. Pedidos inválidos contam para a quota do IP. A conta admite até 30 novos pedidos de envio por minuto entre todos os IPs.

Para verificar a sessão, envie o `sessionId` de `GET /api/status` no cabeçalho `X-WhatsApp-Session`. Para enviar a um canal, inclua no corpo a `version` da lista revista. Para uma seleção com vários canais, pode incluir as versões de cada canal em `channelVersions` na prévia. O painel também valida as permissões dos grupos incluídos nos canais. A API REST aceita pedidos sem estes campos por compatibilidade. Uma divergência devolve HTTP 409.

Envie uma `Idempotency-Key` por operação. Se perder a resposta, consulte `GET /api/messages/receipt` com essa chave. O recibo mantém-se durante 24 horas por omissão e enquanto houver tarefas ou submissões em curso. Um 404 exige verificação manual. O envio síncrono tem um prazo de 20 segundos. Para acompanhar um envio em segundo plano, [consulte o exemplo assíncrono](docs/api-rest.md#envio-assíncrono-e-idempotência).

A fila comum alterna envios diretos e lotes. A capacidade técnica inicial é de 1000 destinos únicos por lote e 1000 pendentes por conta na execução local. As quotas de destinatários também se aplicam a cada lote completo. Os [limites configuráveis](docs/sistema.md#configuração) são parâmetros de engenharia. O WhatsApp pode aplicar outras restrições ou bloquear a conta.

| HTTP | Significado |
| --- | --- |
| 400, 413, 415 | Dados inválidos, corpo acima do [limite da rota](docs/api-rest.md#submeter-uma-mensagem), imagem acima de 5 MiB ou conteúdo incompatível |
| 401 | Token ausente ou inválido |
| 403 | Grupo inacessível ou sem permissão de envio |
| 404 | Número sem registo, canal, envio ou rota inexistente |
| 409 | Conflito de chave, versão, conta ou envio ativo |
| 429 | Quota ou capacidade excedida. Consulte `Retry-After` |
| 500 | Erro interno inesperado; os detalhes ficam registados no servidor sem serem expostos ao cliente |
| 502, 503 | Falha externa ou indisponibilidade da ligação, circuito ou armazenamento |
| 504 | Prazo esgotado. Verifique o histórico antes de repetir |

## Desenvolvimento e validação

- `npm run dev` executa o TypeScript com recarregamento automático.
- `npm test` compila e executa testes com Fastify, sockets simulados e SQLite temporário. Os testes não contactam destinatários.
- `npm run test:load` usa Fastify com pedidos simulados, SQLite temporário em disco e WhatsApp simulado. Mede o p95 de admissão de 100 pedidos e testa uma rajada de 1.000, duas instâncias, encerramento abrupto, expiração e indisponibilidade. O ensaio continuado acompanha a memória, as operações pendentes e a drenagem de 40 rondas de 75 envios. Para prolongá-lo, execute `LOAD_ROUNDS=300 npm run test:load` em Bash. Os ensaios de carga usam quotas próprias.
- Instale o Chromium com `npx playwright install chromium`. Execute `npm run test:panel` para o painel e `npm run test:chat` para Conversas. Ambos usam um servidor local isolado e simulam o WhatsApp em janelas de computador e telemóvel.
- Para validar com uma conta de teste, leia o QR, consulte os grupos, reinicie o mesmo serviço e confirme que volta a ligar sem novo QR. Envie uma mensagem individual e outra para um grupo com autorização prévia. Confirme a receção nos dispositivos de teste. Por fim, desconecte a conta e verifique se aparece um novo QR.
