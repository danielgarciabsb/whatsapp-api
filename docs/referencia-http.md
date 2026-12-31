# Referência HTTP da API

[Índice de endpoints](../README.md#endpoints-da-api) · [Guia REST](api-rest.md) · [OpenAPI](openapi.json) · [Swagger local](http://localhost:3000/docs#swagger)

Cada operação apresenta um pedido HTTP/1.1, os parâmetros e os campos do corpo. Substitua `TOKEN_DE_EXEMPLO` pelo `API_TOKEN` da instância e os identificadores, revisões e versões pelos valores devolvidos nas consultas anteriores. Use números de teste autorizados e datas futuras para agendar. Se enviar HTTP bruto, recalcule `Content-Length` em bytes ao alterar o JSON. Clientes HTTP como curl calculam esse cabeçalho automaticamente.

Nas tabelas de corpo, os pontos indicam campos de objetos e `[]` indica os elementos de uma lista. Os campos obrigatórios de um objeto opcional só são exigidos quando esse objeto é enviado. Consulte o OpenAPI para os esquemas completos de resposta e o guia REST para erros, limites e sequências de pedidos.

## Serviço e ligação

<a id="get-health-live"></a>

### GET /health/live

Verificar se o processo está ativo. Resposta de sucesso `200`.

```http
GET /health/live HTTP/1.1
Host: localhost:3000
```

<a id="get-health-ready"></a>

### GET /health/ready

Verificar se o serviço consegue escrever nas bases SQLite. Resposta de sucesso `200`.

```http
GET /health/ready HTTP/1.1
Host: localhost:3000
```

<a id="get-metrics"></a>

### GET /metrics

Obter métricas no formato Prometheus. Resposta de sucesso `200`.

```http
GET /metrics HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |

<a id="get-api-status"></a>

### GET /api/status

Consultar ligação, sessão e disponibilidade do QR Code. Resposta de sucesso `200`.

```http
GET /api/status HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-qrcode"></a>

### GET /api/qrcode

Obter o QR Code como data URL PNG ou `null`. Resposta de sucesso `200`.

```http
GET /api/qrcode HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-logout"></a>

### POST /api/logout

Apagar a sessão local do WhatsApp e iniciar nova associação. Resposta de sucesso `200`.

```http
POST /api/logout HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-docs-json"></a>

### GET /docs/json

Obter o OpenAPI da instância em execução. Resposta de sucesso `200`.

```http
GET /docs/json HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |

## Destinatários

<a id="get-api-contacts"></a>

### GET /api/contacts

Listar contactos sincronizados com número de telefone. Resposta de sucesso `200`.

```http
GET /api/contacts?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Parte do nome ou número, incluindo números formatados. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-groups"></a>

### GET /api/groups

Listar os grupos da conta. Resposta de sucesso `200`.

```http
GET /api/groups?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Parte do nome ou ID do grupo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-favorites"></a>

### GET /api/favorites

Listar favoritos da conta. Resposta de sucesso `200`.

```http
GET /api/favorites HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-favorites"></a>

### PUT /api/favorites

Adicionar ou remover um favorito da conta. Resposta de sucesso `200`.

```http
PUT /api/favorites HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 53

{"type":"person","id":"351912345678","favorite":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `type` | texto | Sim | Tipo de destinatário ou de credencial. Valores permitidos `person`, `group`, `channel`. |
| `id` | texto | Sim | Número internacional sem `+` para `person`, ID de grupo para `group` ou ID de canal para `channel`. |
| `favorite` | booleano | Sim | Define se o destinatário é favorito. |

<a id="get-api-blocks"></a>

### GET /api/blocks

Listar bloqueios locais da conta. Resposta de sucesso `200`.

```http
GET /api/blocks HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-blocks"></a>

### PUT /api/blocks

Bloquear ou desbloquear um destinatário nesta conta. Resposta de sucesso `200`.

```http
PUT /api/blocks HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 52

{"type":"person","id":"351912345678","blocked":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `type` | texto | Sim | Tipo de destinatário ou de credencial. Valores permitidos `person`, `group`, `channel`. |
| `id` | texto | Sim | Número internacional sem `+` para `person`, ID de grupo para `group` ou ID de canal para `channel`. |
| `blocked` | booleano | Sim | Define se o destinatário está bloqueado. |

<a id="put-api-blocks-batch"></a>

### PUT /api/blocks/batch

Bloquear ou desbloquear uma seleção numa única transação. Resposta de sucesso `200`.

```http
PUT /api/blocks/batch HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 69

{"blocked":true,"recipients":[{"type":"person","id":"351912345678"}]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `blocked` | booleano | Sim | Define se o destinatário está bloqueado. |
| `recipients` | lista de objeto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. Mínimo de elementos `1`. |
| `recipients[].type` | texto | Sim | Tipo de destinatário ou de credencial. Valores permitidos `person`, `group`, `channel`. |
| `recipients[].id` | texto | Sim | Número internacional sem `+` para `person`, ID de grupo para `group` ou ID de canal para `channel`. |

## Mensagens

<a id="post-api-messages-preview"></a>

### POST /api/messages/preview

Pré-visualizar o texto preenchido sem enviar. Resposta de sucesso `200`.

**Texto livre**

```http
POST /api/messages/preview HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 50

{"message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
POST /api/messages/preview HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 31

{"templateId":"modelo-exemplo"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Escolha message ou templateId. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `to` | texto | Não | Número internacional sem + ou identificador do grupo |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `recipients` | lista de texto | Não | Destinos a validar em conjunto com o destino da prévia. Mínimo de elementos `1`. Máximo de elementos `1000`. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

<a id="post-api-messages-send"></a>

### POST /api/messages/send

Submeter texto, imagem ou álbum e aguardar o ID do WhatsApp. Resposta de sucesso `202`.

**Texto livre**

```http
POST /api/messages/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 70

{"to":"351912345678","message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
POST /api/messages/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 51

{"to":"351912345678","templateId":"modelo-exemplo"}
```

**Imagens sem legenda**

```http
POST /api/messages/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 174

{"to":"351912345678","image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |
| `Idempotency-Key` | Cabeçalho | texto | Não | Chave por conta. Utilize a mesma chave para consultar o recibo. |
| `Idempotency-Replay-Only` | Cabeçalho | texto | Não | Devolve apenas um resultado existente. Impede nova admissão. Valores permitidos `1`. |

Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `to` | texto | Sim | Número internacional sem + ou identificador do grupo |
| `image` | texto | Não | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `images` | lista de texto | Não | Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional. Mínimo de elementos `1`. Máximo de elementos `10`. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `resolvePlaceholders` | booleano | Não | Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message. |
| `placeholderRevisions` | mapa de texto | Não | Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão. |
| `allowDuplicate` | booleano | Não | Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação. |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

**Campos do corpo · Imagens sem legenda**

Envie `image` ou `images`. Use apenas um desses campos.

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Não | Texto da mensagem ou legenda quando há imagens. Comprimento máximo `0`. |

<a id="post-api-messages-async"></a>

### POST /api/messages/async

Enviar em segundo plano ou agendar para pessoa ou grupo. Resposta de sucesso `202`.

**Texto livre**

```http
POST /api/messages/async HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 70

{"to":"351912345678","message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
POST /api/messages/async HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 51

{"to":"351912345678","templateId":"modelo-exemplo"}
```

**Imagens sem legenda**

```http
POST /api/messages/async HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 174

{"to":"351912345678","image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |
| `Idempotency-Key` | Cabeçalho | texto | Não | Chave por conta. Utilize a mesma chave para consultar o recibo. |

Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `to` | texto | Sim | Número internacional sem + ou identificador do grupo |
| `image` | texto | Não | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `images` | lista de texto | Não | Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional. Mínimo de elementos `1`. Máximo de elementos `10`. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `resolvePlaceholders` | booleano | Não | Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message. |
| `placeholderRevisions` | mapa de texto | Não | Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão. |
| `allowDuplicate` | booleano | Não | Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação. |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |
| `scheduledAt` | texto | Não | Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido. |
| `scheduledAts` | lista de texto | Não | Instantes futuros distintos. Não combinar com scheduledAt. Admissão atómica, com recibos por ordem cronológica. Mínimo de elementos `1`. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

**Campos do corpo · Imagens sem legenda**

Envie `image` ou `images`. Use apenas um desses campos.

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Não | Texto da mensagem ou legenda quando há imagens. Comprimento máximo `0`. |

<a id="get-api-messages-async-sendid"></a>

### GET /api/messages/async/{sendId}

Consultar o estado e o resultado do envio direto. Resposta de sucesso `200`.

```http
GET /api/messages/async/envio-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-messages-receipt"></a>

### GET /api/messages/receipt

Recuperar o recibo pela `Idempotency-Key` obrigatória. Resposta de sucesso `200`.

```http
GET /api/messages/receipt HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |
| `Idempotency-Key` | Cabeçalho | texto | Sim | Chave por conta. Utilize a mesma chave para consultar o recibo. |

<a id="post-api-messages-batch-preview"></a>

### POST /api/messages/batch/preview

Rever destinos únicos de uma seleção múltipla. Resposta de sucesso `200`.

```http
POST /api/messages/batch/preview HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 47

{"recipients":["351912345678"],"channelIds":[]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `recipients` | lista de texto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. |
| `channelIds` | lista de texto | Sim | IDs dos canais selecionados. |
| `channelVersions` | mapa de texto | Não | Versão por ID de canal. Se indicado, todos os canais selecionados devem ter a versão esperada. |

<a id="post-api-messages-batch"></a>

### POST /api/messages/batch

Enviar ou agendar para a seleção revista. Resposta de sucesso `202`.

**Texto livre**

```http
POST /api/messages/batch HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 123

{"recipients":["351912345678"],"channelIds":[],"version":"versao-exemplo","message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
POST /api/messages/batch HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 104

{"recipients":["351912345678"],"channelIds":[],"version":"versao-exemplo","templateId":"modelo-exemplo"}
```

**Imagens sem legenda**

```http
POST /api/messages/batch HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 227

{"recipients":["351912345678"],"channelIds":[],"version":"versao-exemplo","image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |
| `Idempotency-Key` | Cabeçalho | texto | Não | Chave por conta. Utilize a mesma chave para consultar o recibo. |

Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `recipients` | lista de texto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. |
| `channelIds` | lista de texto | Sim | IDs dos canais selecionados. |
| `version` | texto | Sim | Versão devolvida pela pré-visualização da seleção. |
| `scheduledAt` | texto | Não | Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido. |
| `scheduledAts` | lista de texto | Não | Instantes futuros distintos. Não combinar com scheduledAt. Admissão atómica, com recibos por ordem cronológica. Mínimo de elementos `1`. |
| `image` | texto | Não | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `images` | lista de texto | Não | Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional. Mínimo de elementos `1`. Máximo de elementos `10`. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `resolvePlaceholders` | booleano | Não | Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message. |
| `placeholderRevisions` | mapa de texto | Não | Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão. |
| `allowDuplicate` | booleano | Não | Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação. |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

**Campos do corpo · Imagens sem legenda**

Envie `image` ou `images`. Use apenas um desses campos.

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Não | Texto da mensagem ou legenda quando há imagens. Comprimento máximo `0`. |

<a id="get-api-messages-batch-sendid"></a>

### GET /api/messages/batch/{sendId}

Consultar resultados da seleção múltipla. Resposta de sucesso `200`.

```http
GET /api/messages/batch/envio-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

## Canais

<a id="get-api-channels"></a>

### GET /api/channels

Listar canais da conta. Resposta de sucesso `200`.

```http
GET /api/channels?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Parte do nome ou ID do canal. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-channels"></a>

### POST /api/channels

Criar canal. Resposta de sucesso `201`.

```http
POST /api/channels HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 56

{"name":"Equipa de teste","recipients":["351912345678"]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Na janela de envio, escolha `start` e `end` ou forneça `intervals`. Os restantes campos da janela são comuns às duas formas.

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `sendWindow` | objeto | Não | Restringe a janela global. Omitir na edição conserva o valor. null repõe a herança global. |
| `sendWindow.enabled` | booleano | Sim | Quando false, a janela não restringe envios. |
| `sendWindow.days` | lista de inteiro | Sim | 1 = segunda-feira, 7 = domingo. Dia de abertura. Mínimo de elementos `1`. Máximo de elementos `7`. |
| `sendWindow.allDay` | booleano | Sim | Quando true, permite todo o dia selecionado. |
| `sendWindow.timeZone` | texto | Sim | Fuso IANA, por exemplo Europe/Lisbon. Comprimento mínimo `1`. Comprimento máximo `100`. |
| `sendWindow.start` | texto | Conforme a forma escolhida | Hora local incluída. |
| `sendWindow.end` | texto | Conforme a forma escolhida | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `sendWindow.intervals` | lista de objeto | Conforme a forma escolhida | Ordenados ao guardar. Podem ser consecutivos. Sobreposições, duplicados e horas iguais devolvem 400. Mínimo de elementos `1`. |
| `sendWindow.intervals[].start` | texto | Sim | Hora local incluída. |
| `sendWindow.intervals[].end` | texto | Sim | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `name` | texto | Sim | Texto Unicode visível sem NUL. |
| `recipients` | lista de texto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. Mínimo de elementos `1`. Máximo de elementos `1000`. |

<a id="get-api-channels-id"></a>

### GET /api/channels/{id}

Consultar canal e destinatários. Resposta de sucesso `200`.

```http
GET /api/channels/canal-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-channels-id"></a>

### PUT /api/channels/{id}

Substituir nome, destinatários e janela de envio. Resposta de sucesso `200`.

```http
PUT /api/channels/canal-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 56

{"name":"Equipa de teste","recipients":["351912345678"]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Na janela de envio, escolha `start` e `end` ou forneça `intervals`. Os restantes campos da janela são comuns às duas formas.

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `sendWindow` | objeto | Não | Restringe a janela global. Omitir na edição conserva o valor. null repõe a herança global. |
| `sendWindow.enabled` | booleano | Sim | Quando false, a janela não restringe envios. |
| `sendWindow.days` | lista de inteiro | Sim | 1 = segunda-feira, 7 = domingo. Dia de abertura. Mínimo de elementos `1`. Máximo de elementos `7`. |
| `sendWindow.allDay` | booleano | Sim | Quando true, permite todo o dia selecionado. |
| `sendWindow.timeZone` | texto | Sim | Fuso IANA, por exemplo Europe/Lisbon. Comprimento mínimo `1`. Comprimento máximo `100`. |
| `sendWindow.start` | texto | Conforme a forma escolhida | Hora local incluída. |
| `sendWindow.end` | texto | Conforme a forma escolhida | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `sendWindow.intervals` | lista de objeto | Conforme a forma escolhida | Ordenados ao guardar. Podem ser consecutivos. Sobreposições, duplicados e horas iguais devolvem 400. Mínimo de elementos `1`. |
| `sendWindow.intervals[].start` | texto | Sim | Hora local incluída. |
| `sendWindow.intervals[].end` | texto | Sim | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `name` | texto | Sim | Texto Unicode visível sem NUL. |
| `recipients` | lista de texto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. Mínimo de elementos `1`. Máximo de elementos `1000`. |
| `revision` | texto | Não | Revisão do nome, janela e destinatários. Se indicada, uma alteração concorrente devolve 409. |

<a id="delete-api-channels-id"></a>

### DELETE /api/channels/{id}

Excluir canal e histórico. Resposta de sucesso `200`.

```http
DELETE /api/channels/canal-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `revision` | Query | texto | Não | Revisão do nome, janela e destinatários. Se indicada, uma alteração concorrente devolve 409. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-channels-id-send"></a>

### POST /api/channels/{id}/send

Enviar ou agendar para os membros do canal. Resposta de sucesso `202`.

**Texto livre**

```http
POST /api/channels/canal-exemplo/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 50

{"message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
POST /api/channels/canal-exemplo/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 31

{"templateId":"modelo-exemplo"}
```

**Imagens sem legenda**

```http
POST /api/channels/canal-exemplo/send HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Idempotency-Key: pedido-exemplo-01
Content-Type: application/json
Content-Length: 154

{"image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |
| `Idempotency-Key` | Cabeçalho | texto | Não | Chave por conta. Utilize a mesma chave para consultar o recibo. |

Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `image` | texto | Não | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `images` | lista de texto | Não | Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional. Mínimo de elementos `1`. Máximo de elementos `10`. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `resolvePlaceholders` | booleano | Não | Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message. |
| `placeholderRevisions` | mapa de texto | Não | Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão. |
| `allowDuplicate` | booleano | Não | Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação. |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |
| `version` | texto | Não | Versão opcional dos destinatários devolvida pelo canal. |
| `expectedRecipients` | lista de texto | Não | Destinos efetivos revistos, pela ordem do canal. Se mudarem, devolve 409. Mínimo de elementos `1`. |
| `scheduledAt` | texto | Não | Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido. |
| `scheduledAts` | lista de texto | Não | Instantes futuros distintos. Não combinar com scheduledAt. Admissão atómica, com recibos por ordem cronológica. Mínimo de elementos `1`. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

**Campos do corpo · Imagens sem legenda**

Envie `image` ou `images`. Use apenas um desses campos.

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Não | Texto da mensagem ou legenda quando há imagens. Comprimento máximo `0`. |

<a id="get-api-channels-id-sends"></a>

### GET /api/channels/{id}/sends

Listar envios do canal. Resposta de sucesso `200`.

```http
GET /api/channels/canal-exemplo/sends HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-channels-id-sends-sendid"></a>

### GET /api/channels/{id}/sends/{sendId}

Consultar progresso e resultados por destinatário. Resposta de sucesso `200`.

```http
GET /api/channels/canal-exemplo/sends/envio-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

## Filas e limites

<a id="get-api-queue"></a>

### GET /api/queue

Consultar capacidade e ocupação da fila. Resposta de sucesso `200`.

```http
GET /api/queue HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-queues"></a>

### GET /api/queues

Acompanhar o progresso e a previsão de cada envio. Resposta de sucesso `200`.

```http
GET /api/queues HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-queues-estimate"></a>

### POST /api/queues/estimate

Estimar horários para a seleção de canais e destinatários. Resposta de sucesso `200`.

```http
POST /api/queues/estimate HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 47

{"recipients":["351912345678"],"channelIds":[]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `recipients` | lista de texto | Sim | Destinatários da operação. Para pessoas use o número internacional sem sinal de mais. Para grupos use o ID completo. |
| `channelIds` | lista de texto | Sim | IDs dos canais selecionados. |
| `channelVersions` | mapa de texto | Não | Versão por ID de canal. Se indicado, todos os canais selecionados devem ter a versão esperada. |
| `direct` | booleano | Não | Indica um envio direto a um único destinatário, sem canais. |
| `scheduledAt` | texto | Não | Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido. |
| `scheduledAts` | lista de texto | Não | Instantes futuros distintos. Não combinar com scheduledAt. Admissão atómica, com recibos por ordem cronológica. Mínimo de elementos `1`. |

<a id="get-api-queues-estimate"></a>

### GET /api/queues/estimate

Estimar a primeira e a última submissão sem reservar vagas. Resposta de sucesso `200`.

```http
GET /api/queues/estimate?total=1 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `total` | Query | texto | Sim | Número de destinos a usar na estimativa. |
| `direct` | Query | texto | Não | Indica um envio direto a um único destinatário, sem canais. Valores permitidos `true`, `false`. |
| `scheduledAt` | Query | texto | Não | Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-send-controls"></a>

### GET /api/send-controls

Consultar limites, consumo e suspensão da conta. Resposta de sucesso `200`.

```http
GET /api/send-controls HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-send-controls"></a>

### PUT /api/send-controls

Alterar limites da conta. Resposta de sucesso `200`.

```http
PUT /api/send-controls HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 165

{"intervalMs":120000,"hourly":20,"daily":50,"sendWindow":{"enabled":true,"days":[1,2,3,4,5],"allDay":false,"timeZone":"Europe/Lisbon","start":"09:00","end":"18:00"}}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Os campos omitidos mantêm o valor atual.

Na janela de envio, escolha `start` e `end` ou forneça `intervals`. Os restantes campos da janela são comuns às duas formas.

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `sendWindow` | objeto | Não | Janela semanal. Use start e end ou intervals. Fora dela, envios síncronos devolvem 429 com Retry-After e envios assíncronos aguardam a próxima abertura sem consumir quota. |
| `sendWindow.enabled` | booleano | Sim | Quando false, a janela não restringe envios. |
| `sendWindow.days` | lista de inteiro | Sim | 1 = segunda-feira, 7 = domingo. Dia de abertura. Mínimo de elementos `1`. Máximo de elementos `7`. |
| `sendWindow.allDay` | booleano | Sim | Quando true, permite todo o dia selecionado. |
| `sendWindow.timeZone` | texto | Sim | Fuso IANA, por exemplo Europe/Lisbon. Comprimento mínimo `1`. Comprimento máximo `100`. |
| `sendWindow.start` | texto | Conforme a forma escolhida | Hora local incluída. |
| `sendWindow.end` | texto | Conforme a forma escolhida | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `sendWindow.intervals` | lista de objeto | Conforme a forma escolhida | Ordenados ao guardar. Podem ser consecutivos. Sobreposições, duplicados e horas iguais devolvem 400. Mínimo de elementos `1`. |
| `sendWindow.intervals[].start` | texto | Sim | Hora local incluída. |
| `sendWindow.intervals[].end` | texto | Sim | Hora excluída. Se anterior ao início, termina no dia seguinte. |
| `intervalMs` | inteiro | Não | Intervalo mínimo entre submissões, em milissegundos. Predefinição 120000. Mínimo `1000`. Máximo `3600000`. |
| `hourly` | inteiro | Não | Quota de destinos por hora. Predefinição 20. Mínimo `1`. Máximo `100000`. |
| `daily` | inteiro | Não | Quota de destinos em 24 horas. Predefinição 50. Mínimo `1`. Máximo `100000`. |
| `partialChannelSend` | booleano | Não | Excluir membros bloqueados dos envios por canal. Por omissão false, um membro bloqueado impede o envio ao canal. |
| `duplicateAlert` | booleano | Não | Pedir confirmação antes de reenviar a mesma mensagem ao mesmo destinatário. Por omissão false. |

<a id="put-api-send-controls-interval"></a>

### PUT /api/send-controls/interval

Ativar ou desativar o intervalo sem alterar o valor configurado. Resposta de sucesso `200`.

```http
PUT /api/send-controls/interval HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 24

{"intervalEnabled":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `intervalEnabled` | booleano | Sim | Ativa o intervalo mínimo entre submissões. |

<a id="put-api-send-controls-hold"></a>

### PUT /api/send-controls/hold

Suspender envios e interromper pendentes ou verificar a conta para retomar. Resposta de sucesso `200`.

```http
PUT /api/send-controls/hold HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 19

{"restricted":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `restricted` | booleano | Sim | Suspende os envios. Use false para verificar a conta e tentar retomar. |

## Histórico e agendamentos

<a id="get-api-history"></a>

### GET /api/history

Listar envios da conta com filtros e paginação. Resposta de sucesso `200`.

```http
GET /api/history?q=Equipa&offset=0 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `mode` | Query | texto | Não | Modalidade do envio a listar. Valores permitidos `person`, `group`, `channel`, `batch`. |
| `status` | Query | texto | Não | success inclui sent e completed. errors inclui failed e completed_with_errors. scheduled inclui apenas agendamentos pendentes. Valores permitidos `pending`, `running`, `completed`, `completed_with_errors`, `interrupted`, `sent`, `failed`, `scheduled`, `success`, `errors`. |
| `order` | Query | texto | Não | Com status=scheduled, ordena pela data e hora agendadas mais próximas. Valores permitidos `scheduled`. |
| `from` | Query | texto | Não | Início do período de conclusão, inclusive, com fuso horário. |
| `until` | Query | texto | Não | Fim do período de conclusão, exclusivo, com fuso horário. |
| `scheduledFrom` | Query | texto | Não | Com status=scheduled, início inclusivo da data agendada. |
| `scheduledUntil` | Query | texto | Não | Com status=scheduled, fim exclusivo da data agendada. |
| `scheduleIndex` | Query | texto | Não | Inclui textos distintos e seleção de todas as páginas dos agendamentos pendentes. Valores permitidos `1`. |
| `messageKey` | Query | texto | Não | Filtrar agendamentos pelo texto exato de scheduleIndex.messages. |
| `activity` | Query | texto | Não | sent e failed exigem from e until e incluem lotes com pelo menos um destino correspondente. processing lista envios em curso sem período. Valores permitidos `sent`, `failed`, `processing`. |
| `q` | Query | texto | Não | Texto, nome, número ou identificador de envio, mensagem do WhatsApp, canal ou destinatário. Comprimento máximo `256`. |
| `offset` | Query | texto | Não | Número de registos a saltar na paginação. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="delete-api-history"></a>

### DELETE /api/history

Excluir todos os envios terminados e os resultados locais da conta. Resposta de sucesso `200`.

```http
DELETE /api/history HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-history-summary"></a>

### GET /api/history/summary

Resumir a atividade da conta ligada. Resposta de sucesso `200`.

```http
GET /api/history/summary?from=2026-12-01T00%3A00%3A00Z&until=2026-12-02T00%3A00%3A00Z HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `from` | Query | texto | Sim | Início do período de conclusão, inclusive, com fuso horário. |
| `until` | Query | texto | Sim | Fim do período de conclusão, exclusivo, com fuso horário. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-history-availability"></a>

### GET /api/history/availability

Verificar se existem registos que podem ser excluídos. Resposta de sucesso `200`.

```http
GET /api/history/availability HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-history-sendid-images-position"></a>

### GET /api/history/{sendId}/images/{position}

Obter uma imagem do cache para preencher novamente um envio. Resposta de sucesso `200`.

```http
GET /api/history/envio-exemplo/images/0 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `position` | Caminho | texto | Sim | Posição indicada em `cachedImages` no histórico do envio. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-history-sendid-control"></a>

### PUT /api/history/{sendId}/control

Pausar, retomar ou cancelar os destinos pendentes. Resposta de sucesso `200`.

```http
PUT /api/history/envio-exemplo/control HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 18

{"action":"pause"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `action` | texto | Sim | Ação a aplicar ao recurso. Valores permitidos `pause`, `resume`, `cancel`. |

<a id="get-api-history-sendid-schedule"></a>

### GET /api/history/{sendId}/schedule

Abrir agendamento pendente para edição. Resposta de sucesso `200`.

```http
GET /api/history/envio-exemplo/schedule HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-history-sendid-schedule"></a>

### PUT /api/history/{sendId}/schedule

Editar texto, imagens e horário de um agendamento pendente. Resposta de sucesso `200`.

**Texto livre**

```http
PUT /api/history/envio-exemplo/schedule HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 116

{"revision":"revisao-exemplo","scheduledAt":"2030-01-02T09:00:00Z","message":"Olá! Esta é uma mensagem de teste."}
```

**Mensagem predefinida**

```http
PUT /api/history/envio-exemplo/schedule HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 97

{"revision":"revisao-exemplo","scheduledAt":"2030-01-02T09:00:00Z","templateId":"modelo-exemplo"}
```

**Imagens sem legenda**

```http
PUT /api/history/envio-exemplo/schedule HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 220

{"revision":"revisao-exemplo","scheduledAt":"2030-01-02T09:00:00Z","image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images. Para conferir a revisão do modelo, inclua templateRevision.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `revision` | texto | Sim | Revisão atual devolvida pela leitura do recurso. |
| `scheduledAt` | texto | Sim | Data e hora futuras em ISO 8601. |
| `image` | texto | Não | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `images` | lista de texto | Não | Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional. Mínimo de elementos `1`. Máximo de elementos `10`. |
| `locale` | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `resolvePlaceholders` | booleano | Não | Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message. |
| `placeholderRevisions` | mapa de texto | Não | Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão. |
| `allowDuplicate` | booleano | Não | Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação. |
| `timeZone` | texto | Não | Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon. |

**Campos do corpo · Texto livre**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

**Campos do corpo · Mensagem predefinida**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `templateId` | texto | Sim | Id de uma mensagem de GET /api/templates da conta ligada. |
| `templateRevision` | texto | Não | revision do modelo revisto. Se mudou, a API devolve 409. |

**Campos do corpo · Imagens sem legenda**

Envie `image` ou `images`. Use apenas um desses campos.

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `message` | texto | Não | Texto da mensagem ou legenda quando há imagens. Comprimento máximo `0`. |

<a id="put-api-history-cancel-schedules"></a>

### PUT /api/history/cancel-schedules

Cancelar uma seleção de agendamentos pendentes numa única transação. Resposta de sucesso `200`.

```http
PUT /api/history/cancel-schedules HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 120

{"schedules":[{"sendId":"envio-exemplo","revision":"0000000000000000000000000000000000000000000000000000000000000000"}]}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `schedules` | lista de objeto | Sim | Agendamentos pendentes a cancelar em conjunto. Mínimo de elementos `1`. |
| `schedules[].sendId` | texto | Sim | Identificador do envio devolvido no recibo. |
| `schedules[].revision` | texto | Sim | Revisão atual devolvida pela leitura do recurso. |

<a id="delete-api-history-sendid"></a>

### DELETE /api/history/{sendId}

Cancelar um agendamento com `?cancel=1` ou excluir um envio terminado. Resposta de sucesso `200`.

```http
DELETE /api/history/envio-exemplo?cancel=1 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `cancel` | Query | texto | Não | Intentar apenas o cancelamento de um agendamento pendente. Valores permitidos `1`. |
| `sendId` | Caminho | texto | Sim | Identificador do envio devolvido no recibo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

## Modelos e placeholders

<a id="get-api-templates"></a>

### GET /api/templates

Pesquisar mensagens predefinidas. Resposta de sucesso `200`.

```http
GET /api/templates?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Parte do nome ou texto da mensagem. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-templates"></a>

### POST /api/templates

Criar mensagem predefinida. Resposta de sucesso `201`.

```http
POST /api/templates HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 75

{"name":"Equipa de teste","message":"Olá! Esta é uma mensagem de teste."}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `name` | texto | Sim | Texto Unicode visível sem NUL. |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |

<a id="get-api-templates-id"></a>

### GET /api/templates/{id}

Consultar mensagem predefinida. Resposta de sucesso `200`.

```http
GET /api/templates/exemplo-id HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-templates-id"></a>

### PUT /api/templates/{id}

Editar mensagem predefinida. Resposta de sucesso `200`.

```http
PUT /api/templates/exemplo-id HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 104

{"name":"Equipa de teste","message":"Olá! Esta é uma mensagem de teste.","revision":"revisao-exemplo"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `name` | texto | Sim | Texto Unicode visível sem NUL. |
| `message` | texto | Sim | Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição. |
| `revision` | texto | Sim | Revisão atual obrigatória para alterar ou excluir. |

<a id="delete-api-templates-id"></a>

### DELETE /api/templates/{id}

Excluir mensagem predefinida. Resposta de sucesso `200`.

```http
DELETE /api/templates/exemplo-id?revision=revisao-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `revision` | Query | texto | Sim | Revisão atual obrigatória para alterar ou excluir. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-templates-id-duplicate"></a>

### POST /api/templates/{id}/duplicate

Duplicar uma mensagem predefinida. Resposta de sucesso `201`.

```http
POST /api/templates/exemplo-id/duplicate HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 55

{"name":"Cópia de teste","revision":"revisao-exemplo"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

O corpo é opcional. Envie o nome e a revisão do original para personalizar a cópia e verificar alterações concorrentes.

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `name` | texto | Não | Texto Unicode visível sem NUL. |
| `revision` | texto | Não | Revisão esperada do original. |

<a id="get-api-placeholders"></a>

### GET /api/placeholders

Pesquisar placeholders. Resposta de sucesso `200`.

```http
GET /api/placeholders?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Nome com ou sem chavetas ou parte do valor personalizado. |
| `locale` | Query | texto | Não | Idioma de preenchimento. Por omissão, pt-PT. Valores permitidos `ar`, `bn`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `nl`, `pt-BR`, `pt-PT`, `ru`, `ur`, `zh`. |
| `filterAutomatic` | Query | texto | Não | Com true, aplicar q também ao nome, descrição e exemplo dos campos automáticos. Valores permitidos `true`, `false`. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-placeholders"></a>

### POST /api/placeholders

Criar placeholder. Resposta de sucesso `201`.

```http
POST /api/placeholders HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 44

{"name":"empresa","value":"Empresa Exemplo"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `name` | texto | Sim | Nome do recurso. Para placeholders, comece com uma letra minúscula e use letras minúsculas, dígitos ou sublinhados. |
| `value` | texto | Sim | Texto Unicode visível sem NUL. Comprimento máximo `4096`. |

<a id="get-api-placeholders-id"></a>

### GET /api/placeholders/{id}

Consultar placeholder. Resposta de sucesso `200`.

```http
GET /api/placeholders/exemplo-id HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-placeholders-id"></a>

### PUT /api/placeholders/{id}

Editar placeholder. Resposta de sucesso `200`.

```http
PUT /api/placeholders/exemplo-id HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 73

{"name":"empresa","value":"Empresa Exemplo","revision":"revisao-exemplo"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `name` | texto | Sim | Nome do recurso. Para placeholders, comece com uma letra minúscula e use letras minúsculas, dígitos ou sublinhados. |
| `value` | texto | Sim | Texto Unicode visível sem NUL. Comprimento máximo `4096`. |
| `revision` | texto | Sim | Revisão atual obrigatória para alterar ou excluir. |

<a id="delete-api-placeholders-id"></a>

### DELETE /api/placeholders/{id}

Excluir placeholder. Resposta de sucesso `200`.

```http
DELETE /api/placeholders/exemplo-id?revision=revisao-exemplo HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `revision` | Query | texto | Sim | Revisão atual obrigatória para alterar ou excluir. |
| `id` | Caminho | texto | Sim | Identificador devolvido pela API. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

## Conversas

<a id="get-api-chat-status"></a>

### GET /api/chat/status

Consultar ligação e sincronização das conversas. Resposta de sucesso `200`.

```http
GET /api/chat/status HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-activate"></a>

### POST /api/chat/activate

Ativar a importação do histórico (pode reconectar a conta). Resposta de sucesso `200`.

```http
POST /api/chat/activate HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-chat-conversations"></a>

### GET /api/chat/conversations

Listar e pesquisar conversas. Resposta de sucesso `200`. A lista inclui até 500 conversas ativas e 500 arquivadas. Em cada lista, as fixadas aparecem primeiro por ordem decrescente de `pinnedAt`. As restantes têm `pinnedAt=0` e seguem a ordem da última mensagem.

```http
GET /api/chat/conversations?q=Equipa HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `q` | Query | texto | Não | Pesquise por nome, identificador ou pré-visualização. São usados até 200 caracteres. |
| `locale` | Query | texto | Não | Idioma do nome genérico dos grupos, por exemplo pt-PT. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations"></a>

### POST /api/chat/conversations

Abrir uma conversa por número ou ID de grupo. Resposta de sucesso `201`.

```http
POST /api/chat/conversations HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 21

{"to":"351912345678"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `to` | texto | Sim | Número internacional sem +, com 8 a 15 dígitos, ou ID de grupo. |

<a id="get-api-chat-conversations-jid-messages"></a>

### GET /api/chat/conversations/{jid}/messages

Consultar o histórico paginado da conversa. Resposta de sucesso `200`.

```http
GET /api/chat/conversations/351912345678%40s.whatsapp.net/messages?limit=20 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `before` | Query | texto | Não | Cursor opaco. Use next da resposta anterior para carregar mensagens mais antigas. |
| `limit` | Query | inteiro | Não | Número máximo de resultados por página. Mínimo `1`. Máximo `100`. Por omissão `50`. |
| `filter` | Query | texto | Não | Fotos, ficheiros (documentos, áudio e vídeo) ou mensagens favoritas. Omita para consultar todo o histórico. Valores permitidos `photos`, `files`, `favorites`. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations-jid-messages"></a>

### POST /api/chat/conversations/{jid}/messages

Enviar texto ou imagem numa conversa. Resposta de sucesso `201`.

**Texto**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 76

{"text":"Olá! Esta é uma mensagem de teste.","key":"tentativa-exemplo-01"}
```

**Imagem**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 183

{"image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC","key":"tentativa-exemplo-01"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Envie texto ou uma imagem com legenda opcional. Inclua replyTo para citar uma mensagem.

**Campos comuns do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `key` | texto | Sim | Chave por conta. Reutilize a mesma chave e os mesmos dados ao repetir uma tentativa. Use uma nova chave para um novo envio. |
| `replyTo` | texto | Não | ID de uma mensagem disponível na mesma conversa para citar. Comprimento máximo `200`. |

**Campos do corpo · Texto**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `text` | texto | Sim | Até 4096 unidades UTF-16, sem NUL. Exige texto visível sem imagem. Com imagem, serve de legenda opcional. |

**Campos do corpo · Imagem**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `image` | texto | Sim | Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413. |
| `text` | texto | Não | Até 4096 unidades UTF-16, sem NUL. Exige texto visível sem imagem. Com imagem, serve de legenda opcional. |

<a id="get-api-chat-conversations-jid-messages-id-receipts"></a>

### GET /api/chat/conversations/{jid}/messages/{id}/receipts

Consultar recibos de entrega, leitura e reprodução. Resposta de sucesso `200`.

```http
GET /api/chat/conversations/351912345678%40s.whatsapp.net/messages/mensagem-exemplo/receipts HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `id` | Caminho | texto | Sim | ID da mensagem na conversa. Comprimento máximo `200`. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations-jid-messages-id-actions"></a>

### POST /api/chat/conversations/{jid}/messages/{id}/actions

Reagir, marcar como favorita, encaminhar ou apagar uma mensagem. Resposta de sucesso `200`.

**Reagir**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages/mensagem-exemplo/actions HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 32

{"action":"react","text":"👍"}
```

**Marcar como favorita**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages/mensagem-exemplo/actions HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 32

{"action":"star","starred":true}
```

**Encaminhar**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages/mensagem-exemplo/actions HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 84

{"action":"forward","to":"351912345679@s.whatsapp.net","key":"tentativa-exemplo-01"}
```

**Apagar**

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/messages/mensagem-exemplo/actions HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 19

{"action":"delete"}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `id` | Caminho | texto | Sim | ID da mensagem na conversa. Comprimento máximo `200`. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo · Reagir**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `action` | texto | Sim | Ação a aplicar ao recurso. Valores permitidos `react`. |
| `text` | texto | Sim | Um emoji. Use texto vazio para retirar a sua reação. |

**Campos do corpo · Marcar como favorita**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `action` | texto | Sim | Ação a aplicar ao recurso. Valores permitidos `star`. |
| `starred` | booleano | Sim | Define se a mensagem fica marcada como favorita. |

**Campos do corpo · Encaminhar**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `action` | texto | Sim | Ação a aplicar ao recurso. Valores permitidos `forward`. |
| `to` | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `key` | texto | Sim | Chave por conta. Reutilize a mesma chave e os mesmos dados ao repetir uma tentativa. Use uma nova chave para um novo envio. |

**Campos do corpo · Apagar**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `action` | texto | Sim | Ação a aplicar ao recurso. Valores permitidos `delete`. |
| `scope` | texto | Não | Omitir equivale a me. Valores permitidos `me`, `everyone`. |

<a id="post-api-chat-conversations-jid-read"></a>

### POST /api/chat/conversations/{jid}/read

Marcar mensagens recebidas como lidas. Resposta de sucesso `200`. Remove a marca manual e lê até 500 mensagens. Repita enquanto `unread` for superior a zero.

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/read HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations-jid-typing"></a>

### POST /api/chat/conversations/{jid}/typing

Indicar início ou fim da digitação. Resposta de sucesso `200`.

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/typing HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 15

{"typing":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `typing` | booleano | Não | Indica o início da escrita com true e o fim com false. Por omissão `false`. |

O corpo é opcional em `POST /api/chat/conversations/{jid}/typing`; omitir equivale a `{"typing":false}`.

<a id="get-api-chat-media"></a>

### GET /api/chat/media

Descarregar o ficheiro por `jid` e `id`. Resposta de sucesso `200`.

```http
GET /api/chat/media?jid=351912345678%40s.whatsapp.net&id=exemplo-id&thumbnail=1 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Query | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `id` | Query | texto | Sim | ID da mensagem na conversa. Comprimento máximo `200`. |
| `thumbnail` | Query | texto | Não | Use 1 para obter uma miniatura JPEG de uma imagem. Valores permitidos `1`. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-chat-events"></a>

### GET /api/chat/events

Receber eventos em tempo real (SSE). Resposta de sucesso `200`.

```http
GET /api/chat/events HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Accept: text/event-stream
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-chat-conversations-jid-profile"></a>

### GET /api/chat/conversations/{jid}/profile

Consultar o perfil de um contacto ou grupo. Resposta de sucesso `200`.

```http
GET /api/chat/conversations/351912345678%40s.whatsapp.net/profile HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `chat` | Query | texto | Não | JID da conversa onde aparece a menção. Forneça em conjunto com message. |
| `message` | Query | texto | Não | ID da mensagem que contém a menção. Forneça em conjunto com chat. Comprimento máximo `200`. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-chat-conversations-jid-avatar"></a>

### GET /api/chat/conversations/{jid}/avatar

Obter a foto de perfil. Resposta de sucesso `200`.

```http
GET /api/chat/conversations/351912345678%40s.whatsapp.net/avatar?size=full HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `chat` | Query | texto | Não | JID da conversa onde aparece a menção. Forneça em conjunto com message. |
| `message` | Query | texto | Não | ID da mensagem que contém a menção. Forneça em conjunto com chat. Comprimento máximo `200`. |
| `size` | Query | texto | Não | Use full para o tamanho completo. Omita para obter a pré-visualização. Valores permitidos `full`. |
| `group` | Query | texto | Não | JID do grupo para verificar a pertença do contacto. Para uma menção, use chat e message. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations-jid-open"></a>

### POST /api/chat/conversations/{jid}/open

Abrir uma conversa individual a partir de um perfil. Resposta de sucesso `200`.

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/open HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `chat` | Query | texto | Não | JID da conversa onde aparece a menção. Forneça em conjunto com message. |
| `message` | Query | texto | Não | ID da mensagem que contém a menção. Forneça em conjunto com chat. Comprimento máximo `200`. |
| `group` | Query | texto | Não | JID do grupo para verificar a pertença do contacto. Para uma menção, use chat e message. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="post-api-chat-conversations-jid-presence"></a>

### POST /api/chat/conversations/{jid}/presence

Subscrever a presença de uma conversa. Resposta de sucesso `204`.

```http
POST /api/chat/conversations/351912345678%40s.whatsapp.net/presence HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="get-api-chat-conversations-jid-block"></a>

### GET /api/chat/conversations/{jid}/block

Consultar o bloqueio de um contacto no WhatsApp. Resposta de sucesso `200`.

```http
GET /api/chat/conversations/351912345678%40s.whatsapp.net/block HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-chat-conversations-jid-block"></a>

### PUT /api/chat/conversations/{jid}/block

Bloquear ou desbloquear um contacto no WhatsApp. Resposta de sucesso `200`.

```http
PUT /api/chat/conversations/351912345678%40s.whatsapp.net/block HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 16

{"blocked":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `blocked` | booleano | Sim | Define se o destinatário está bloqueado. |

<a id="put-api-chat-conversations-jid-archive"></a>

### PUT /api/chat/conversations/{jid}/archive

Arquivar ou desarquivar uma conversa. Resposta de sucesso `200`.

```http
PUT /api/chat/conversations/351912345678%40s.whatsapp.net/archive HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 17

{"archived":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `archived` | booleano | Sim | Define se a conversa fica arquivada. |

<a id="put-api-chat-conversations-jid-pin"></a>

### PUT /api/chat/conversations/{jid}/pin

Fixar ou desafixar uma conversa. Resposta de sucesso `200`. Sincroniza com o WhatsApp e devolve `jid`, `pinned` e `pinnedAt` em milissegundos. Ao desafixar, `pinnedAt` passa a zero.

```http
PUT /api/chat/conversations/351912345678%40s.whatsapp.net/pin HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 15

{"pinned":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `pinned` | booleano | Sim | Use `true` para fixar e `false` para desafixar. |

<a id="put-api-chat-conversations-jid-unread"></a>

### PUT /api/chat/conversations/{jid}/unread

Marcar uma conversa como não lida ou lida. Resposta de sucesso `200`. Devolve `jid`, a marca manual `manualUnread` e o número de mensagens por ler em `unread`. A marca preserva os recibos anteriores. A alteração sincroniza com o WhatsApp.

```http
PUT /api/chat/conversations/351912345678%40s.whatsapp.net/unread HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 15

{"unread":true}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `unread` | booleano | Sim | Use `true` para marcar como não lida e `false` para retirar a marca e ler as mensagens pendentes. |

<a id="delete-api-chat-conversations-jid-messages"></a>

### DELETE /api/chat/conversations/{jid}/messages

Limpar o histórico local de uma conversa. A resposta `200` devolve `jid`. Remove mensagens, recibos, anexos locais e entregas pendentes do webhook. Preserva a conversa, a fixação, o arquivo, o favorito e o histórico no telemóvel. Aguarde o fim dos envios em curso.

```http
DELETE /api/chat/conversations/351912345678%40s.whatsapp.net/messages HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="delete-api-chat-conversations-jid"></a>

### DELETE /api/chat/conversations/{jid}

Excluir uma conversa e o seu histórico local. Resposta de sucesso `200`.

```http
DELETE /api/chat/conversations/351912345678%40s.whatsapp.net HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `jid` | Caminho | texto | Sim | Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

## Webhook

<a id="get-api-chat-webhook"></a>

### GET /api/chat/webhook

Consultar o webhook das mensagens recebidas. Resposta de sucesso `200`.

```http
GET /api/chat/webhook HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="put-api-chat-webhook"></a>

### PUT /api/chat/webhook

Guardar o webhook das mensagens recebidas. Resposta de sucesso `200`.

```http
PUT /api/chat/webhook HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
Content-Type: application/json
Content-Length: 221

{"enabled":true,"url":"https://example.com/webhooks/whatsapp","delivery":{"enabledTypes":["apiKey"],"credentials":[{"enabled":true,"type":"apiKey","name":"X-Webhook-Key","value":"CHAVE_DE_ENTREGA_EXEMPLO"}],"headers":[]}}
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `Content-Type` | Cabeçalho | texto | Sim | Use `application/json` quando enviar o corpo. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

Use `name` para a credencial `apiKey` e `username` para `basic`. Para criar uma credencial ou mudar a origem do URL, forneça também `value`.

**Campos do corpo**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `enabled` | booleano | Sim | Ativa a configuração ou a entrada. |
| `url` | texto | Sim | URL HTTPS público ou origem autorizada no servidor. Pode incluir caminho e parâmetros fixos. Use uma cadeia vazia para limpar o URL com o webhook desativado. Comprimento máximo `4096`. |
| `delivery` | objeto | Não | Omitir preserva a configuração. Quando presente, as listas substituem as anteriores. Retirar uma entrada elimina-a. |
| `delivery.enabledTypes` | lista de texto | Sim | Tipos de credencial ativos. Desativar um tipo preserva as suas entradas. |
| `delivery.credentials` | lista de objeto | Sim | Credenciais que a aplicação usa ao entregar o webhook. Máximo de elementos `32`. |
| `delivery.credentials[].id` | texto | Não | ID devolvido pela API. Omita-o para criar uma entrada. |
| `delivery.credentials[].enabled` | booleano | Sim | Ativa a configuração ou a entrada. |
| `delivery.credentials[].type` | texto | Sim | Tipo de destinatário ou de credencial. Valores permitidos `apiKey` ou `basic`. |
| `delivery.credentials[].name` | texto | Com `apiKey` | Nome do cabeçalho enviado ao recetor. Comprimento mínimo `1`. Comprimento máximo `128`. |
| `delivery.credentials[].value` | texto | Não | Obrigatório ao criar a entrada ou mudar de origem. Numa entrada existente, omita para manter o valor guardado. Comprimento mínimo `1`. Comprimento máximo `4096`. |
| `delivery.credentials[].username` | texto | Não | Obrigatório ao criar a entrada ou mudar de origem. Numa entrada existente, omita para manter o valor guardado. Comprimento mínimo `1`. Comprimento máximo `4096`. |
| `delivery.headers` | lista de objeto | Sim | Cabeçalhos personalizados enviados ao recetor do webhook. Máximo de elementos `32`. |
| `delivery.headers[].id` | texto | Não | ID devolvido pela API. Omita-o para criar uma entrada. |
| `delivery.headers[].enabled` | booleano | Sim | Ativa a configuração ou a entrada. |
| `delivery.headers[].name` | texto | Sim | Nome do cabeçalho personalizado enviado ao recetor. Comprimento mínimo `1`. Comprimento máximo `128`. |
| `delivery.headers[].value` | texto | Não | Obrigatório ao criar a entrada ou mudar de origem. Numa entrada existente, omita para manter o valor guardado. Comprimento mínimo `1`. Comprimento máximo `4096`. |

<a id="get-api-chat-webhook-queue"></a>

### GET /api/chat/webhook/queue

Listar entregas pendentes. Resposta de sucesso `200`.

```http
GET /api/chat/webhook/queue?limit=20 HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `after` | Query | texto | Não | Cursor opaco devolvido em next da página anterior. Comprimento máximo `80`. |
| `limit` | Query | inteiro | Não | Número máximo de resultados por página. Mínimo `1`. Máximo `100`. Por omissão `50`. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Não | sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409. |

<a id="delete-api-chat-webhook-queue"></a>

### DELETE /api/chat/webhook/queue

Limpar a fila do webhook da conta. Resposta de sucesso `200`.

```http
DELETE /api/chat/webhook/queue HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
X-WhatsApp-Session: sessao-exemplo
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Sim | sessionId atual de /api/status. |

<a id="delete-api-chat-webhook-queue-id"></a>

### DELETE /api/chat/webhook/queue/{id}

Cancelar uma entrega pendente do webhook. Resposta de sucesso `200`.

```http
DELETE /api/chat/webhook/queue/exemplo-id HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
X-WhatsApp-Session: sessao-exemplo
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | ID estável do evento, usado também no cabeçalho Idempotency-Key. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Sim | sessionId atual de /api/status. |

<a id="put-api-chat-webhook-queue-id-retry"></a>

### PUT /api/chat/webhook/queue/{id}/retry

Antecipar a próxima tentativa de uma entrega. Resposta de sucesso `200`.

```http
PUT /api/chat/webhook/queue/exemplo-id/retry HTTP/1.1
Host: localhost:3000
X-API-Key: TOKEN_DE_EXEMPLO
X-WhatsApp-Session: sessao-exemplo
```

**Parâmetros do pedido**

| Nome | Local | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- | --- |
| `X-API-Key` | Cabeçalho | texto | Sim | Valor de API_TOKEN configurado na instância. |
| `id` | Caminho | texto | Sim | ID estável do evento, usado também no cabeçalho Idempotency-Key. |
| `X-WhatsApp-Session` | Cabeçalho | texto | Sim | sessionId atual de /api/status. |
