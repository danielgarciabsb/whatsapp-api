# Webhook de mensagens recebidas no WhatsApp

O webhook envia um `POST` ao recetor por cada nova mensagem recebida numa conversa individual ou num grupo. O envio continua em segundo plano quando o painel está fechado. Este guia cobre a configuração, o recetor Python usado no teste local, a consulta dos eventos e o download dos ficheiros.

[API REST](api-rest.md#webhook-de-mensagens-recebidas) · [OpenAPI](openapi.json) · [Configuração do servidor](sistema.md#configuração)

```mermaid
flowchart LR
  W["WhatsApp"] --> C["Conversas e fila SQLite"]
  C -->|"POST com JSON"| R["Recetor Python"]
  R -->|"Grava o evento"| L["events.jsonl"]
  A["Cliente autenticado"] -->|"GET /api/chat/media"| C
  C -->|"Ficheiro binário"| A
```

## Configurar a conta

1. Confirme que o WhatsApp está ligado ao painel.
2. Inicie o recetor. Para o teste deste guia, ele escuta em `127.0.0.1:8787`.
3. Acrescente a origem local à variável `CHAT_WEBHOOK_ALLOWED_ORIGINS` no `.env` privado da aplicação. Se já houver uma lista, acrescente a origem separada por vírgula e mantenha as entradas existentes. Reinicie a aplicação para carregar a alteração.
4. Em **Configurações → Conversas**, introduza o URL completo, ative **Ativar webhook** e clique em **Guardar**. O painel mostra as entregas pendentes e a última tentativa.

```dotenv
CHAT_WEBHOOK_ALLOWED_ORIGINS=http://127.0.0.1:8787
```

```text
http://127.0.0.1:8787/webhooks/whatsapp?origem=teste-real
```

A origem contém o esquema, o anfitrião e a porta. O caminho e os parâmetros fixos pertencem ao URL guardado no painel. Por omissão, a aplicação aceita destinos HTTPS públicos. A lista permite origens exatas para HTTP ou destinos internos. Numa instalação em contentor, use uma origem acessível a partir do contentor. O endereço `127.0.0.1` aponta para o próprio contentor.

A configuração é por conta e começa desativada. `GET /api/chat/webhook` consulta o estado e `PUT /api/chat/webhook` guarda `enabled` e `url`. Os clientes REST autenticam-se com `Authorization: Bearer <API_TOKEN>` e o painel usa a sua própria sessão. As duas operações aceitam `X-WhatsApp-Session` para confirmar a sessão da conta. As credenciais de entrega da conta são enviadas ao recetor nas chamadas do webhook. Para desligar e conservar as credenciais, guarde com o interruptor desativado e o mesmo URL. Para limpar o URL, guarde o webhook desativado e remova as entradas guardadas.

Para configurar pela API, envie o seguinte corpo a `PUT /api/chat/webhook` com `Content-Type: application/json`.

```json
{
  "enabled": true,
  "url": "http://127.0.0.1:8787/webhooks/whatsapp?origem=teste-real"
}
```

## Autenticar o POST

Em **Configurações → Conversas → Webhook de mensagens recebidas**, abra **Credenciais e cabeçalhos**. Use o método e os valores configurados no recetor. [Credenciais do Webhook no n8n](https://docs.n8n.io/integrations/builtin/credentials/webhook)

| Opção | Configuração |
| --- | --- |
| API Key / Header Auth | Indique o nome do cabeçalho e cole a chave fornecida pelo recetor. **Gerar chave** cria um valor aleatório que pode copiar para o recetor antes de guardar. |
| Basic Auth | Indique o nome de utilizador e a palavra-passe. O pedido inclui `Authorization: Basic …`. |
| Bearer Token | Cole o token. O pedido inclui `Authorization: Bearer …`. |
| Cabeçalhos personalizados | Indique um nome e um valor para cada cabeçalho que o recetor espera. |

Use **Ativar entrada** para controlar cada entrada. Os tipos de credencial começam desativados. **Ativar tipo** controla todas as credenciais desse tipo e preserva as entradas. O POST inclui as entradas ativas cujos tipos também estão ativos. Cada cabeçalho ativo precisa de um nome distinto, independentemente de maiúsculas e minúsculas. Basic e Bearer partilham `Authorization`. A aplicação reserva `Content-Type`, `Idempotency-Key` e os cabeçalhos de transporte como `Host`, `Connection` e `Content-Length`.

Depois de guardar, os valores aparecem mascarados. Deixe os campos em branco para conservar os valores ou preencha-os para os substituir. Ao mudar o esquema, o anfitrião ou a porta, substitua todos os valores das entradas existentes, incluindo as desativadas, ou remova essas entradas antes de guardar. Alterar apenas o caminho ou os parâmetros permite reutilizar os valores.

Os valores são cifrados no SQLite com a chave privada `data/chat.sqlite.webhook-key`. Conserve esse ficheiro junto à base de dados ao restaurar a configuração e mantenha ambos no ambiente privado. Em sistemas POSIX, o ficheiro da chave é criado com permissões `0600`. Use HTTPS para proteger os cabeçalhos em trânsito. O recetor Python abaixo aceita entregas de teste sem autenticação e grava apenas os campos do evento listados no código.

## Gerir as entregas pendentes

Em **Configurações → Conversas → Webhook**, abra **Fila do webhook**. Também pode abrir a página em `/settings/webhook-queue`. A fila mostra o total de entregas pendentes, os estados, as tentativas e o último erro disponível por entrega. A primeira página atualiza-se enquanto está visível. Use **Anterior** e **Seguinte** para navegar e **Atualizar** para reler a página atual.

**Tentar agora** adianta uma tentativa agendada. O pedido conserva o mesmo ID do evento e o mesmo `Idempotency-Key`, com a validade original e o limite de pedidos simultâneos.

**Cancelar entrega** interrompe uma entrega, incluindo um pedido em curso. **Limpar fila** cancela as entregas pendentes da conta, e as mensagens novas continuam a entrar na fila. Ambas as ações pedem confirmação porque o recetor ainda pode processar um pedido que já recebeu. Use o ID do evento para deduplicar no recetor. [Operações da fila na API](api-rest.md#fila-do-webhook)

## Recetor Python local

O teste usou `~/.local/state/whatsapp-webhook-test/receiver.py`. O recetor valida o evento e o cabeçalho `Idempotency-Key`, grava uma linha JSON por pedido em `events.jsonl` e devolve HTTP 204 após a gravação. O pedido tem limite de 1 MiB no exemplo. Use o identificador do evento para deduplicar antes de executar ações numa integração.

Crie o diretório privado e guarde o código abaixo como `receiver.py`.

```bash
install -d -m 700 "$HOME/.local/state/whatsapp-webhook-test"
```

```python
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit


PORT = 8787
ENDPOINT = "/webhooks/whatsapp"
EVENTS = Path(__file__).with_name("events.jsonl")
log_lock = Lock()


class Receiver(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/health":
            self.send_error(404)
            return
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        if urlsplit(self.path).path != ENDPOINT:
            self.send_error(404)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024 * 1024:
                self.send_error(413)
                return
            event = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeError):
            self.send_error(400)
            return

        event_id = self.headers.get("Idempotency-Key")
        if (not isinstance(event, dict) or event.get("type") != "chat.message.received"
                or not event_id or event.get("id") != event_id
                or not isinstance(event.get("message"), dict)):
            self.send_error(400)
            return

        record = {
            "receivedAt": datetime.now(timezone.utc).isoformat(),
            "httpStatus": 204,
            "path": self.path,
            "idempotencyKey": event_id,
            "event": event,
        }
        try:
            with log_lock, EVENTS.open("a", encoding="utf-8") as output:
                output.write(json.dumps(record, ensure_ascii=False) + "\n")
        except OSError:
            self.send_error(503)
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, _format, *_args):
        pass


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", PORT), Receiver) as server:
        print(f"Recetor em http://127.0.0.1:{PORT}{ENDPOINT}", flush=True)
        server.serve_forever()
```

Para executar no terminal:

```bash
umask 077
python3 -u "$HOME/.local/state/whatsapp-webhook-test/receiver.py"
```

No Linux com systemd de utilizador, o teste ficou a correr como serviço transitório. Inicie-o com a porta livre para o manter ativo depois de fechar o terminal.

```bash
systemd-run --user --unit=whatsapp-webhook-test \
  --property=UMask=0077 --property=Restart=on-failure --property=RestartSec=2 \
  "$(command -v python3)" -u "$HOME/.local/state/whatsapp-webhook-test/receiver.py"
systemctl --user status whatsapp-webhook-test.service
```

Depois de reiniciar o computador, execute de novo o `systemd-run`. Consulte as mensagens de arranque com `journalctl --user -u whatsapp-webhook-test.service`. Para terminar o teste, desative primeiro o webhook no painel e depois execute `systemctl --user stop whatsapp-webhook-test.service`.

O log contém o conteúdo das mensagens e fica no ambiente local. Mantenha o diretório privado e guarde o `API_TOKEN`, a sessão WhatsApp, o log e os ficheiros descarregados fora do Git.

## Verificar a entrega

A sonda do recetor confirma que a porta está acessível. Para acompanhar o JSON antes do primeiro evento, crie o log com permissões privadas e use `tail`.

```bash
curl --silent --show-error --fail --output /dev/null --write-out 'HTTP %{http_code}\n' \
  http://127.0.0.1:8787/health

umask 077
webhook_log="$HOME/.local/state/whatsapp-webhook-test/events.jsonl"
touch "$webhook_log"
tail -f "$webhook_log"
```

Um POST de diagnóstico direto confirma que o Python recebe e grava o JSON. O parâmetro `origem=diagnostico-receptor` permite identificá-lo no log.

```bash
curl --silent --show-error --fail --write-out 'HTTP %{http_code}\n' \
  --header 'Content-Type: application/json' \
  --header 'Idempotency-Key: 59fdbaf5-5efe-4e42-9ba9-661dd2bd0499' \
  --data-binary @- 'http://127.0.0.1:8787/webhooks/whatsapp?origem=diagnostico-receptor' <<'JSON'
{
  "type": "chat.message.received",
  "id": "59fdbaf5-5efe-4e42-9ba9-661dd2bd0499",
  "message": {
    "id": "mensagem-de-diagnostico",
    "chatJid": "120363012345678901@g.us",
    "sender": null,
    "timestamp": 1780000000000,
    "type": "text",
    "text": "Diagnóstico HTTP do recetor",
    "mediaMime": null,
    "mediaName": null
  }
}
JSON
```

Para validar o percurso completo, envie de outro número uma mensagem para a conta ligada ou para um grupo em que ela participe. Procure a mesma mensagem em **Conversas** e uma linha no log com `path` igual a `/webhooks/whatsapp?origem=teste-real`. O painel deve mostrar a entrega concluída com HTTP 204. Depois de processar todas as entregas, o contador fica a zero.

### Como ler um evento

| Campo | Significado |
| --- | --- |
| `receivedAt` | Instante em UTC em que o Python recebeu o POST. Pertence ao log do recetor. |
| `httpStatus` e `path` | Resposta do Python e caminho do pedido, incluindo os parâmetros fixos. |
| `idempotencyKey` e `event.id` | Mesmo identificador, reutilizado em todas as tentativas do evento. |
| `event.type` | `chat.message.received`. |
| `event.message.id` e `chatJid` | Identificadores da mensagem e da conversa. Use ambos para descarregar um anexo. |
| `event.message.sender` e `timestamp` | Remetente quando disponível e data da mensagem em milissegundos Unix. |
| `event.message.type` | Tipo em Conversas. O contrato prevê `text`, `image`, `audio`, `video`, `document`, `sticker`, `location`, `contact` e `unsupported`. |
| `event.message.text` | Texto da mensagem ou legenda, quando existe. Uma imagem sem legenda pode ter `""`. |
| `event.message.mediaMime` e `mediaName` | Tipo MIME e nome do ficheiro quando disponíveis. Podem ser `null`. |

A fila guarda novas mensagens recebidas pelo fluxo normal, incluindo as entregues depois de uma reconexão. As mensagens próprias, os duplicados, o histórico importado, as edições e as reações ficam fora do fluxo do webhook. O formato integral está descrito no [contrato da API](api-rest.md#webhook-de-mensagens-recebidas).

## Descarregar imagem, áudio, vídeo ou documento

O POST transporta os metadados. Para obter os bytes, faça `GET /api/chat/media` no servidor da aplicação com o token Bearer. Use `event.message.chatJid` como `jid` e `event.message.id` como `id`. Para obter uma miniatura JPEG de uma imagem, acrescente `thumbnail=1`.

Uma linha de log sobre uma imagem JPEG sem legenda nem nome tem esta estrutura, com valores fictícios.

```json
{
  "receivedAt": "2026-12-25T10:00:00.203000+00:00",
  "httpStatus": 204,
  "path": "/webhooks/whatsapp?origem=teste-real",
  "idempotencyKey": "d76ca438-b358-4d24-8eb4-094ad69cc54a",
  "event": {
    "type": "chat.message.received",
    "id": "d76ca438-b358-4d24-8eb4-094ad69cc54a",
    "message": {
      "id": "imagem-exemplo-1",
      "chatJid": "120363012345678901@g.us",
      "sender": null,
      "timestamp": 1798192800000,
      "type": "image",
      "text": "",
      "mediaMime": "image/jpeg",
      "mediaName": null
    }
  }
}
```

O exemplo em Bash usa `curl` e `jq`. Lê o último evento JPEG do log local e guarda um ficheiro `imagem.*.jpg` no mesmo diretório. Para descarregar outro evento, selecione a linha correspondente e use um nome adequado ao seu MIME. Se `mediaName` vier como `null`, escolha um nome local, por exemplo o ID da mensagem seguido de `.jpg` para `image/jpeg`.

```bash
umask 077
read -rsp 'Token da API: ' API_TOKEN
printf '\n'
whatsapp_api='http://127.0.0.1:3000'
webhook_log="$HOME/.local/state/whatsapp-webhook-test/events.jsonl"

wa_api() {
  printf 'Authorization: Bearer %s\n' "$API_TOKEN" |
    curl --silent --show-error --fail --header @- "$@"
}

download_last_jpeg() {
  local event jid message_id session_id target
  event=$(jq -c 'select(.path == "/webhooks/whatsapp?origem=teste-real"
    and .event.message.type == "image"
    and .event.message.mediaMime == "image/jpeg")' "$webhook_log" | tail -n 1)
  if [[ -z "$event" ]]; then
    printf '%s\n' 'Nenhum evento JPEG no log.' >&2
    return 1
  fi
  jid=$(jq -er '.event.message.chatJid' <<< "$event") || return
  message_id=$(jq -er '.event.message.id' <<< "$event") || return
  session_id=$(wa_api "$whatsapp_api/api/status" | jq -er '.sessionId') || return

  target=$(mktemp "$HOME/.local/state/whatsapp-webhook-test/imagem.XXXXXXXX.jpg") || return
  if wa_api --get "$whatsapp_api/api/chat/media" \
    --header "X-WhatsApp-Session: $session_id" \
    --data-urlencode "jid=$jid" --data-urlencode "id=$message_id" \
    --output "$target"; then
    printf 'Imagem guardada em %s\n' "$target"
  else
    rm -- "$target"
    return 1
  fi
}

download_last_jpeg
unset API_TOKEN
```

O download usa a conta ligada. Se a conta mudar durante a operação, a API devolve HTTP 409 com `X-Session-Changed: 1`. Confirme a conta antes de repetir. HTTP 404 indica que a multimédia está indisponível para o par de identificadores indicado. O download é interrompido ao exceder 25 MiB, com HTTP 413, ou ao atingir o prazo `EXTERNAL_TIMEOUT_MS`, com HTTP 504. Pode repetir o download após uma resposta 502, 503 ou 504. Ao automatizar o download, grave o evento e confirme a sua receção antes de processar os ficheiros em segundo plano.

## Fila e diagnóstico

| Situação | Comportamento |
| --- | --- |
| HTTP `2xx` | Termina a entrega. O recetor do exemplo responde `204`. |
| SQLite temporariamente bloqueado ao guardar a resposta | Volta a tentar guardar a resposta do recetor. A entrega mantém-se em curso durante essa espera. |
| Rede, timeout, HTTP `408`, `429` ou `5xx` | Repete com o mesmo `Idempotency-Key`. A espera começa em 5 segundos, duplica até ao limite de uma hora e termina 24 horas após a entrada na fila. Cada pedido tem até 10 segundos. |
| Redirecionamento, destino barrado ou outro erro HTTP | Termina a entrega com falha. A aplicação valida o destino em cada tentativa. |
| Valor ativo indisponível (`credentials`) | Termina a entrega com falha sem fazer o POST. Verifique a chave privada ou substitua os valores das entradas ativas. |
| A aplicação reinicia | Retoma as entregas ainda válidas em `data/chat.sqlite`. |
| Credenciais ou cabeçalhos mudam | Cancela os pedidos em curso e usa a nova configuração nas entregas pendentes com o mesmo `Idempotency-Key`. Uma resposta `2xx` já recebida continua a ser gravada. |
| O webhook é desativado ou o URL muda | Cancela as entregas pendentes do destino anterior. Um pedido que já chegou ao recetor pode ainda ser processado. |

Em **Configurações → Conversas**, use o contador e o resultado da última tentativa para localizar o problema. Pela API, `pending` é o número de entregas pendentes e `lastAttempt` contém `result`, `status`, `error` e `at` em milissegundos Unix. O valor `null` em `lastAttempt` indica que ainda não houve uma tentativa para o destino atual.

- Se a mensagem falta em **Conversas**, confirme a ligação da conta e se o teste foi enviado de outro número.
- Se a mensagem está em **Conversas** e a fila tem pendências, verifique o resultado da última tentativa, o URL guardado e a sonda `/health`.
- Se aparece `destination`, confirme o esquema, o anfitrião e a porta na lista de origens e reinicie a aplicação depois de corrigir o ambiente.
- Se o painel indica HTTP 204, procure a linha com `origem=teste-real` no `events.jsonl` do recetor que recebeu o pedido.

## Validação realizada

Em 28 de dezembro de 2026, o recetor HTTP local devolveu 204 ao pedido de diagnóstico. Uma mensagem real de texto de um grupo apareceu em **Conversas** e no log. O painel confirmou a entrega com 204 e zero pendências. Um evento real de imagem trouxe `type: image`, `mediaMime: image/jpeg` e `mediaName: null`. A API devolveu um JPEG de 492 096 bytes, guardado com o ID da mensagem e a extensão `.jpg` no diretório privado do teste.

Os testes automatizados verificam entrega individual e de grupo, reconexão, duplicados, exclusões do fluxo, timeout, novas tentativas com o mesmo ID, recuperação da fila, cancelamento e isolamento entre contas. Execute `npm test` para os testes de API e serviço, `npm run test:panel` para a página de Configurações e `npm run test:chat` para a interface de Conversas.
