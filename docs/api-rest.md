# API REST do WhatsApp

[Início](../README.md) · [Guia do sistema](sistema.md) · [OpenAPI 3.0.3](openapi.json) · [Swagger local](http://localhost:3000/docs#swagger)

A API gere uma conta WhatsApp por instância. Para enviar a uma pessoa ou grupo, use `POST /api/messages/send`. Para enviar a uma lista reutilizável e consultar resultados individuais, crie um canal. Um canal é uma lista local de destinatários. Cada destinatário recebe a mensagem na sua própria conversa ou grupo.

## Primeiro pedido

O endereço local por omissão é `http://127.0.0.1:3000`. Use o cabeçalho `Authorization: Bearer <API_TOKEN>` em todos os pedidos. O token dá acesso a todas as operações, incluindo leitura do histórico de envios, exclusão e desconexão. Nunca o inclua no URL.

Execute este bloco em Bash na raiz do projeto com o serviço iniciado e o ficheiro local de confiança gerado por `npm run setup`. A função passa o cabeçalho ao curl pela entrada padrão. Os exemplos seguintes usam a mesma sessão de terminal.

```bash
source .env
base="http://127.0.0.1:${PORT:-3000}"
wa_api() {
  printf 'Authorization: Bearer %s\n' "$API_TOKEN" |
    curl --silent --show-error --fail-with-body --header @- "$@"
}
wa_api "$base/api/status"
```

```json
{"status":"connected","paired":true,"qrAvailable":false}
```

Para importar no Postman, selecione [openapi.json](openapi.json), defina o endereço base da instância e configure Bearer Token com o valor de `API_TOKEN`. A cópia no projeto reflete a versão documentada. Para obter a especificação da instância em execução, use `wa_api "$base/docs/json"`. O Swagger em `/docs#swagger` executa pedidos reais.

## Operações

Todos os caminhos são relativos ao endereço base. O código indicado é o da resposta de sucesso. As operações de contactos, grupos, mensagens e canais exigem `status: connected`.

| Método | Caminho | HTTP | Resultado |
| --- | --- | --- | --- |
| GET | `/api/status` | 200 | Estado da ligação, associação e disponibilidade do QR |
| GET | `/api/qrcode` | 200 | Imagem PNG em data URL ou valor nulo |
| GET | `/api/contacts` | 200 | Contactos sincronizados com nome e número |
| GET | `/api/groups` | 200 | Grupos com permissão de envio indicada por `canSend` |
| POST | `/api/messages/send` | 202 | Identificador da mensagem submetida |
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
| DELETE | `/api/history/{sendId}` | 200 | Excluir um registo terminado e os seus resultados locais |
| POST | `/api/logout` | 200 | Resultado do pedido de desconexão remota |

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

Use `Content-Type: application/json` nos pedidos com corpo. Envie apenas os campos definidos, com os tipos indicados. O corpo inteiro tem limite de 32 KiB.

| Campo | Validação |
| --- | --- |
| `to` | String de 8 a 15 dígitos com indicativo internacional, sem zero inicial, espaços ou sinal de mais. Para grupos, copie o `id` completo terminado em `@g.us`. |
| `message` | String de até 4096 caracteres com pelo menos um carácter diferente de espaço em branco. |

**Substitua todos os destinatários dos exemplos por números e grupos autorizados antes de enviar.** A aplicação verifica o registo do número ou as permissões atuais do grupo antes de submeter o texto.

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

1. Envie a seleção para `POST /api/messages/batch/preview`. Inclua os dois arrays. Um deles pode estar vazio. Use números e IDs de grupo em `recipients` e IDs de canais da conta ligada em `channelIds`.
2. Confira `recipients` na resposta. Contém a união dos destinos diretos e dos canais, sem repetições. A prévia não envia mensagens.
3. Envie a **seleção original** para `POST /api/messages/batch`, acrescentando `version` da prévia e `message`. Se a lista final mudar, o servidor devolve 409. Reveja a nova lista antes de reenviar.
4. A resposta 202 inclui `sendId`, `total` e `status`. Consulte `GET /api/messages/batch/{sendId}` para acompanhar os mesmos estados e resultados individuais dos envios de canal.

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

A listagem devolve um array de resumos sem `recipients`. O detalhe e a resposta de atualização têm o formato da criação. O `PUT` exige o nome e **todos** os destinatários que devem permanecer. A edição conserva o ID e os resultados anteriores.

```bash
wa_api -X PUT "$base/api/channels/$canal" -H 'Content-Type: application/json' \
  -d '{"name":"Equipa comercial","recipients":["351912345678","120363012345678901@g.us"]}'
```

### Enviar e acompanhar

```bash
wa_api "$base/api/channels/$canal/send" -H 'Content-Type: application/json' \
  -d '{"message":"Reunião às 10h."}'
```

A resposta HTTP 202 indica que o servidor guardou o texto e uma cópia da lista. Alterações posteriores ao canal não mudam esse envio.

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
  "status":"completed_with_errors",
  "total":2,
  "message":"Reunião às 10h.",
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

- `DELETE /api/channels/{id}` devolve `{"deleted":true}`. Remove o canal, os destinatários e todo o respetivo histórico. Uma submissão já iniciada pode chegar ao destinatário.
- `POST /api/logout`, sem corpo, elimina a sessão e os contactos locais e inicia uma nova associação. A resposta `{"remoteLogoutRequested":false}` significa que deve verificar o dispositivo no telemóvel. Os canais e relatórios permanecem guardados para a mesma conta.

## Histórico de envios

`GET /api/history` devolve `items` por data decrescente, em páginas de 30, e `hasMore`. Cada item contém `sendId`, `mode`, `target` (telefone, ID do grupo, ID do canal ou ID do envio múltiplo), `name` quando disponível, `message`, `status`, `total`, `createdAt`, `finishedAt`, `messageId` e `error`. Campos sem valor são nulos. Para um canal, consulte os resultados por destinatário em `/api/channels/{target}/sends/{sendId}`.

| Parâmetro opcional | Valores |
| --- | --- |
| `mode` | `person`, `group`, `channel` ou `batch` |
| `status` | `pending`, `running`, `sent`, `failed`, `completed`, `completed_with_errors` ou `interrupted` |
| `q` | Até 256 caracteres para pesquisar a mensagem, o nome ou o destino, incluindo destinatários de canais |
| `offset` | Número de registos a saltar. Comece em 0 e avance 30 enquanto `hasMore` for verdadeiro. |

```bash
wa_api -G "$base/api/history" --data-urlencode "q=reunião" -d "mode=group" -d "offset=0"
```

Para apagar uma entrada, use `DELETE /api/history/{sendId}` com o identificador do **registo** devolvido pela listagem. O `id` devolvido pelo envio direto é o identificador da mensagem no WhatsApp. A exclusão local devolve `{"deleted":true}`, preserva o canal e não apaga mensagens nas conversas. Envios em curso devolvem HTTP 409. Um registo inexistente ou de outra conta devolve 404.

## Erros e limites

Os erros HTTP usam um campo `error`. Por exemplo, uma consulta de canais sem ligação devolve HTTP 503.

```json
{"error":"O WhatsApp não está conectado."}
```

| HTTP | Ação recomendada |
| --- | --- |
| 400 | Verifique campos extra, tipos, texto vazio, formato e duplicação de destinatários. |
| 401 | Verifique o token e o prefixo `Bearer`. |
| 403 | Confirme participação no grupo e autorização de envio. |
| 404 | Verifique a rota, o número, o canal e a associação entre envio, canal e conta. |
| 409 | Aguarde o fim da mudança de conta ou desconexão e confirme a conta ativa. |
| 413 / 415 | Reduza o corpo para 32 KiB ou corrija o tipo de conteúdo. |
| 429 | Aguarde antes de repetir. Pedidos inválidos também contam para o limite. |
| 502 | Confirme a submissão antes de repetir um pedido que possa ter chegado ao WhatsApp. |
| 503 | Consulte o estado e aguarde a ligação da conta. |

O limite geral por IP e rota é de 120 pedidos por minuto. Aplicam-se limites de 15 para listar grupos, 10 para cada rota de envio e 5 para desconectar.

**Evite duplicados.** A API não disponibiliza chave de idempotência. Se perder a resposta a um envio de canal, procure primeiro o texto e a hora no histórico. Para uma mensagem direta, verifique a conversa. Repetir um envio de canal volta a incluir toda a lista atual.
