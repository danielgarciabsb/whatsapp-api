# WhatsApp API

Associe uma conta WhatsApp por QR Code e use o painel ou a API REST para enviar texto e imagens. Em **Envio**, pode agendar mensagens para pessoas, grupos ou canais (listas locais de destinatários). Em **Conversas**, pode ler e responder diretamente, fora da fila de campanhas.

**Integração não oficial com Baileys.** A conta pode ser bloqueada. Use uma conta de teste e contacte apenas quem autorizou o envio. Consulte as [orientações do WhatsApp](https://faq.whatsapp.com/361005896189245/?eea=0&locale=pt_BR).

[Endpoints](#endpoints-da-api) · [Referência HTTP](docs/referencia-http.md) · [Guia REST](docs/api-rest.md) · [Webhook](docs/webhook-whatsapp.md) · [Painel e instalação](docs/sistema.md) · [Docker](docs/sistema.md#docker-compose) · [Kubernetes](k8s/README.md)

## Início rápido

Use Node.js 22.18 ou superior e npm. Execute os comandos na raiz do projeto.

```sh
npm ci --ignore-scripts
npm run setup
npm run build
npm start
```

1. Abra o [painel local](http://localhost:3000) e entre com o `API_TOKEN` de `.env`. O comando `setup` gera uma chave aleatória na primeira instalação e preserva um ficheiro existente.
2. No WhatsApp do telemóvel, escolha **Dispositivos associados → Associar um dispositivo** e leia o QR Code do painel.
3. Aguarde **Conectado** antes de enviar mensagens. O [Swagger local](http://localhost:3000/docs#swagger) é público para consulta. Quando aberto pelo painel autenticado, permite executar pedidos reais.

Mantenha `.env`, os dados de sessão em `data/` e o QR Code privados.

## API REST

Por omissão, a API responde em `http://127.0.0.1:3000`. Para testar a chave sem enviar mensagens, abra outro terminal Bash na raiz do projeto e use o `.env` gerado pelo instalador.

```bash
source .env
base="http://127.0.0.1:${PORT:-3000}"
wa_api() {
  printf 'X-API-Key: %s\n' "$API_TOKEN" |
    curl --silent --show-error --fail-with-body --header @- "$@"
}
wa_api "$base/api/status"
```

Uma chave ausente ou inválida devolve `401`. Uma resposta `200` com `status: disconnected` indica que a API aceitou a chave e que falta ligar o WhatsApp.

## Endpoints da API

As tabelas cobrem as 87 operações da [especificação OpenAPI](docs/openapi.json) e a rota `GET /docs/json` para descarregá-la. **HTTP** indica a resposta de sucesso. Substitua `{id}`, `{sendId}`, `{position}` e `{jid}` pelos valores da API, codificados para URL.

| Autenticação | Cabeçalhos para clientes REST |
| --- | --- |
| Pública | Nenhum |
| Chave | `X-API-Key: <API_TOKEN>` |
| Chave + sessão | `X-API-Key` e `X-WhatsApp-Session` com o `sessionId` de `GET /api/chat/status` |

Os [métodos de acesso ao painel](docs/sistema.md#acesso-ao-painel) são independentes da autenticação REST. Use `Content-Type: application/json` nos pedidos com corpo. Consulte os [erros e limites](docs/api-rest.md#erros-e-limites) antes de repetir um pedido.

[Serviço](#serviço-e-ligação) · [Destinatários](#destinatários) · [Mensagens](#mensagens) · [Canais](#canais) · [Filas](#filas-e-limites) · [Histórico](#histórico-e-agendamentos) · [Modelos](#modelos-e-placeholders) · [Conversas](#conversas) · [Webhook](#webhook)

### Serviço e ligação

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/health/live`](docs/referencia-http.md#get-health-live) | Pública | 200 | Verificar se o processo está ativo |
| GET | [`/health/ready`](docs/referencia-http.md#get-health-ready) | Pública | 200 | Verificar se o serviço consegue escrever nas bases SQLite |
| GET | [`/metrics`](docs/referencia-http.md#get-metrics) | Chave | 200 | Obter métricas no formato Prometheus |
| GET | [`/api/status`](docs/referencia-http.md#get-api-status) | Chave | 200 | Consultar ligação, sessão e disponibilidade do QR Code |
| GET | [`/api/qrcode`](docs/referencia-http.md#get-api-qrcode) | Chave | 200 | Obter o QR Code como data URL PNG ou `null` |
| POST | [`/api/logout`](docs/referencia-http.md#post-api-logout) | Chave | 200 | Apagar a sessão local do WhatsApp e iniciar nova associação |
| GET | [`/docs/json`](docs/referencia-http.md#get-docs-json) | Pública | 200 | Obter o OpenAPI da instância em execução |

### Destinatários

Os [bloqueios locais](docs/api-rest.md#bloqueios-de-destinatários) aplicam-se aos envios da aplicação. Para bloquear um contacto no WhatsApp, use [Conversas](#conversas).

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/contacts`](docs/referencia-http.md#get-api-contacts) | Chave | 200 | Listar contactos sincronizados com número de telefone |
| GET | [`/api/groups`](docs/referencia-http.md#get-api-groups) | Chave | 200 | Listar os grupos da conta |
| GET | [`/api/favorites`](docs/referencia-http.md#get-api-favorites) | Chave | 200 | Listar favoritos da conta |
| PUT | [`/api/favorites`](docs/referencia-http.md#put-api-favorites) | Chave | 200 | Adicionar ou remover um favorito da conta |
| GET | [`/api/blocks`](docs/referencia-http.md#get-api-blocks) | Chave | 200 | Listar bloqueios locais da conta |
| PUT | [`/api/blocks`](docs/referencia-http.md#put-api-blocks) | Chave | 200 | Bloquear ou desbloquear um destinatário nesta conta |
| PUT | [`/api/blocks/batch`](docs/referencia-http.md#put-api-blocks-batch) | Chave | 200 | Bloquear ou desbloquear uma seleção numa única transação |

### Mensagens

O ID do WhatsApp confirma a submissão. A entrega e a leitura podem ocorrer mais tarde. Para recuperar uma resposta perdida, envie uma [Idempotency-Key](docs/api-rest.md#envio-assíncrono-e-idempotência) única por operação e consulte o recibo com a mesma chave.

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| POST | [`/api/messages/preview`](docs/referencia-http.md#post-api-messages-preview) | Chave | 200 | Pré-visualizar o texto preenchido sem enviar |
| POST | [`/api/messages/send`](docs/referencia-http.md#post-api-messages-send) | Chave | 202 | Submeter texto, imagem ou álbum e aguardar o ID do WhatsApp |
| POST | [`/api/messages/async`](docs/referencia-http.md#post-api-messages-async) | Chave | 202 | Enviar em segundo plano ou agendar para pessoa ou grupo |
| GET | [`/api/messages/async/{sendId}`](docs/referencia-http.md#get-api-messages-async-sendid) | Chave | 200 | Consultar o estado e o resultado do envio direto |
| GET | [`/api/messages/receipt`](docs/referencia-http.md#get-api-messages-receipt) | Chave | 200 | Recuperar o recibo pela `Idempotency-Key` obrigatória |
| POST | [`/api/messages/batch/preview`](docs/referencia-http.md#post-api-messages-batch-preview) | Chave | 200 | Rever destinos únicos de uma seleção múltipla |
| POST | [`/api/messages/batch`](docs/referencia-http.md#post-api-messages-batch) | Chave | 202 | Enviar ou agendar para a seleção revista |
| GET | [`/api/messages/batch/{sendId}`](docs/referencia-http.md#get-api-messages-batch-sendid) | Chave | 200 | Consultar resultados da seleção múltipla |

### Canais

Veja como [criar uma lista e acompanhar o envio](docs/api-rest.md#canais).

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/channels`](docs/referencia-http.md#get-api-channels) | Chave | 200 | Listar canais da conta |
| POST | [`/api/channels`](docs/referencia-http.md#post-api-channels) | Chave | 201 | Criar canal |
| GET | [`/api/channels/{id}`](docs/referencia-http.md#get-api-channels-id) | Chave | 200 | Consultar canal e destinatários |
| PUT | [`/api/channels/{id}`](docs/referencia-http.md#put-api-channels-id) | Chave | 200 | Substituir nome, destinatários e janela de envio |
| DELETE | [`/api/channels/{id}`](docs/referencia-http.md#delete-api-channels-id) | Chave | 200 | Excluir canal e histórico |
| POST | [`/api/channels/{id}/send`](docs/referencia-http.md#post-api-channels-id-send) | Chave | 202 | Enviar ou agendar para os membros do canal |
| GET | [`/api/channels/{id}/sends`](docs/referencia-http.md#get-api-channels-id-sends) | Chave | 200 | Listar envios do canal |
| GET | [`/api/channels/{id}/sends/{sendId}`](docs/referencia-http.md#get-api-channels-id-sends-sendid) | Chave | 200 | Consultar progresso e resultados por destinatário |

### Filas e limites

Consulte os [controlos de envio](docs/api-rest.md#controlos-de-envio) para configurar quotas e horários.

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/queue`](docs/referencia-http.md#get-api-queue) | Chave | 200 | Consultar capacidade e ocupação da fila |
| GET | [`/api/queues`](docs/referencia-http.md#get-api-queues) | Chave | 200 | Acompanhar o progresso e a previsão de cada envio |
| POST | [`/api/queues/estimate`](docs/referencia-http.md#post-api-queues-estimate) | Chave | 200 | Estimar horários para a seleção de canais e destinatários |
| GET | [`/api/queues/estimate`](docs/referencia-http.md#get-api-queues-estimate) | Chave | 200 | Estimar a primeira e a última submissão sem reservar vagas |
| GET | [`/api/send-controls`](docs/referencia-http.md#get-api-send-controls) | Chave | 200 | Consultar limites, consumo e suspensão da conta |
| PUT | [`/api/send-controls`](docs/referencia-http.md#put-api-send-controls) | Chave | 200 | Alterar limites da conta |
| PUT | [`/api/send-controls/interval`](docs/referencia-http.md#put-api-send-controls-interval) | Chave | 200 | Ativar ou desativar o intervalo sem alterar o valor configurado |
| PUT | [`/api/send-controls/hold`](docs/referencia-http.md#put-api-send-controls-hold) | Chave | 200 | Suspender envios e interromper pendentes ou verificar a conta para retomar |

### Histórico e agendamentos

Para [editar ou cancelar agendamentos](docs/api-rest.md#agendamento), guarde a revisão devolvida pela consulta.

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/history`](docs/referencia-http.md#get-api-history) | Chave | 200 | Listar envios da conta com filtros e paginação |
| DELETE | [`/api/history`](docs/referencia-http.md#delete-api-history) | Chave | 200 | Excluir todos os envios terminados e os resultados locais da conta |
| GET | [`/api/history/summary`](docs/referencia-http.md#get-api-history-summary) | Chave | 200 | Resumir a atividade da conta ligada |
| GET | [`/api/history/availability`](docs/referencia-http.md#get-api-history-availability) | Chave | 200 | Verificar se existem registos que podem ser excluídos |
| GET | [`/api/history/{sendId}/images/{position}`](docs/referencia-http.md#get-api-history-sendid-images-position) | Chave | 200 | Obter uma imagem do cache para preencher novamente um envio |
| PUT | [`/api/history/{sendId}/control`](docs/referencia-http.md#put-api-history-sendid-control) | Chave | 200 | Pausar, retomar ou cancelar os destinos pendentes |
| GET | [`/api/history/{sendId}/schedule`](docs/referencia-http.md#get-api-history-sendid-schedule) | Chave | 200 | Abrir agendamento pendente para edição |
| PUT | [`/api/history/{sendId}/schedule`](docs/referencia-http.md#put-api-history-sendid-schedule) | Chave | 200 | Editar texto, imagens e horário de um agendamento pendente |
| PUT | [`/api/history/cancel-schedules`](docs/referencia-http.md#put-api-history-cancel-schedules) | Chave | 200 | Cancelar uma seleção de agendamentos pendentes numa única transação |
| DELETE | [`/api/history/{sendId}`](docs/referencia-http.md#delete-api-history-sendid) | Chave | 200 | Cancelar um agendamento com `?cancel=1` ou excluir um envio terminado |

### Modelos e placeholders

Use [campos automáticos ou personalizados](docs/api-rest.md#mensagens-predefinidas-e-placeholders) e confira o texto com `POST /api/messages/preview`.

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/templates`](docs/referencia-http.md#get-api-templates) | Chave | 200 | Pesquisar mensagens predefinidas |
| POST | [`/api/templates`](docs/referencia-http.md#post-api-templates) | Chave | 201 | Criar mensagem predefinida |
| GET | [`/api/templates/{id}`](docs/referencia-http.md#get-api-templates-id) | Chave | 200 | Consultar mensagem predefinida |
| PUT | [`/api/templates/{id}`](docs/referencia-http.md#put-api-templates-id) | Chave | 200 | Editar mensagem predefinida |
| DELETE | [`/api/templates/{id}`](docs/referencia-http.md#delete-api-templates-id) | Chave | 200 | Excluir mensagem predefinida |
| POST | [`/api/templates/{id}/duplicate`](docs/referencia-http.md#post-api-templates-id-duplicate) | Chave | 201 | Duplicar uma mensagem predefinida |
| GET | [`/api/placeholders`](docs/referencia-http.md#get-api-placeholders) | Chave | 200 | Pesquisar placeholders |
| POST | [`/api/placeholders`](docs/referencia-http.md#post-api-placeholders) | Chave | 201 | Criar placeholder |
| GET | [`/api/placeholders/{id}`](docs/referencia-http.md#get-api-placeholders-id) | Chave | 200 | Consultar placeholder |
| PUT | [`/api/placeholders/{id}`](docs/referencia-http.md#put-api-placeholders-id) | Chave | 200 | Editar placeholder |
| DELETE | [`/api/placeholders/{id}`](docs/referencia-http.md#delete-api-placeholders-id) | Chave | 200 | Excluir placeholder |

### Conversas

Use o `jid` da conversa e o `id` da mensagem. Consulte os [exemplos de mensagens, ações e eventos](docs/api-rest.md#conversas).

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/chat/status`](docs/referencia-http.md#get-api-chat-status) | Chave | 200 | Consultar ligação e sincronização das conversas |
| POST | [`/api/chat/activate`](docs/referencia-http.md#post-api-chat-activate) | Chave | 200 | Ativar a importação do histórico (pode reconectar a conta) |
| GET | [`/api/chat/conversations`](docs/referencia-http.md#get-api-chat-conversations) | Chave | 200 | Listar e pesquisar conversas |
| POST | [`/api/chat/conversations`](docs/referencia-http.md#post-api-chat-conversations) | Chave | 201 | Abrir uma conversa por número ou ID de grupo |
| GET | [`/api/chat/conversations/{jid}/messages`](docs/referencia-http.md#get-api-chat-conversations-jid-messages) | Chave | 200 | Consultar o histórico paginado da conversa |
| POST | [`/api/chat/conversations/{jid}/messages`](docs/referencia-http.md#post-api-chat-conversations-jid-messages) | Chave | 201 | Enviar texto ou imagem numa conversa |
| GET | [`/api/chat/conversations/{jid}/messages/{id}/receipts`](docs/referencia-http.md#get-api-chat-conversations-jid-messages-id-receipts) | Chave | 200 | Consultar recibos de entrega, leitura e reprodução |
| POST | [`/api/chat/conversations/{jid}/messages/{id}/actions`](docs/referencia-http.md#post-api-chat-conversations-jid-messages-id-actions) | Chave | 200 | Reagir, marcar como favorita, encaminhar ou apagar uma mensagem |
| POST | [`/api/chat/conversations/{jid}/read`](docs/referencia-http.md#post-api-chat-conversations-jid-read) | Chave | 200 | Marcar mensagens recebidas como lidas |
| POST | [`/api/chat/conversations/{jid}/typing`](docs/referencia-http.md#post-api-chat-conversations-jid-typing) | Chave | 200 | Indicar início ou fim da digitação |
| GET | [`/api/chat/media`](docs/referencia-http.md#get-api-chat-media) | Chave | 200 | Descarregar o ficheiro por `jid` e `id` |
| GET | [`/api/chat/events`](docs/referencia-http.md#get-api-chat-events) | Chave | 200 | Receber eventos em tempo real (SSE) |
| GET | [`/api/chat/conversations/{jid}/profile`](docs/referencia-http.md#get-api-chat-conversations-jid-profile) | Chave | 200 | Consultar o perfil de um contacto ou grupo |
| GET | [`/api/chat/conversations/{jid}/avatar`](docs/referencia-http.md#get-api-chat-conversations-jid-avatar) | Chave | 200 | Obter a foto de perfil |
| POST | [`/api/chat/conversations/{jid}/open`](docs/referencia-http.md#post-api-chat-conversations-jid-open) | Chave | 200 | Abrir uma conversa individual a partir de um perfil |
| POST | [`/api/chat/conversations/{jid}/presence`](docs/referencia-http.md#post-api-chat-conversations-jid-presence) | Chave | 204 | Subscrever a presença de uma conversa |
| GET | [`/api/chat/conversations/{jid}/block`](docs/referencia-http.md#get-api-chat-conversations-jid-block) | Chave | 200 | Consultar o bloqueio de um contacto no WhatsApp |
| PUT | [`/api/chat/conversations/{jid}/block`](docs/referencia-http.md#put-api-chat-conversations-jid-block) | Chave | 200 | Bloquear ou desbloquear um contacto no WhatsApp |
| PUT | [`/api/chat/conversations/{jid}/archive`](docs/referencia-http.md#put-api-chat-conversations-jid-archive) | Chave | 200 | Arquivar ou desarquivar uma conversa |
| PUT | [`/api/chat/conversations/{jid}/pin`](docs/referencia-http.md#put-api-chat-conversations-jid-pin) | Chave | 200 | Fixar ou desafixar uma conversa |
| PUT | [`/api/chat/conversations/{jid}/unread`](docs/referencia-http.md#put-api-chat-conversations-jid-unread) | Chave | 200 | Marcar uma conversa como não lida ou lida |
| DELETE | [`/api/chat/conversations/{jid}/messages`](docs/referencia-http.md#delete-api-chat-conversations-jid-messages) | Chave | 200 | Limpar o histórico local de uma conversa |
| DELETE | [`/api/chat/conversations/{jid}`](docs/referencia-http.md#delete-api-chat-conversations-jid) | Chave | 200 | Excluir uma conversa e o seu histórico local |

### Webhook

O [guia do webhook](docs/webhook-whatsapp.md) explica como receber e autenticar o POST enviado pela aplicação.

| Método | Caminho | Autenticação | HTTP | Descrição |
| --- | --- | --- | --- | --- |
| GET | [`/api/chat/webhook`](docs/referencia-http.md#get-api-chat-webhook) | Chave | 200 | Consultar o webhook das mensagens recebidas |
| PUT | [`/api/chat/webhook`](docs/referencia-http.md#put-api-chat-webhook) | Chave | 200 | Guardar o webhook das mensagens recebidas |
| GET | [`/api/chat/webhook/queue`](docs/referencia-http.md#get-api-chat-webhook-queue) | Chave | 200 | Listar entregas pendentes |
| DELETE | [`/api/chat/webhook/queue`](docs/referencia-http.md#delete-api-chat-webhook-queue) | Chave + sessão | 200 | Limpar a fila do webhook da conta |
| DELETE | [`/api/chat/webhook/queue/{id}`](docs/referencia-http.md#delete-api-chat-webhook-queue-id) | Chave + sessão | 200 | Cancelar uma entrega pendente do webhook |
| PUT | [`/api/chat/webhook/queue/{id}/retry`](docs/referencia-http.md#put-api-chat-webhook-queue-id-retry) | Chave + sessão | 200 | Antecipar a próxima tentativa de uma entrega |

## Desenvolvimento e validação

Use `npm run dev` para recarregar o servidor durante o desenvolvimento e `npm test` para compilar e executar os testes com WhatsApp simulado. Consulte o [guia de testes](docs/sistema.md#desenvolvimento-e-validação) para validar o painel, as conversas e a carga.
