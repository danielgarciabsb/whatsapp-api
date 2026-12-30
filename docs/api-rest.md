# API REST do WhatsApp

[Início](../README.md) · [Guia do sistema](sistema.md) · [OpenAPI 3.0.3](openapi.json) · [Swagger local](http://localhost:3000/docs#swagger)

A API gere uma conta WhatsApp por instância. Para enviar a uma pessoa ou grupo, use `POST /api/messages/send`. Para enviar a uma lista reutilizável e consultar resultados individuais, crie um canal. Um canal é uma lista local de destinatários. Cada destinatário recebe a mensagem na sua própria conversa ou grupo.

## Primeiro pedido

O endereço local por omissão é `http://127.0.0.1:3000`. Use `X-API-Key: <API_TOKEN>` nas operações REST autenticadas, incluindo a leitura do histórico, a exclusão e a desconexão. Mantenha o token fora dos URLs.

O painel consulta `GET /auth/methods` e cria a sessão em `POST /auth/session`. Com Basic Auth ativo, as páginas pedem a autenticação nativa do navegador, e o pedido de sessão inclui uma confirmação temporária de uso único dessa autenticação. Se for escolhida Chave de API, o pedido inclui `X-API-Key`. O painel usa `Authorization: Panel` nos pedidos autenticados, incluindo multimédia, SSE e Swagger. As credenciais de entrega do webhook são aplicadas nos pedidos enviados ao recetor. [Guia de acesso ao painel](sistema.md#acesso-ao-painel)

Execute este bloco em Bash na raiz do projeto com o serviço iniciado e o ficheiro local de confiança gerado por `npm run setup`. A função passa o cabeçalho ao curl pela entrada padrão. Os exemplos seguintes usam a mesma sessão de terminal.

```bash
source .env
base="http://127.0.0.1:${PORT:-3000}"
wa_api() {
  printf 'X-API-Key: %s\n' "$API_TOKEN" |
    curl --silent --show-error --fail-with-body --header @- "$@"
}
wa_api "$base/api/status"
```

```json
{"status":"connected","paired":true,"qrAvailable":false,"sessionId":"efa0fce8-df45-4e16-b90d-4c439511099d"}
```

Guarde o `sessionId` ao escolher os destinatários. Envie esse valor no cabeçalho opcional `X-WhatsApp-Session` nas consultas e nos envios da conta. O identificador é opaco, mantém-se numa reconexão transitória e muda ao trocar de conta ou associar novamente o dispositivo. Pode ser `null` quando não há sessão ativa. Se o servidor responder com HTTP 409 e `X-Session-Changed: 1`, descarte os dados da sessão anterior e volte a escolher os destinatários.

Para importar no Postman, selecione [openapi.json](openapi.json), defina o endereço base da instância e configure API Key com o nome `X-API-Key`, o valor de `API_TOKEN` e o envio no cabeçalho. A cópia no projeto reflete a versão documentada. Para obter a especificação da instância em execução, use `wa_api "$base/docs/json"`. O Swagger em `/docs#swagger` executa pedidos reais.

Nos campos de texto Unicode, o `pattern` do OpenAPI permite uma verificação preliminar em ferramentas sem suporte para propriedades Unicode. A extensão `x-pattern-unicode` contém a expressão completa usada pelo servidor com a opção `u` do JavaScript. Por exemplo, uma mensagem composta apenas por caracteres invisíveis será recusada pelo servidor.

## Operações

Todos os caminhos são relativos ao endereço base. O código indicado é o da resposta de sucesso. As operações de contactos, grupos, mensagens, canais e placeholders exigem `status: connected`.

| Método | Caminho | HTTP | Resultado |
| --- | --- | --- | --- |
| GET | `/api/status` | 200 | Estado da ligação, associação e disponibilidade do QR |
| GET | `/api/qrcode` | 200 | Imagem PNG em data URL ou valor nulo |
| GET | `/api/blocks` | 200 | Listar os bloqueios da conta |
| PUT | `/api/blocks` | 200 | Bloquear ou desbloquear um destinatário |
| PUT | `/api/blocks/batch` | 200 | Bloquear ou desbloquear vários destinatários de uma vez |
| GET | `/api/favorites` | 200 | Lista de pares `type` e `id` da conta ligada |
| PUT | `/api/favorites` | 200 | Definir o estado de favorito e devolver o estado gravado |
| GET | `/api/contacts` | 200 | Contactos sincronizados com nome e número |
| GET | `/api/groups` | 200 | Grupos com permissão de envio indicada por `canSend` |
| GET | `/api/templates` | 200 | Lista de mensagens predefinidas da conta |
| POST | `/api/templates` | 201 | Mensagem predefinida criada |
| GET, PUT, DELETE | `/api/templates/{id}` | 200 | Consultar, alterar ou excluir o modelo |
| POST | `/api/templates/{id}/duplicate` | 201 | Duplicar uma mensagem predefinida |
| GET | `/api/placeholders` | 200 | Catálogo de campos automáticos e personalizados |
| POST | `/api/placeholders` | 201 | Placeholder personalizado criado |
| GET, PUT, DELETE | `/api/placeholders/{id}` | 200 | Consultar, alterar ou excluir o placeholder personalizado |
| POST | `/api/messages/preview` | 200 | Pré-visualização sem envio |
| GET | `/api/messages/receipt` | 200 | Recibo da conta pela `Idempotency-Key` obrigatória |
| POST | `/api/messages/send` | 202 | Identificador da mensagem submetida |
| POST | `/api/messages/async` | 202 | Recibo com `sendId`, `status` e `total` |
| GET | `/api/messages/async/{sendId}` | 200 | Estado, resultado e datas de um envio direto |
| GET | `/api/queue` | 200 | Ocupação, capacidade e estado da fila e do circuito |
| GET | `/metrics` | 200 | Métricas Prometheus em texto |
| GET | `/health/live` | 200 | Processo operacional, sem token |
| GET | `/health/ready` | 200 | Servidor inicializado com as bases SQLite da fila, da sessão e das conversas graváveis, sem token |
| POST | `/api/messages/batch/preview` | 200 | Destinos únicos e versão da seleção |
| POST | `/api/messages/batch` | 202 | Enfileira o envio aos destinos revistos |
| GET | `/api/messages/batch/{sendId}` | 200 | Progresso e resultado por destino |
| GET | `/api/channels` | 200 | Resumos dos canais da conta, por atualização mais recente |
| POST | `/api/channels` | 201 | Canal criado com a lista de destinatários |
| GET | `/api/channels/{id}` | 200 | Canal com destinatários |
| PUT | `/api/channels/{id}` | 200 | Canal após substituição do nome e da lista |
| DELETE | `/api/channels/{id}` | 200 | Confirmação de exclusão do canal e histórico |
| POST | `/api/channels/{id}/send` | 202 | Envio aceite para processamento |
| GET | `/api/channels/{id}/sends` | 200 | Histórico do mais recente para o mais antigo |
| GET | `/api/channels/{id}/sends/{sendId}` | 200 | Envio com resultados por destinatário |
| GET | `/api/history` | 200 | Envios de pessoas, grupos e canais da conta ligada |
| GET | `/api/history/summary` | 200 | Resultados no período, agendamentos pendentes e progresso da conta ligada |
| GET | `/api/history/availability` | 200 | Indica em `canClear` se a conta tem registos que podem ser excluídos |
| GET | `/api/history/{sendId}/schedule` | 200 | Abrir o conteúdo e a revisão de um agendamento pendente |
| PUT | `/api/history/{sendId}/schedule` | 200 | Atualizar o agendamento sem alterar o ID ou os destinatários |
| GET | `/api/history/{sendId}/images/{position}` | 200 | Imagem do cache de reenvio em data URL |
| DELETE | `/api/history` | 200 | Excluir todos os registos terminados da conta ligada |
| DELETE | `/api/history/{sendId}` | 200 | Cancelar um agendamento pendente ou excluir um registo terminado e os seus resultados locais |
| POST | `/api/logout` | 200 | Resultado do pedido de desconexão remota |

Use `?q=texto` em `GET /api/contacts`, `GET /api/groups` e `GET /api/channels` para pesquisar por nome, número ou identificador. A pesquisa ignora acentos e aceita números formatados. Nos contactos, pode pesquisar o prefixo internacional com `+` ou `00`.

## Conversas

As operações de Conversas exigem a chave de API e aceitam o cabeçalho `X-WhatsApp-Session`, obrigatório para alterar a fila do webhook. Use o `sessionId` devolvido por `GET /api/chat/status` para confirmar a conta. Se receber HTTP 409 com `X-Session-Changed: 1`, volte a consultar o estado antes de repetir a operação. Use os identificadores `jid` e `id` devolvidos pela API e codifique-os quando os inserir no URL.

| Método | Caminho | HTTP | Resultado |
| --- | --- | --- | --- |
| GET | `/api/chat/status` | 200 | Ligação e estado da importação do histórico |
| POST | `/api/chat/activate` | 200 | Ativa a importação e pode reconectar a conta na primeira chamada |
| GET | `/api/chat/webhook` | 200 | Consulta a configuração do webhook, a fila e a última tentativa |
| PUT | `/api/chat/webhook` | 200 | Guarda o estado, o URL e as credenciais e cabeçalhos do webhook da conta |
| GET | `/api/chat/webhook/queue` | 200 | Lista as entregas pendentes da conta, com paginação |
| DELETE | `/api/chat/webhook/queue` | 200 | Limpa a fila da conta, incluindo pedidos em curso |
| DELETE | `/api/chat/webhook/queue/{id}` | 200 | Cancela uma entrega pendente |
| PUT | `/api/chat/webhook/queue/{id}/retry` | 200 | Antecipa a próxima tentativa de uma entrega |
| GET | `/api/chat/conversations` | 200 | Lista de conversas ativas e arquivadas, com pesquisa opcional por `q` e idioma do nome genérico de grupo em `locale` |
| POST | `/api/chat/conversations` | 201 | Cria ou abre a conversa de `to`, um número internacional sem `+` ou um ID de grupo |
| POST | `/api/chat/conversations/{jid}/open` | 200 | Abre uma conversa individual a partir de um perfil, da lista de membros ou de uma menção |
| GET | `/api/chat/conversations/{jid}/messages` | 200 | Histórico com paginação por cursor e filtros opcionais |
| POST | `/api/chat/conversations/{jid}/messages` | 201 | Envia texto ou imagem com citação opcional |
| GET | `/api/chat/conversations/{jid}/messages/{id}/receipts` | 200 | Estado e recibos disponíveis de entrega, leitura e reprodução |
| POST | `/api/chat/conversations/{jid}/messages/{id}/actions` | 200 | Reage, marca como favorita, encaminha ou apaga uma mensagem |
| POST | `/api/chat/conversations/{jid}/read` | 200 | Marca até 500 mensagens como lidas e devolve `read` e `unread` |
| PUT | `/api/chat/conversations/{jid}/archive` | 200 | Define o estado de arquivo com o booleano `archived` |
| DELETE | `/api/chat/conversations/{jid}` | 200 | Apaga a conversa e os dados locais associados, preservando a conversa no WhatsApp |
| GET | `/api/chat/conversations/{jid}/block` | 200 | Consulta o bloqueio de um contacto no WhatsApp |
| PUT | `/api/chat/conversations/{jid}/block` | 200 | Define o bloqueio com o booleano `blocked` |
| GET | `/api/chat/conversations/{jid}/profile` | 200 | Perfil e, para grupos, membros quando disponíveis |
| GET | `/api/chat/conversations/{jid}/avatar` | 200 | Foto em JPEG, PNG ou WebP. Use `size=full` para o tamanho completo |
| POST | `/api/chat/conversations/{jid}/presence` | 204 | Subscreve os eventos de presença de uma conversa |
| POST | `/api/chat/conversations/{jid}/typing` | 200 | Indica o início ou fim da digitação com o booleano `typing` |
| GET | `/api/chat/media` | 200 | Bytes do ficheiro identificado por `jid` e `id`. Use `thumbnail=1` para uma miniatura JPEG de uma imagem |
| GET | `/api/chat/events` | 200 | Fluxo SSE de eventos em tempo real |

Se a conta ligada ainda não tiver mensagens locais após a limpeza do armazenamento, a aplicação pede ao telemóvel até 100 conversas recentes com até 10 mensagens por conversa. Pode repetir o pedido com `POST /api/chat/activate` após 30 segundos. O campo `already` refere-se à ativação do histórico. A disponibilidade das conversas depende da resposta do telemóvel. A exclusão manual de conversas impede a recuperação automática.

O histórico devolve as 50 mensagens mais recentes por omissão, da mais antiga para a mais recente dentro de cada página. Pode indicar `limit` entre 1 e 100 e `filter=photos`, `files` ou `favorites`. Passe o valor de `next` em `before` para pedir uma página mais antiga, com o mesmo filtro. Quando `next` for nulo, chegou ao fim.

Para consultar ou abrir o perfil de uma menção, envie `chat` com o JID da conversa de origem e `message` com o ID da mensagem que contém a menção. Para consultar o avatar ou abrir a conversa de um membro pela lista do grupo, envie `group` com o JID do grupo. O servidor verifica se o contacto ainda pertence ao grupo.

### Enviar ou reenviar a partir de uma conversa

Envie `text` e `key` para escrever numa conversa. Para citar, use `replyTo` com o ID de uma mensagem disponível nessa conversa. Uma nova submissão com uma citação indisponível devolve HTTP 404 e `submission=not_submitted`. Repetir a chave e o conteúdo de um envio ainda disponível no histórico devolve o resultado guardado, mesmo após apagar a mensagem citada. Para enviar uma imagem JPEG, PNG ou WebP de até 5 MiB e 25 megapíxeis, envie-a em `image` como data URL e use `text` para a legenda opcional. O HTTP 201 devolve a mensagem com o ID registado. Consulte os recibos para acompanhar a entrega e a leitura.

Para copiar uma mensagem do histórico como novo envio, reutilize o `text` devolvido por `GET /api/chat/conversations/{jid}/messages`. Se for uma imagem, descarregue o ficheiro por `GET /api/chat/media` e converta os bytes numa data URL usando o tipo MIME da resposta. Para encaminhar outros tipos de multimédia, use a ação `forward` quando `canForward` for verdadeiro.

```bash
# JID e ID de exemplo. Substitua-os pelos valores devolvidos pelo histórico.
conversation="$base/api/chat/conversations/351912345678%40s.whatsapp.net"
wa_api "$conversation/messages" --json \
  '{"text":"Segue novamente a confirmação.","replyTo":"mensagem-01","key":"reenvio-exemplo-01"}'
```

Uma nova mensagem ou um novo encaminhamento exige uma nova `key`, única por conta. Ao repetir o mesmo pedido devido a falha de ligação, mantenha a chave, o destino e os dados originais. Uma chave associada a outro pedido devolve 409. Se a submissão ficar incerta, consulte o histórico da conversa antes de tentar enviar de novo.

### Encaminhar ou apagar várias mensagens

Envie um pedido de ação por mensagem selecionada. Cada encaminhamento tem uma chave própria para a combinação de mensagem de origem e destino. Guarde as chaves até confirmar o resultado para poder repetir as tentativas pendentes. Se um pedido falhar, os pedidos já concluídos continuam aplicados.

```bash
# Encaminhar duas mensagens para o mesmo destino
for id in mensagem-01 mensagem-02; do
  wa_api "$conversation/messages/$id/actions" --json \
    "{\"action\":\"forward\",\"to\":\"351900000000@s.whatsapp.net\",\"key\":\"enc-exemplo-01-$id\"}" || break
done

# Apagar duas mensagens só para a conta atual
for id in mensagem-03 mensagem-04; do
  wa_api "$conversation/messages/$id/actions" --json '{"action":"delete","scope":"me"}' || break
done
```

Confirme `canForward` antes de encaminhar e `canModify` antes de apagar. Use `scope: "everyone"` apenas quando `canDeleteForEveryone` for verdadeiro. A ação `{"action":"react","text":"👍"}` define uma reação e o texto vazio remove-a. Use `{"action":"star","starred":true}` para marcar a mensagem como favorita e `starred: false` para retirar a marca.

Fotos, vídeos e mensagens de voz de visualização única podem ser abertos uma vez em Conversas quando o WhatsApp entrega o ficheiro a este dispositivo. O histórico e o webhook mostram os dados da ocorrência e omitem a legenda, o tipo MIME e o nome. Se o WhatsApp entregar apenas o aviso, o histórico apresenta `mediaStatus: "view_once_unavailable"` e `GET /api/chat/media` devolve 404. Após a abertura, o estado passa a `view_once_opened` e os pedidos seguintes de multimédia devolvem 404.

### Eventos em tempo real

`GET /api/chat/events` mantém a ligação aberta com `Content-Type: text/event-stream`. Cada evento chega numa linha `data: <JSON>`, seguida de uma linha em branco, e contém `type`. As linhas iniciadas por `:` são comentários de ligação ou manutenção.

```bash
printf 'X-API-Key: %s\n' "$API_TOKEN" |
  curl -N --silent --show-error --fail-with-body --header @- "$base/api/chat/events"
```

Para receber presença, chame `POST /api/chat/conversations/{jid}/presence` com o fluxo aberto. Após reconectar, consulte novamente `GET /api/chat/status` e `GET /api/chat/conversations`. Se houver uma conversa aberta, atualize as suas mensagens via REST e volte a subscrever a presença. O fluxo não repete eventos perdidos.

### Webhook de mensagens recebidas

O [guia do webhook](webhook-whatsapp.md) inclui um recetor Python, um teste de entrega e o download de multimédia a partir do evento.

O webhook está desativado por omissão e é configurado por conta em **Configurações → Conversas** ou com `PUT /api/chat/webhook`. Envie `enabled` e o URL completo, incluindo o caminho e os parâmetros fixos.

```json
{
  "enabled": true,
  "url": "https://integracao.example.com/webhooks/whatsapp?origem=chat"
}
```

`GET` e `PUT` devolvem `enabled`, `url`, o número de entregas pendentes em `pending` e `lastAttempt` (`null` até à primeira tentativa). A última tentativa tem `at` em milissegundos Unix, `result` (`delivered` ou `failed`), o código HTTP em `status` quando disponível e `error` (`network`, `timeout`, `destination` ou `credentials`) para falhas sem resposta HTTP. Os campos indisponíveis são `null`. O URL aceita HTTPS público por omissão. O administrador pode autorizar origens específicas para HTTP e destinos internos. Consulte a [configuração do servidor](sistema.md#configuração).

Inclua `delivery` no `PUT` para configurar `enabledTypes`, `credentials` e `headers`. Os tipos disponíveis para `enabledTypes` são `apiKey` e `basic`. Cada credencial tem `type` e `enabled`. API Key usa `name` e `value`. Basic usa `username` e `value` para a palavra-passe. Cada cabeçalho personalizado tem `name`, `enabled` e `value`.

As respostas incluem apenas os metadados em `delivery` quando configurado. Use o `id` devolvido para editar uma entrada e omita-o para criar uma. Omitir `delivery` preserva a configuração. Quando presente, as listas substituem as anteriores. Omitir um valor de uma entrada existente preserva esse valor, e retirar a entrada elimina-a. Ao mudar a origem do URL, forneça novos valores para todas as entradas que conservar, incluindo as desativadas.

O servidor envia um `POST` com `Content-Type: application/json` por nova mensagem recebida numa conversa individual ou de grupo, incluindo mensagens entregues após reconexão. Apenas mensagens novas do fluxo normal entram na fila. O envio continua em segundo plano com o painel fechado.

```json
{
  "type": "chat.message.received",
  "id": "59fdbaf5-5efe-4e42-9ba9-661dd2bd0499",
  "message": {
    "id": "mensagem-exemplo-1",
    "chatJid": "120363012345678901@g.us",
    "sender": "351912345678@s.whatsapp.net",
    "timestamp": 1780000000000,
    "type": "document",
    "text": "Relatório da equipa",
    "mediaMime": "application/pdf",
    "mediaName": "relatorio.pdf"
  }
}
```

`timestamp` está em milissegundos Unix. `text` contém o texto ou a legenda quando disponível, ou uma cadeia vazia. `sender`, `mediaMime` e `mediaName` podem ser `null`. Os anexos seguem como metadados. O cabeçalho `Idempotency-Key` é igual ao `id` do evento. Use-o no recetor para reconhecer novas tentativas do mesmo evento.

Uma resposta `2xx` conclui a entrega. Falhas de rede, timeouts e respostas `408`, `429` e `5xx` são repetidas com espera crescente até 24 horas após a entrada na fila. A fila retoma após reinício. O servidor valida o destino em cada tentativa e recusa redirecionamentos. Se um valor ativo estiver indisponível, a tentativa termina com `credentials` sem fazer o POST. Alterar as credenciais ou os cabeçalhos cancela os pedidos em curso, e as entregas pendentes usam a nova configuração com o mesmo ID. Desativar o webhook ou alterar o URL cancela as entregas pendentes. Se um pedido já tiver chegado ao recetor, pode ainda ser processado pelo recetor.

Para limpar o URL e remover as suas credenciais e cabeçalhos, envie `enabled: false`, `url: ""` e, se existirem entradas guardadas, `delivery: { "enabledTypes": [], "credentials": [], "headers": [] }`.

### Fila do webhook

`GET /api/chat/webhook/queue` devolve `total`, `items` e `next`. O limite por página é de 50 por omissão e 100 no máximo. A ordem vai da entrega mais antiga à mais recente, por expiração e ID do evento. Envie o cursor `next` em `after` para avançar. A última página devolve `next: null`.

Cada entrada contém `id`, `messageType`, `state` (`ready`, `waiting` ou `in_flight`), `attempts`, `nextAttemptAt` e `lastError`. O horário usa milissegundos Unix e é `null` enquanto a entrega está em curso. O último erro contém o código HTTP em `status` ou a categoria da falha em `error` e é `null` enquanto não houver uma falha registada. A fila devolve apenas metadados das entregas válidas.

As alterações exigem `X-WhatsApp-Session`. Cancelar uma entrega ou limpar a fila devolve `{ "cancelled": 1 }`, com o número efetivo de entregas canceladas. A limpeza permite que novas mensagens entrem na fila. O recetor ainda pode processar um pedido que já recebeu.

Antecipar uma tentativa devolve `nextAttemptAt` e mantém o cabeçalho `Idempotency-Key`, a validade e o limite de concorrência. Uma entrega já concluída, expirada ou de outra conta devolve HTTP 404. Uma tentativa já elegível ou em curso devolve HTTP 409 ao tentar antecipá-la.

## Favoritos

Os favoritos ficam em SQLite, separados por conta WhatsApp. Use `person` com o número internacional sem `+`, `group` com o identificador terminado em `@g.us` ou `channel` com o UUID de um canal da conta. Excluir o canal remove também o favorito.

```bash
wa_api "$base/api/favorites" -X PUT -H 'Content-Type: application/json' \
  -d '{"type":"person","id":"351912345678","favorite":true}'
wa_api "$base/api/favorites"
```

Envie `favorite: false` para remover. Repetir o pedido mantém o mesmo estado. Ambos os pedidos aceitam o cabeçalho `X-WhatsApp-Session` para rejeitar uma sessão desatualizada com HTTP 409. Marcar um grupo como favorito mantém as permissões de envio existentes.

## Bloqueios de destinatários

Os bloqueios são locais à aplicação e pertencem à conta WhatsApp ligada. Mantêm-se após reiniciar, desconectar ou limpar o histórico. A lista nativa do WhatsApp e os favoritos são independentes. Ambos os pedidos exigem autenticação e aceitam `X-WhatsApp-Session`.

```bash
wa_api "$base/api/blocks" -X PUT -H 'Content-Type: application/json' \
  -d '{"type":"person","id":"351912345678","blocked":true}'
wa_api "$base/api/blocks"
```

Use `person` com 8 a 15 algarismos internacionais sem `+`, mesmo fora dos contactos, `group` com o ID terminado em `@g.us` ou `channel` com o UUID de um canal da conta. O PUT devolve os três campos enviados. Repetir o bloqueio preserva a data original. Use `"blocked":false` para desbloquear. Excluir um canal remove o respetivo bloqueio.

Para alterar vários destinatários numa única transação, envie `PUT /api/blocks/batch` com uma lista de pares distintos e o estado pretendido para todos. O pedido aceita até 1 MiB e devolve, por exemplo, `{"blocked":true,"total":2}`. Se um destino for inválido, a operação não altera nenhum bloqueio.

```json
{"blocked":true,"recipients":[{"type":"person","id":"351912345678"},{"type":"group","id":"120363012345678901@g.us"}]}
```

O GET devolve uma lista por ordem decrescente de data. O nome disponível na altura do bloqueio pode ser `null`. Nesse caso, use o identificador.

```json
[{"type":"person","id":"351912345678","name":"João Silva","blockedAt":"2026-12-25T10:00:00.000Z"}]
```

Por predefinição, se uma pessoa ou grupo de um canal estiver bloqueado, a prévia e o envio de toda a seleção devolvem HTTP 409 antes de criar tarefas ou consumir quota. Com `partialChannelSend: true`, os membros bloqueados são excluídos. A prévia de seleção múltipla indica em `skipped` quantos membros bloqueados distintos foram excluídos. Nas seleções múltiplas, os destinos bloqueados escolhidos individualmente continuam a ser excluídos. Bloquear um canal mantém os membros disponíveis individualmente. Um destino direto bloqueado ou uma lista sem destinos disponíveis por bloqueio devolve HTTP 409. Os destinos excluídos não consomem quota.

```json
{"error":"O destinatário João Silva (+351912345678) foi bloqueado.","errorKey":"recipientBlocked","submission":"not_submitted"}
```

O bloqueio mantém os agendamentos futuros em `pending`, mesmo em pausa. A fila verifica o bloqueio quando tenta enviar. Desbloquear a tempo permite o envio. Se o bloqueio persistir, a fila impede o envio aos restantes membros do canal afetado, salvo se `partialChannelSend` estiver ativo. Nos restantes envios, apenas os destinos afetados ainda por submeter passam imediatamente a `failed`. Consulte o histórico por destino. As submissões já entregues ao WhatsApp não podem ser retiradas. O desbloqueio permite novos envios sujeitos às verificações habituais. Não recupera falhas nem altera recibos anteriores.

## Mensagens predefinidas e placeholders

A biblioteca é local e persiste após desconectar. Cada conta tem os seus próprios modelos e valores. Os pedidos seguintes criam um campo, guardam um modelo e simulam o preenchimento com um contacto de exemplo.

```bash
wa_api "$base/api/placeholders" -H 'Content-Type: application/json' \
  -d '{"name":"empresa","value":"Minha Empresa"}'
wa_api "$base/api/templates" -H 'Content-Type: application/json' \
  -d '{"name":"Boas-vindas","message":"Olá, {primeironome}! — {empresa}"}'
wa_api "$base/api/messages/preview" -H 'Content-Type: application/json' \
  -d '{"message":"Olá, {primeironome}! — {empresa}","timeZone":"Europe/Lisbon"}'
```

```json
{"message":"Olá, João! — Minha Empresa","length":26}
```

- `GET /api/templates?q=boas` pesquisa por nome ou conteúdo. `GET /api/placeholders?q=empresa` devolve `automatic` com nome, descrição e exemplo e `custom` com os registos personalizados filtrados por nome ou valor. Acrescente `filterAutomatic=true` para filtrar também os campos automáticos. A pesquisa aceita nomes com chavetas, como `?q=%7Bempresa%7D`. Omita `q` para obter todos.
- Cada registo guardado inclui `id`, `name`, `createdAt`, `updatedAt`, `revision` e o campo `message` ou `value`. Para duplicar, faça POST em `/api/templates/{id}/duplicate` com `{}` ou indique `name` e, opcionalmente, a `revision` do original. A cópia recebe ID e revisão próprios.
- Para editar, envie os campos de criação e a última `revision` por PUT no caminho do registo. Para excluir, use DELETE com `?revision=…`. A resposta de exclusão é `{"deleted":true}`. Uma revisão desatualizada devolve 409. Volte a consultar o registo antes de editar. Um registo de outra conta devolve 404.
- Indique o nome personalizado sem chavetas. O padrão é `^[a-z][a-z0-9_]*$`. Nomes duplicados e reservados devolvem 409. Enquanto algum modelo utilizar o campo, a API recusa a exclusão ou mudança de nome com 409 e identifica os modelos dependentes. Pode alterar o valor a qualquer momento.
- O valor aceita texto visível com até 4096 pontos de código, quebras de linha, links, formatação e emojis. O servidor insere-o uma única vez por ocorrência. Por exemplo, um valor contendo `{data}` mantém esse texto literalmente.

### Idioma dos campos automáticos

`GET /api/placeholders?locale=en` devolve os 13 nomes automáticos em inglês, com descrições e exemplos. A pesquisa com `filterAutomatic=true` usa esse catálogo. Os registos personalizados mantêm os nomes e valores originais.

Passe `locale` no corpo de `POST /api/messages/preview`, `/api/messages/send`, `/api/messages/async`, `/api/messages/batch` ou `/api/channels/{id}/send`. Aceitam-se `pt-PT` (predefinição), `pt-BR`, `en`, `es`, `fr`, `de`, `it`, `nl`, `zh` (chinês simplificado), `hi` (hindi), `ar` (árabe), `bn` (bengali), `ru` (russo), `id` (indonésio) e `ur` (urdu). Um código não suportado devolve HTTP 400. O idioma determina a apresentação das datas, horas, meses, dias da semana e saudações. O fuso horário é independente.

```json
{"to":"351912345678","message":"{greeting}, {firstname}!","resolvePlaceholders":true,"locale":"en","timeZone":"Europe/Lisbon"}
```

O mesmo modelo aceita nomes de vários idiomas. Com `locale` igual a `es`, às 14h, `{greeting}, {primeironome}!` resulta em `Buenas tardes, João!` para João Silva. O texto livre e os nomes dos contactos não são traduzidos. `{{name}}` produz literalmente `{name}`.

Todos os nomes automáticos estão reservados. Se já existia um campo personalizado `name`, esse valor tem prioridade. Para essa conta, o catálogo inglês disponibiliza o campo automático como `nome`. Pode continuar a editar o valor personalizado. Criar outro conflito ou mudar o nome de um campo para um nome reservado devolve HTTP 409.

As respostas de erro mantêm `error` em português e podem incluir `errorKey` e `params` para tradução no cliente. Por exemplo, um campo desconhecido devolve `"errorKey": "unknownPlaceholders"` com `"params": {"detail":"{missing}"}`. O Swagger técnico continua em português.

### Pré-visualizar e enviar

`POST /api/messages/preview` exige `message` ou `templateId` e aceita `to`, `recipients`, `locale` e `timeZone`. A resposta inclui o texto preenchido e `length` em pontos de código Unicode. Sem `to`, usa João Silva e 351912345678.

Para pré-visualizar um canal ou seleção, passe em `recipients` a lista de destinos distintos devolvida pelo canal ou por `/api/messages/batch/preview`. Indique em `to` o destino cujo texto pretende ler. A prévia verifica os campos de telefone e o comprimento mínimo da mensagem para toda a lista e para `to`. Por exemplo, se houver um grupo e a mensagem incluir `{numero}`, recebe HTTP 400 mesmo ao consultar um contacto. A prévia usa a hora atual e os nomes disponíveis. A verificação definitiva ocorre ao enviar.

Na prévia e nos envios com texto, escolha apenas uma fonte, `message` ou `templateId`. Para usar um modelo, envie o seu `id` em `templateId`. Inclua `templateRevision` com a revisão consultada para receber 409 se o modelo tiver mudado. Para editar apenas esta mensagem, envie o texto alterado em `message`. `POST /api/messages/send`, `POST /api/messages/async`, `POST /api/messages/batch` e `POST /api/channels/{id}/send` aceitam `resolvePlaceholders` (booleano, por omissão `true` com `templateId` e `false` com `message`), `timeZone` (fuso IANA, por omissão `Europe/Lisbon`) e `allowDuplicate` (booleano, por omissão `false`; confirmado apenas quando o alerta de envio repetido está ativo). Sem ativar o preenchimento, todas as chavetas são literais. Exemplo de corpo para uma mensagem individual personalizada.

```json
{"to":"351912345678","message":"Olá, {primeironome}! — {empresa}","resolvePlaceholders":true,"timeZone":"Europe/Lisbon"}
```

| Campos automáticos | Preenchimento |
| --- | --- |
| `{nome}`, `{primeironome}` | Nome completo e primeira palavra. Sem nome, ambos usam o número. Num grupo, ambos usam o nome completo do grupo. |
| `{numero}`, `{numero_formatado}` | Número internacional ou versão formatada, como +351 912 345 678. Incompatíveis com grupos. |
| `{data}`, `{hora}`, `{datahora}` | 23/12/2026, 14:35 e 23/12/2026 14:35 |
| `{dia}`, `{mes}`, `{mesextenso}`, `{ano}`, `{diasemana}` | 23, 12, dezembro, 2026 e quarta-feira |
| `{saudacao}` | Bom dia das 05:00 às 11:59, Boa tarde das 12:00 às 18:59 e Boa noite nas restantes horas |

Com preenchimento ativo, escreva `{{nome}}` para enviar `{nome}`. O servidor recusa antes da admissão campos desconhecidos, fusos inválidos, grupos incompatíveis e texto que já exceda o limite. O erro HTTP 400 identifica os campos ou grupos incompatíveis. A fila guarda o texto original, o idioma, o fuso e os valores personalizados utilizados. Alterações posteriores só afetam novos envios. A data, a hora e a saudação correspondem à submissão de cada destino, mesmo após agendamento ou reinício. Se o nome verificado ou a hora fizerem o texto exceder 4096 pontos de código, esse destino falha e os outros prosseguem.

## Imagens e legendas

Os quatro pedidos POST de envio aceitam `image` para uma imagem ou `images` para uma lista ordenada de **1 a 10 imagens**. Os dois campos são mutuamente exclusivos. Uma lista com um elemento equivale a `image`. A partir de duas imagens, o serviço envia um álbum pela ordem da lista.

| Rota | Destino |
| --- | --- |
| `/api/messages/send` | Pessoa ou grupo em `to`, com resposta síncrona |
| `/api/messages/async` | Pessoa ou grupo em `to` |
| `/api/channels/{id}/send` | Canal, com `version` opcional |
| `/api/messages/batch` | `recipients`, `channelIds` e `version` da seleção revista |

Use Base64 padrão com padding e sem quebras de linha. Inclua o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. O limite por imagem é de **5 MiB (5 242 880 bytes)** antes da codificação e **25 milhões de píxeis**. O servidor verifica o conteúdo e as dimensões com Sharp. O pedido inteiro é recusado com 400 se incluir os dois campos, uma lista vazia ou com mais de 10 elementos, formato incorreto, imagem corrompida ou dimensões excessivas. Tamanho excessivo devolve 413.

Para enviar sem legenda, omita `message` e `templateId` ou indique `message` como cadeia vazia. A legenda opcional em `message` ou `templateId` segue as regras de formatação e preenchimento acima e aparece apenas na primeira imagem. A prévia de texto e os modelos não aceitam imagens.

Este exemplo usa Node.js 22, os ficheiros locais `foto.jpg` e `mapa.png` e um número autorizado. Substitua o número antes de executar.

```bash
node --env-file=.env --input-type=module <<'JS'
import { readFile } from 'node:fs/promises'
const images = [
  'data:image/jpeg;base64,' + await readFile('foto.jpg', 'base64'),
  'data:image/png;base64,' + await readFile('mapa.png', 'base64')
]
const key = crypto.randomUUID()
console.log('Idempotency-Key', key)
const base = 'http://127.0.0.1:' + (process.env.PORT || 3000)
const response = await fetch(base + '/api/messages/async', {
  method: 'POST',
  headers: {
    'X-API-Key': process.env.API_TOKEN,
    'Content-Type': 'application/json',
    'Idempotency-Key': key
  },
  body: JSON.stringify({ to: '351912345678', images, message: 'Olá, *{primeironome}*! 👋', resolvePlaceholders: true })
})
console.log(response.status, await response.json())
JS
```

O álbum conta como um envio por destinatário. O `id` síncrono e o `messageId` de cada resultado bem-sucedido identificam o álbum. O serviço só regista sucesso após submeter todas as imagens. Uma interrupção durante a submissão pode deixar o álbum incompleto. O serviço regista o resultado como incerto e não repete o envio automaticamente. Confira a conversa antes de repetir.

O servidor guarda uma cópia de cada imagem por envio no SQLite para retomar tarefas após reinícios. Elimina os bytes da fila quando termina o último destino ou quando cancela o agendamento. O histórico e os relatórios devolvem `hasImage`, `imageCount` (0 a 10), a legenda original em `message` e a legenda submetida por destino em `submittedMessage`. Sem legenda, os textos são cadeias vazias após a submissão. Os bytes das imagens ficam fora das respostas.

Para permitir **Reenviar** no painel, o servidor mantém também um cache local de imagens em `data/image-cache` (ou `IMAGE_CACHE_DIR`), com no máximo `IMAGE_CACHE_LIMIT` imagens (50 por omissão). As imagens mais antigas são eliminadas primeiro. A lista de histórico expõe apenas os metadados `cachedImages` (`position` e `mimetype`); cada imagem é obtida por `GET /api/history/{sendId}/images/{position}`, que devolve `{"image":"data:image/…;base64,…"}` ou 404 quando já não existe. Excluir um envio, um canal ou o histórico elimina também as imagens em cache associadas. Os bytes continuam fora de `GET /api/history`.

## Controlos de envio

Todas as rotas abaixo usam o token e a conta ligada. Recomenda-se o cabeçalho `X-WhatsApp-Session` para evitar alterações noutra sessão.

| Rota | Utilização |
| --- | --- |
| `GET /api/send-controls` | Consulte `sendWindow`, `intervalEnabled`, `intervalMs`, `hourly`, `daily`, `partialChannelSend`, `duplicateAlert`, `hourlyUsed`, `dailyUsed`, `pending`, `waitMs`, `restricted`, `until`, `scheduleLimit`, `queueCapacity` e `batchLimit`. |
| `PUT /api/send-controls` | Envie pelo menos um campo. Os restantes mantêm o valor guardado. Pode alterar o intervalo, as quotas, a janela semanal, `partialChannelSend` e `duplicateAlert`. Exemplo `{"intervalMs":5000,"hourly":60,"daily":200,"duplicateAlert":true}`. Intervalo de 1000 a 3600000 ms e quotas de 1 a 100000. |
| `PUT /api/send-controls/interval` | `{"intervalEnabled":false}` desativa apenas a pausa entre mensagens. `{"intervalEnabled":true}` repõe o intervalo configurado. A resposta inclui o estado completo dos controlos da conta. |
| `PUT /api/send-controls/hold` | `{"restricted":true}` suspende a conta e interrompe todos os destinos ainda por submeter, incluindo os agendados e pausados. `{"restricted":false}` verifica a conta antes de permitir novos envios. |
| `PUT /api/history/{sendId}/control` | Envie `{"action":"pause"}`, `{"action":"resume"}` ou `{"action":"cancel"}`. A resposta indica quantos destinos mudaram em `changed`. |

Para definir vários horários na conta ou num canal, envie `intervals` em `sendWindow`. O exemplo permite enviar nos dias úteis, com uma pausa das 10:00 às 12:00.

```json
{
  "enabled": true,
  "days": [1, 2, 3, 4, 5],
  "intervals": [
    { "start": "09:00", "end": "10:00" },
    { "start": "12:00", "end": "18:00" }
  ],
  "allDay": false,
  "timeZone": "Europe/Lisbon"
}
```

Use apenas uma representação por janela. Para um único período, pode manter `start` e `end` diretamente em `sendWindow`. A API conserva o formato e ordena `intervals` pela hora de início. Uma lista vazia, formatos misturados, períodos de duração zero na lista, duplicados ou sobreposições devolvem HTTP 400. Os períodos podem tocar-se. A validação considera os dias de abertura, incluindo a passagem de domingo para segunda-feira. Por exemplo, 22:00–02:00 e 01:00–04:00 entram em conflito se selecionar domingo e segunda-feira. Sem abertura comum entre janelas válidas, a admissão e a estimativa devolvem HTTP 409.

A primeira utilização assume os valores de ambiente ou, sem eles, 120000 ms de intervalo, 20 tentativas por hora e 50 em 24 horas. A janela de envio está desativada por omissão. Se a ativar sem alterar o horário, os envios decorrem de segunda a sexta das 09:00 às 18:00 em `Europe/Lisbon`. Os valores guardados pela API ou pelo painel persistem. Em `sendWindow`, `days` usa 1 para segunda-feira e 7 para domingo, `start` é incluído e `end` é excluído; se `end` for anterior a `start`, o período termina no dia seguinte. `allDay` ignora as horas e `enabled: false` desativa a janela. Dias vazios ou repetidos, horas inválidas, `start` igual a `end` fora de `allDay` e fusos desconhecidos são recusados com 400. Cada destinatário ou grupo consome uma tentativa quando a aplicação inicia a submissão, mesmo que a resposta se perca. As janelas móveis cobrem a última hora e as últimas 24 horas. A admissão reserva capacidade para os pendentes, incluindo agendamentos nas janelas relevantes. Um lote que não cabe inteiro é recusado com 429. O serviço volta a verificar as quotas e os bloqueios antes de cada submissão.

As rotas `/api/consents` e o campo `requireConsent` foram removidos. Use `/api/blocks` para gerir os bloqueios da conta. Os registos antigos de autorização e revogação deixaram de ter efeito.

Os relatórios indicam `canControl` e `paused` sem alterar os valores de `status`. A pausa de um envio assíncrono preserva os destinos pendentes. O cancelamento marca esses destinos como `interrupted`. Nenhuma destas ações retira uma mensagem já submetida. A suspensão da conta exige retoma manual mesmo depois da data `until`. Uma retoma da conta nunca recria trabalhos interrompidos.

O alerta de envio repetido (`duplicateAlert`) está desativado por predefinição: o mesmo destino pode receber a mesma mensagem várias vezes sem erro. Quando ativo, um envio igual para o mesmo destino dentro da janela de dez minutos devolve 409 `duplicateSend`, exceto se o pedido incluir `"allowDuplicate": true`. O painel mostra então um modal de confirmação e reenvia apenas se o operador confirmar. Cada confirmação exige um novo `allowDuplicate`; as tentativas seguintes voltam a pedir confirmação.

O intervalo está ativo por predefinição. O estado persiste por conta até nova alteração e não muda ao guardar os restantes limites. Com o intervalo desativado, `/api/send-controls` mantém o valor configurado de `intervalMs`, enquanto `/api/queues` mostra o valor efetivo de zero. A fila, os agendamentos e as previsões aplicam a alteração imediatamente e continuam a respeitar as quotas e os horários. Desativar a pausa aumenta o risco de bloqueio temporário ou permanente do número pelo WhatsApp por suspeita de spam.

O indicador `waitMs` estima a espera até à próxima submissão possível, considerando o intervalo mínimo, as quotas e a janela de envio; `pending` conta destinos não pausados já elegíveis. O editor usa ambos, a hora agendada e o tamanho do lote para estimar a conclusão. Fora da janela, os envios assíncronos permanecem em `waiting` na fila até à próxima abertura sem consumir quota; os envios síncronos recebem `429` com `Retry-After` em segundos e também não consomem quota. Os tempos de rede e a chegada de outros trabalhos podem alterar a previsão. O prazo do envio síncrono mantém-se em 20 segundos.

## Envio assíncrono e idempotência

Para o mesmo destino, o serviço recusa durante dez minutos uma repetição com outra chave, mesmo entre rotas diferentes. Compara o texto original antes da personalização e os bytes de cada imagem pela ordem de envio. Considera também tarefas pendentes próximas da hora pedida. Uma repetição válida com a mesma chave continua a devolver o recibo original.

Use o mesmo corpo de `/api/messages/send` para uma pessoa ou grupo. Gere uma chave por operação e guarde-a até confirmar o resultado.

```bash
chave=$(node -p 'crypto.randomUUID()')
wa_api "$base/api/messages/async" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $chave" -d '{"to":"351912345678","message":"Olá!"}'
```

Uma resposta 202 como `{"sendId":"…","status":"pending","total":1}` confirma a admissão persistente. Consulte `GET /api/messages/async/{sendId}` enquanto o estado for `pending` ou `running`. A resposta contém `sendId`, `recipient`, `status`, `messageId`, `error`, `createdAt` e `finishedAt`. Em `sent`, guarde o identificador do WhatsApp. Em `failed` ou `interrupted`, consulte o erro e confirme a conversa.

O cabeçalho opcional `Idempotency-Key` aceita 1 a 128 caracteres ASCII visíveis sem espaços em todos os envios, incluindo canais e seleções. A chave pertence à conta e vale por 24 horas por omissão. A expiração fica suspensa enquanto existirem tarefas ou submissões externas pendentes. As imagens e a sua ordem, a legenda, a ordem das listas, a versão indicada do canal ou da seleção, o preenchimento e, quando ativo, o idioma e o fuso fazem parte do conteúdo. Omitir `locale` equivale a indicar `pt-PT`. Em envios literais o idioma é ignorado. A API devolve o recibo inicial ou o resultado síncrono guardado, mesmo se o canal tiver sido editado. Outro conteúdo com essa chave devolve 409. Apagar o histórico mantém a proteção da chave até expirar, mas o relatório excluído deixa de estar disponível.

Se perder a resposta, consulte o recibo sem criar outra tarefa. Use o mesmo cabeçalho com a chave original e, se disponível, o `X-WhatsApp-Session` da conta que iniciou o pedido.

```bash
wa_api "$base/api/messages/receipt" -H "Idempotency-Key: $chave"
```

| `status` | Como interpretar o recibo |
| --- | --- |
| `pending` | O pedido síncrono aguarda resultado. Volte a consultar o recibo. |
| `accepted` | A API respondeu 202. Para envios assíncronos, consulte o histórico ou relatório pelo `sendId`. |
| `not_submitted` | A tentativa terminou antes da submissão. Corrija a causa e use outra chave se desejar tentar de novo. |
| `unknown` | O resultado é incerto. Confirme a conversa antes de outro envio. |

O corpo inclui `sendId`, `messageId` (ID do WhatsApp para sucesso síncrono, nulo nos restantes casos) e `code` (código HTTP original ou nulo enquanto pendente). Uma chave ausente ou inválida devolve 400. Um recibo inexistente, de outra conta ou expirado devolve 404. Nesse caso, confirme a conversa e o histórico. Para reler o resultado original de `POST /api/messages/send`, pode incluir `Idempotency-Replay-Only: 1` com a mesma chave e corpo. Sem recibo correspondente, a API recusa o pedido com 409.

O envio síncrono devolve 202 com `{"id":"…"}` e tem um prazo total de 20 segundos. Se expirar antes da submissão, é cancelado. Uma perda de resposta após a submissão pode deixar o resultado incerto. Após uma queda de ligação ou reinício, a fila retoma apenas destinos assíncronos ainda por submeter, na mesma sessão e dentro do prazo de validade. Aos 30 minutos de base somam-se o tempo previsto de espera na fila e as pausas manuais. Desconectar a conta ou mudar de conta cancela os pendentes. Uma submissão sem resultado confirmado fica `interrupted` e exige verificação manual.

## Agendamento

As rotas `POST /api/messages/async`, `POST /api/channels/{id}/send` e `POST /api/messages/batch` aceitam `scheduledAt` com uma data e hora ISO 8601 no futuro. Use `Z` para UTC ou indique o desvio, como em `2030-01-02T09:00:00+01:00`. Sem indicação de fuso, a API interpreta a hora no fuso local do servidor. Para enviar de imediato, omita o campo. Uma cadeia vazia, uma data sem hora ou um dia inexistente devolve 400.

```bash
wa_api "$base/api/messages/async" -H 'Content-Type: application/json' \
  -d '{"to":"351912345678","message":"Lembrete","scheduledAt":"2030-12-25T09:00:00Z"}'
```

Para repetir a mesma mensagem em datas específicas, envie `scheduledAts` nas mesmas três rotas. Indique cada instante uma vez. Uma lista vazia, um instante passado ou inválido, duas horas equivalentes mesmo com desvios diferentes ou a presença simultânea de `scheduledAt` e `scheduledAts` devolvem 400.

```bash
wa_api "$base/api/messages/async" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $chave" \
  -d '{"to":"351912345678","message":"Lembrete","scheduledAts":["2030-12-28T09:00:00Z","2030-12-28T18:00:00Z"]}'
```

A resposta 202 inclui `receipts` por ordem cronológica. Cada elemento contém um `sendId` próprio, `status`, `total` de destinatários e `scheduledAt` em UTC. Os campos de topo identificam a primeira ocorrência. Guarde a chave do conjunto. Se perder a resposta, consulte `GET /api/messages/receipt` ou repita o pedido com a mesma chave e conteúdo. Alterar a ordem da lista mantém o recibo. Alterar os instantes com essa chave devolve 409.

Consulte `GET /api/send-controls` antes de preparar o pedido. O campo `scheduleLimit` indica o limite de envios por operação definido por `SEND_ACCOUNT_PER_MINUTE` (30 por predefinição). O campo `queueCapacity` indica a capacidade total da fila em destinos e `batchLimit` o máximo de destinatários por canal. Com vários destinatários, multiplique a quantidade de horários pelo número de destinos únicos. A quota já utilizada no último minuto e os lugares ocupados na fila podem reduzir a disponibilidade no momento do pedido.

Cada ocorrência conta para o limite de envios por minuto da conta e ocupa uma vaga por destinatário na fila. Se uma falhar na admissão, a transação inteira é revertida. Em caso de aviso de repetição, confirme antes de repetir o pedido com `allowDuplicate: true`. As janelas e quotas aplicam-se à execução de cada envio. Consulte `GET /api/history?status=scheduled&order=scheduled` e use o ID da ocorrência a editar ou cancelar.

Em `GET /api/history?status=scheduled&order=scheduled&scheduleIndex=1`, combine `q` e `mode` com `scheduledFrom` (início inclusivo) e `scheduledUntil` (fim exclusivo). Indique os instantes em ISO 8601 com fuso. O painel usa a meia-noite do dia seguinte como fim do período.

- `scheduleIndex.messages` lista os textos originais distintos e as respetivas contagens em todas as páginas. Envie o campo `key` em `messageKey` para filtrar pelo texto exato. Anexos sem legenda partilham a opção de texto vazio.
- `scheduleIndex.matches` contém os agendamentos que correspondem a todos os filtros, incluindo `messageKey`. O campo `items` continua a fornecer os detalhes de 30 envios por página.
- Para cancelar a seleção, envie `PUT /api/history/cancel-schedules` com `{"schedules":[{"sendId":"…","revision":"…"}]}`, usando apenas os dois campos de cada elemento selecionado em `matches`. O limite do corpo é 1 MiB. A resposta inclui a quantidade em `deleted`. Se alguma revisão estiver desatualizada, o agendamento já não existir ou o envio tiver começado, a API devolve 409 e reverte todo o conjunto. Atualize a lista antes de tentar novamente.

Para editar antes de começar o processamento, consulte `GET /api/history/{sendId}/schedule`. A resposta contém `revision`, `recipients`, `message`, `images` e `scheduledAt`. As imagens vêm da fila em data URLs, mesmo quando já saíram da cache de reenvio.

Envie `PUT /api/history/{sendId}/schedule` com a mesma `revision`, uma data futura em `scheduledAt` e o conteúdo integral desejado. Use os campos de texto, imagens e personalização de `POST /api/messages/async`, omitindo `to`. Inclua todas as imagens a manter, na ordem desejada. Omitir as imagens remove os anexos. Para preservar a personalização original, repita o mesmo texto e omita as opções de personalização. Envie `resolvePlaceholders: true` para atualizar os valores ou `resolvePlaceholders: false` para guardar o texto literal. A resposta confirma o mesmo `sendId` com o horário atualizado. Uma revisão desatualizada ou um envio já iniciado devolve 409. Abrir o editor não suspende o envio.

O recibo devolve `scheduledAt` quando agendado. Enquanto a data não chega, o envio fica `pending` no histórico, com o campo `scheduledAt`. O filtro `status=scheduled` em `GET /api/history` lista os agendamentos pendentes. Para cancelar antes do envio, use `DELETE /api/history/{sendId}?cancel=1`. Se o processamento já começou ou terminou, a API devolve 409 e preserva o histórico. Enquanto a chave de idempotência for válida, repetir o pedido original após o cancelamento devolve o recibo inicial sem recriar o agendamento. Use uma chave nova para agendar novamente. Uma data no passado ou inválida devolve 400. O agendamento persiste entre reinícios e só é cancelado ao desconectar ou mudar de conta.

Num erro síncrono, consulte o campo opcional `submission`. O código HTTP por si só é insuficiente para decidir se é seguro repetir.

- `not_submitted` indica que o envio não chegou à chamada de submissão. Depois de corrigir a causa, inicie uma nova tentativa explícita com outra chave. A chave anterior conserva o erro guardado.
- `unknown` indica que a submissão pode ter ocorrido. Conserve a chave, consulte o histórico e confirme a conversa antes de iniciar outro envio.
- Se o campo faltar ou perder a resposta, consulte o recibo pela chave original antes de decidir se deve iniciar outro envio.

`GET /api/queue` devolve `pending` (inclui trabalho em curso e agendamentos futuros), `scheduled` (destinos com envio marcado para o futuro), `pendingReads` (consultas externas em curso), `blocked` (consultas e submissões ainda ativas após o prazo), `capacity`, `active`, `oldestSeconds`, `state` (`idle`, `processing`, `paused`) e `circuit` (`closed`, `open`, `half_open`). Os agendamentos futuros reservam capacidade. Por si só, deixam a fila em `idle` e só contam para `oldestSeconds` a partir da hora marcada. O campo `active` conta as vagas ocupadas, incluindo submissões cujo prazo expirou e que continuam em curso no Baileys. Nessa situação pode haver trabalho ativo com `pending` igual a zero. Os circuitos de consulta e envio recuperam separadamente. A fila e as métricas continuam acessíveis quando a conta está desligada.

## Ligação e QR Code

- `connecting` indica arranque ou associação em curso. `reconnecting` indica uma nova tentativa automática.
- `paired` indica se há uma identidade associada. Aguarde `connected` para enviar, mesmo que `paired` já seja verdadeiro.
- Se `qrAvailable` for verdadeiro, consulte `GET /api/qrcode`. O campo `qrcode` contém uma string com prefixo `data:image/png;base64,` que pode ser usada como origem de uma imagem. Se o código expirar, peça o atual. Quando não há código, a resposta é `{"qrcode":null}`.
- Se o estado for `disconnected` sem QR, verifique os dispositivos associados e consulte o [diagnóstico do sistema](sistema.md#diagnóstico).

## Pessoas e grupos

```bash
wa_api "$base/api/contacts"
wa_api "$base/api/groups"
```

Exemplo de resposta de contactos, sem o número da própria conta e sem números duplicados.

```json
[{"name":"Ana","phone":"351912345678"}]
```

Exemplo de resposta de grupos. O primeiro permite enviar. O segundo pode exigir permissões de administrador.

```json
[
  {"id":"120363012345678901@g.us","name":"Equipa","canSend":true},
  {"id":"12345-1234567890@g.us","name":"Informações","canSend":false}
]
```

A sincronização de contactos pode ser parcial. É possível enviar para um número válido ausente da lista. A API consulta pessoas e grupos existentes. A criação e edição de listas locais estão disponíveis em **Canais**.

### Submeter uma mensagem

Use `Content-Type: application/json` nos pedidos com corpo. Envie apenas os campos definidos, com os tipos indicados. O limite normal do corpo é de 32 KiB. As rotas de criação e edição de canais, envio ao canal, envio por seleção e prévias de texto, seleção ou duração têm mais 44 bytes por destino permitido em `BATCH_LIMIT`, para acomodar a lista de identificadores. As rotas que aceitam `image` ou `images` descontam essas cadeias Base64 do limite JSON. As operações em lote de bloqueio e de cancelamento de agendamentos têm um limite de 1 MiB.

| Campo | Validação |
| --- | --- |
| `to` | String de 8 a 15 dígitos com indicativo internacional, sem zero inicial, espaços ou sinal de mais. Para grupos, copie o `id` completo terminado em `@g.us`. |
| `image` | Uma [imagem em Base64](#imagens-e-legendas). Incompatível com `images`. |
| `images` | Lista ordenada de 1 a 10 imagens em Base64. Incompatível com `image`. |
| `message` | Legenda opcional com imagens. Até 4096 pontos de código Unicode após preenchimento, com conteúdo visível. Aceita acentos, emojis e quebras de linha. Rejeita NUL, UTF-8 inválido, substitutos UTF-16 isolados e texto composto apenas por caracteres invisíveis. |

**Substitua todos os destinatários dos exemplos por números e grupos autorizados antes de enviar.** A aplicação verifica o registo do número ou as permissões atuais do grupo antes de submeter a mensagem. Se a consulta do WhatsApp devolver apenas identificadores de outros destinatários, a verificação do número falha e a mensagem não é submetida.

```bash
wa_api "$base/api/messages/send" -H 'Content-Type: application/json' \
  -d '{"to":"351912345678","message":"Bom dia!"}'
```

Para um grupo, altere apenas o destino no corpo.

```json
{"to":"120363012345678901@g.us","message":"Bom dia!"}
```

A resposta HTTP 202 contém, por exemplo, `{"id":"MSG-001"}`. O identificador confirma a submissão. A API não fornece recibos de entrega ou leitura e regista o envio em `/api/history`.

## Seleção múltipla

Se os bloqueios alterarem a lista após a prévia, repita a prévia para obter a nova versão.

1. Envie a seleção para `POST /api/messages/batch/preview`. Inclua os dois arrays. Um deles pode estar vazio. Use números e IDs de grupo em `recipients` e IDs de canais da conta ligada em `channelIds`.
2. Confira `recipients` na resposta. Contém a união dos destinos diretos e dos canais, sem repetições. A prévia não envia mensagens.
3. Envie a **seleção original** para `POST /api/messages/batch`, acrescentando `version` da prévia e o conteúdo da mensagem (texto, modelo ou imagens com legenda opcional). Se a lista final mudar, o servidor devolve 409. Reveja a nova lista antes de reenviar.
4. A resposta 202 inclui `sendId`, `total` e `status`. Consulte `GET /api/messages/batch/{sendId}` para acompanhar os mesmos estados e resultados individuais dos envios de canal.

Se já consultou os canais, pode incluir na prévia o objeto `channelVersions`, com o ID de cada canal selecionado como chave e a sua `version` como valor. Se faltar uma versão ou os destinatários tiverem mudado, a prévia devolve 409. Volte a consultar os canais e reveja a seleção. No envio, utilize apenas `recipients`, `channelIds`, a `version` devolvida pela prévia e os campos da mensagem.

Exemplo do corpo da prévia com identificadores ilustrativos.

```json
{
  "recipients": ["351912345678", "120363012345678901@g.us"],
  "channelIds": ["a0ceb162-677e-4521-a974-eaff5e2a1fc0"]
}
```

Um grupo conta como um destino, independentemente dos seus participantes. A deduplicação aplica-se apenas dentro do pedido. A seleção múltipla tem um relatório próprio e preserva as listas originais.

## Canais

### Criar, consultar e editar

`name` é obrigatório e perde os espaços nas extremidades. `recipients` é uma lista de strings únicas, com pelo menos um número ou ID de grupo no formato de `to`. A criação valida o formato. A verificação junto do WhatsApp ocorre durante cada envio.

```bash
wa_api "$base/api/channels" -H 'Content-Type: application/json' \
  -d '{"name":"Equipa","recipients":["351912345678","120363012345678901@g.us"]}'
```

Exemplo de resposta HTTP 201. Guarde o campo `id` para as operações seguintes.

```json
{
  "id":"a0ceb162-677e-4521-a974-eaff5e2a1fc0",
  "name":"Equipa",
  "total":2,
  "revision":"e6b2c6b90721205814c462d4519af8bf596d6095dd1e82c30462f55f0ed689cf",
  "version":"0d24c763963e45f3672ad444e5d8de1469cefe719bc1835b2c5cf4ac72265dbe",
  "createdAt":"2026-01-15T09:00:00.000Z",
  "updatedAt":"2026-01-15T09:00:00.000Z",
  "recipients":["351912345678","120363012345678901@g.us"]
}
```

```bash
canal='SUBSTITUA_PELO_ID_DO_CANAL'
wa_api "$base/api/channels"
wa_api "$base/api/channels/$canal"
```

Na criação e na edição, use um nome Unicode visível sem NUL e entre 1 e `BATCH_LIMIT` destinatários únicos (1000 por omissão). Os canais antigos acima do limite permanecem acessíveis para correção.

O campo opcional `sendWindow` em `POST /api/channels` e `PUT /api/channels/{id}` usa o formato de [Controlos de envio](#controlos-de-envio). Omitir o campo na criação ou enviar `null` faz o canal herdar a janela global. Omiti-lo no PUT preserva o valor anterior. A listagem e o detalhe devolvem o objeto ou `null`. Alterar só o horário conserva a `version` dos destinatários.

```json
{"name":"Equipa","recipients":["351912345678"],"sendWindow":{"enabled":true,"days":[1,2,3,4,5],"start":"10:00","end":"16:00","allDay":false,"timeZone":"Europe/Lisbon"}}
```

Ao guardar novos membros num canal, o sistema inclui-os nos agendamentos futuros que usam esse canal, mesmo em pausa ou numa seleção múltipla. Cada destinatário aparece uma única vez por envio. A hora, a mensagem e os anexos mantêm-se. Remover um membro do canal retira-o de imediato dos envios ainda por recolher que usam esse canal, incluindo agendamentos e envios na fila. Numa seleção múltipla, o destino mantém-se se tiver sido escolhido individualmente ou se ainda pertencer a outro canal escolhido. As submissões já entregues ao WhatsApp não podem ser retiradas. O servidor atualiza os canais de origem de cada destinatário e consulta as janelas atuais antes de cada submissão. Se um novo destino for incompatível com o texto, os horários ou os limites, a alteração do canal e dos agendamentos é revertida. Volte a abrir um agendamento em edição se a lista de destinos mudar. Cada destino, mesmo se também escolhido diretamente, tem de respeitar a janela da conta e as de todos os seus canais selecionados. A migração SQLite reconstrói as origens dos lotes antigos pendentes a partir dos membros disponíveis na atualização. Em lotes guardados antes de o servidor distinguir a seleção individual, só os destinos sem canais de origem podem ser reconhecidos como individuais com segurança.

Para prever o início e a conclusão, envie a seleção original de `/api/messages/batch/preview` para `POST /api/queues/estimate`, com `scheduledAt` ou `scheduledAts` opcional. Para um envio direto, indique `direct: true`, um único destinatário em `recipients` e `channelIds: []`. Para um canal, envie `{"recipients":[],"channelIds":["UUID"]}`. A resposta inclui `nextAt` e `estimatedAt`, a primeira e a última submissão previstas para todo o conjunto. O GET com `total` continua a estimar apenas com a janela global para os novos destinos. Ambas as rotas devolvem `429` quando o conjunto ultrapassa a capacidade configurada da fila.

Sem abertura comum nos próximos 400 dias a partir da data prevista, a estimativa e a admissão devolvem HTTP 409. Se os horários mudarem depois da admissão, `GET /api/queues` assinala `state: "incompatible"` e `estimatedAt: null`. A fila mantém esses destinos em espera sem gastar quota e pode processar os restantes.

Guarde `revision` ao ler o canal. Inclua esse valor no corpo do `PUT` e no parâmetro `?revision=...` do `DELETE`. A revisão inclui o nome, a janela de envio e os destinatários ordenados. Se mudar, a API recusa a operação com HTTP 409. Volte a consultar o canal e reveja as alterações. Para compatibilidade, o servidor aceita pedidos sem revisão e nesse caso não consegue detetar uma edição concorrente.

A listagem devolve um array de resumos sem `recipients`. O detalhe e a resposta de atualização têm o formato da criação. O `PUT` exige o nome e **todos** os destinatários que devem permanecer. A edição conserva o ID e os resultados anteriores.

```bash
wa_api -X PUT "$base/api/channels/$canal" -H 'Content-Type: application/json' \
  -d '{"revision":"SUBSTITUA_PELA_REVISAO","name":"Equipa comercial","recipients":["351912345678","120363012345678901@g.us"]}'
```

### Enviar e acompanhar

Com `partialChannelSend` desativado, um membro bloqueado impede o envio a todo o canal. Quando ativo, só os membros disponíveis entram na fila. O campo opcional `expectedRecipients` permite confirmar a lista filtrada pela ordem do canal. Uma alteração devolve HTTP 409.

A listagem, o detalhe e as respostas de criação e edição incluem `version`. Guarde a versão dos destinatários que reviu. A ordem faz parte da versão. Alterar apenas o nome mantém a versão. O campo é opcional no envio de canal e obrigatório na seleção múltipla. O painel envia sempre a versão e o identificador da sessão.

Substitua os dois valores pelos que guardou ao rever o canal. Se a lista mudar antes da admissão, o servidor devolve HTTP 409 sem agendar o envio. Reveja os destinos antes de tentar novamente.

```bash
wa_api "$base/api/channels/$canal/send" -H 'Content-Type: application/json' \
  -H 'X-WhatsApp-Session: SUBSTITUA_PELA_SESSAO' \
  -d '{"message":"Reunião às 10h.","version":"SUBSTITUA_PELA_VERSAO"}'
```

A resposta HTTP 202 indica que o servidor guardou o conteúdo da mensagem e uma cópia da lista. O campo `name` nos relatórios e no histórico conserva o nome do canal nesse instante. Para envios antigos sem esse dado, apresenta o nome atual.

```json
{"sendId":"3e795c66-dfb3-47b6-9a7a-fbbed457260b","status":"pending","total":2}
```

Use o `sendId` para obter o detalhe. Pode consultar o detalhe a cada dois segundos, como o painel, até receber um estado terminal.

```bash
envio='SUBSTITUA_PELO_SEND_ID'
wa_api "$base/api/channels/$canal/sends"
wa_api "$base/api/channels/$canal/sends/$envio"
```

Exemplo com uma falha parcial. A lista de histórico devolve um array destes objetos sem o campo `results`. As datas usam ISO 8601 em UTC. `finishedAt` é nulo enquanto o envio decorre. `message` pode ser nulo em registos antigos.

```json
{
  "sendId":"3e795c66-dfb3-47b6-9a7a-fbbed457260b",
  "name":"Equipa comercial",
  "status":"completed_with_errors",
  "total":2,
  "message":"Reunião às 10h.",
  "hasImage":false,
  "imageCount":0,
  "createdAt":"2026-01-15T09:05:00.000Z",
  "finishedAt":"2026-01-15T09:05:03.000Z",
  "results":[
    {"recipient":"351912345678","status":"sent","messageId":"MSG-002","error":null},
    {"recipient":"120363012345678901@g.us","status":"failed","messageId":null,"error":"Grupo inacessível."}
  ]
}
```

| Estado do envio | Interpretação para o cliente |
| --- | --- |
| `pending` | Aguarda a sua vez na fila. |
| `running` | Envio sequencial em curso. Conte os resultados `sent` e `failed` para medir o progresso. |
| `completed` | Todas as submissões devolveram um identificador. Termine a consulta periódica. |
| `completed_with_errors` | Pelo menos um destinatário falhou. Consulte `results` antes de tentar novamente. |
| `interrupted` | O processamento parou. Verifique os destinos sem confirmação. Não há retoma automática. |

Cada resultado começa em `pending`. Quando passa a `sent`, consulte `messageId`. Em `failed`, consulte `error`. Um destino `interrupted` ficou sem resultado final confirmado. Uma falha individual permite continuar para o destinatário seguinte.

### Excluir um canal ou desconectar a conta

As chamadas seguintes têm efeito imediato. A API não pede a confirmação que aparece no painel.

- `DELETE /api/channels/{id}` devolve `{"deleted":true}`. Remove o canal, os destinatários e todo o respetivo histórico. Um envio ativo no canal ou numa seleção que o inclua impede a exclusão e devolve 409.
- `POST /api/logout`, sem corpo, elimina a sessão e os contactos locais e inicia uma nova associação. A resposta `{"remoteLogoutRequested":false}` significa que deve verificar o dispositivo no telemóvel. Os canais e relatórios permanecem guardados para a mesma conta.

## Histórico de envios

`GET /api/history/summary` exige `from` (início incluído) e `until` (fim excluído) em ISO 8601 com fuso horário. O painel usa as duas meias-noites locais que delimitam o dia. Por exemplo, para consultar o dia 29 de março de 2026 em Lisboa, que tem 23 horas, use o seguinte pedido.

```bash
wa_api -G "$base/api/history/summary" --data-urlencode "from=2026-03-29T00:00:00Z" --data-urlencode "until=2026-03-30T00:00:00+01:00"
```

```json
{ "sent": 2, "failed": 1, "scheduled": 1, "done": 0, "total": 0, "paused": false }
```

- `sent` e `failed` contam os resultados por destinatário concluídos no período, incluindo envios diretos. `failed` inclui interrupções. Nos lotes antigos sem hora por destinatário, usa-se a conclusão do lote quando disponível.
- `scheduled` conta os agendamentos pendentes de todas as datas, um por envio.
- `done` e `total` contam os destinos já processados e o total dos envios em curso, excluindo os agendamentos ainda por iniciar. `paused` indica se há trabalho por concluir com a fila em pausa.

Os filtros de atividade devolvem o registo completo de cada envio que tenha pelo menos um destino com o resultado pedido. Um lote com resultados mistos pode aparecer em ambos os filtros e ocupar uma única linha em cada um.

`message` conserva o original. `submittedMessage` contém o texto submetido ao WhatsApp em cada destino de `destinations`, nos `results` de canal ou seleção e no próprio registo de envio direto, incluindo `GET /api/messages/async/{sendId}`. É nulo antes da submissão, em falhas anteriores a essa fase e em registos antigos. Verifique também `status`, `messageId` e `error` para distinguir sucesso, falha e resultado incerto. A pesquisa abrange ambos os textos.

`GET /api/history` devolve `items` por data decrescente, em páginas de 30, e `hasMore`. Cada item contém `sendId`, `mode`, `target` (telefone, ID do grupo, ID do canal ou ID do envio múltiplo), `name` quando disponível, `message`, `status`, `total`, `createdAt`, `scheduledAt`, `finishedAt`, `messageId` e `error`. Campos sem valor são nulos. A lista `destinations` indica o número ou ID do grupo (`recipient`), o nome disponível (`name`), o estado (`status`) e o ID da mensagem devolvido pelo WhatsApp (`messageId`, nulo se indisponível) de cada destino. Em seleções múltiplas, `sources` identifica os canais usados por `id` e `name`. Nos restantes envios, a lista fica vazia. `cachedImages` indica as imagens ainda guardadas para reenvio, com `position` e `mimetype`; quando a lista não tem todas as imagens do envio, o painel preenche apenas o texto e avisa que as imagens já foram excluídas. Para um canal, consulte os resultados por destinatário em `/api/channels/{target}/sends/{sendId}`.

| Parâmetro opcional | Valores |
| --- | --- |
| `mode` | `person`, `group`, `channel` ou `batch` |
| `status` | Aceita os estados individuais `pending`, `running`, `sent`, `failed`, `completed`, `completed_with_errors` e `interrupted`. Os filtros agrupados são `scheduled` (agendamentos pendentes), `success` (`sent` e `completed`) e `errors` (`failed` e `completed_with_errors`). |
| `activity` | `sent` ou `failed` para filtrar por resultado no período. Use `processing` sem período para os envios em curso. |
| `from`, `until` | Obrigatórios apenas para `activity=sent` e `activity=failed`, com os mesmos limites do resumo. |
| `q` | Até 256 caracteres para pesquisar texto, nome ou destino. Também aceita o ID do envio, o ID da mensagem no WhatsApp ou o ID de um canal incluído na seleção. |
| `order` | Use `scheduled` com `status=scheduled` para ordenar pela hora agendada mais próxima, antes da paginação. Sem este parâmetro mantém-se a ordem de criação decrescente. |
| `offset` | Número de registos a saltar. Comece em 0 e avance 30 enquanto `hasMore` for verdadeiro. |

```bash
wa_api -G "$base/api/history" --data-urlencode "q=reunião" -d "mode=group" -d "offset=0"
```

`DELETE /api/history` exclui definitivamente os registos locais terminados, os respetivos resultados e as imagens em cache em todas as páginas, independentemente dos filtros. Mantém os canais, as mensagens no WhatsApp, os agendamentos e as submissões em curso. O campo `deleted` indica o número de registos removidos.

Para apagar uma entrada, use `DELETE /api/history/{sendId}` com o identificador do **registo** devolvido pela listagem. O `id` devolvido pelo envio direto é o identificador da mensagem no WhatsApp. A exclusão local devolve `{"deleted":true}`, preserva o canal e não apaga mensagens nas conversas. Para um agendamento ainda pendente, a mesma rota cancela o envio. Envios em curso devolvem HTTP 409. Mesmo depois de um timeout, a exclusão do histórico e dos canais associados continua bloqueada até a submissão externa terminar ou a ligação ser invalidada. Um registo inexistente ou de outra conta devolve 404.

Para reenviar um registo de **Histórico de envios**, recupere o `message` original e reveja o destino de `target`. Leia as imagens disponíveis por `GET /api/history/{sendId}/images/{position}`, na ordem de `position`, e confirme o conteúdo antes de submeter. Se o conjunto já não estiver disponível, confirme se quer enviar apenas o texto. Use a operação de envio correspondente ao destino com uma nova `Idempotency-Key`. Para canais ou seleções múltiplas, faça uma nova pré-visualização e confirme os destinatários e a versão atuais.

## Erros e limites

Os erros HTTP usam um campo `error`. Por exemplo, uma consulta de canais sem ligação devolve HTTP 503.

```json
{"error":"O WhatsApp não está conectado."}
```

| HTTP | Ação recomendada |
| --- | --- |
| 400 | Verifique campos extra, tipos, texto vazio, formato e duplicação de destinatários. |
| 401 | Verifique o valor de `X-API-Key`. |
| 403 | Confirme participação no grupo e autorização de envio. |
| 404 | Verifique a rota, o número, o canal e a associação entre envio, canal e conta. |
| 409 | Verifique suspensões, bloqueios e repetições. Confirme a sessão, a chave e a versão do canal ou da seleção. Aguarde o fim de envios ativos antes de excluir. |
| 413 / 415 | Confirme o limite JSON da rota, os 5 MiB por imagem de envio e o tipo de conteúdo. |
| 429 | Verifique as quotas horária e diária e o tamanho do lote. Para falta de capacidade, `Retry-After` estima a espera em segundos com base na quota, na fila e no intervalo entre submissões. |
| 500 | Erro interno inesperado. Consulte os registos do servidor antes de repetir. |
| 502 | Confirme a submissão antes de repetir um pedido que possa ter chegado ao WhatsApp. |
| 503 | Verifique a ligação, o circuito e a escrita no SQLite. Respeite `Retry-After` quando presente. |
| 504 | Prazo esgotado. Verifique se houve submissão antes de iniciar outro envio. |

Por minuto e por IP, há 600 pedidos gerais, 15 consultas de grupos, 10 pedidos de envio partilhados entre rotas, 30 operações administrativas (criar, editar e excluir) e 5 desconexões. Pedidos inválidos contam para a quota do IP. A conta admite até 30 novos pedidos de envio por minuto entre todos os IPs.

Os limites iniciais são ajustáveis em [Configuração](sistema.md#configuração). O servidor recusa o pedido inteiro quando o lote ultrapassa 1000 destinos únicos, quando a fila excederia 1000 destinos pendentes ou quando o intervalo entre envios impede o início síncrono no prazo. Reduza lotes demasiado grandes antes de repetir.
