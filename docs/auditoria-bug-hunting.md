# Auditoria de segurança e correção

A auditoria partiu do commit `0cde98b` num checkout dedicado à branch `bug_hunting`. A versão auditada foi a que estava commitada. O âmbito incluiu o painel e as conversas em Chromium, as rotas do Fastify, a alimentação e persistência das filas em SQLite, a integração WhatsApp via Baileys, os webhooks, o lockfile npm e os manifestos de execução.

## Achados e validação

| Severidade | Causa raiz e consequência | Correção e evidência |
| --- | --- | --- |
| Alta | A rotação da chave invalidava as sessões do painel. As transmissões SSE autenticadas por chave REST permaneciam abertas. A API também podia prosseguir com uma credencial revogada depois da leitura do corpo ou de uma espera pelo SQLite. | A rotação encerra as transmissões do acesso anterior. A API volta a verificar a autorização após validar o corpo e antes das escritas sujeitas a repetição. Os testes confirmaram o encerramento do fluxo, a abertura de um novo fluxo com a nova chave, a resposta 401 às operações pendentes e a ausência de escrita em SQLite. |
| Média | Uma sessão anónima podia alterar os métodos de acesso sem apresentar uma credencial se os valores guardados ficassem iguais. Isso permitia alterar as regras de acesso e reativar credenciais Basic guardadas. | O servidor exige o `API_TOKEN` atual para alterações a partir de uma sessão anónima. O formulário pede essa confirmação. A API foi testada com opções inalteradas, credenciais guardadas, chave ausente, incorreta e correta. O Chromium verificou a visibilidade do campo e a reativação. |
| Média | A fila do webhook podia conservar em memória a entrega com a legenda e os metadados anteriores após uma mensagem passar a visualização única. | A transação redige a fila e, depois do commit, cancela a tentativa em curso que ainda aguarda confirmação. Um recetor HTTP local confirmou o reenvio com o mesmo identificador e os campos privados removidos. |
| Média | A geração de miniaturas enviava bytes recebidos a um descodificador genérico e podia voltar a pedir a multimédia depois de uma alteração do estado da mensagem. | O servidor admite JPEG, PNG e WebP para miniaturas e revalida o estado da mensagem. O caminho de miniaturas recusa o consumo de multimédia de visualização única. Os testes verificaram uma miniatura raster embutida, a alternativa raster, a rejeição de um SVG de teste e as restrições de visualização única. |
| Média | A alteração e remoção de entregas de uma mensagem exigiam percorrer as entradas da conta e inspecionar o JSON de cada linha. | Um índice de expressão usa a conta e o ID da mensagem. Em SQLite em memória com 30.000 entregas de teste, `EXPLAIN QUERY PLAN` confirmou a procura pelos dois critérios. Cem consultas representativas passaram de 998,5 ms para 0,2 ms nesse ensaio. A migração de dados anteriores, o isolamento entre contas e `PRAGMA integrity_check` foram verificados. |
| Baixa | O navegador podia reutilizar uma resposta de avatar em cache durante uma hora, desencontrada da evolução das permissões no servidor. | Os avatares usam `Cache-Control: no-store`. O Chromium obteve 200 com sessão válida, 409 com associação diferente e 401 sem autorização. Também passou o teste de reutilização visual dos avatares durante a navegação no painel. |
| Baixa | Uma falha temporária ao carregar uma miniatura de citação ficava guardada até fechar a vista. | O frontend permite nova tentativa após falhas transitórias e descarta resultados de pedidos cuja entrada de cache foi removida. O Chromium verificou a recuperação após um 503 simulado e a apresentação da miniatura. |
| Baixa, reforço | A API AES-GCM delegava à biblioteca o tamanho da etiqueta de autenticação. | A cifragem e a decifragem declaram explicitamente os mesmos 16 bytes já usados no armazenamento. Os testes do webhook validaram a persistência, leitura e entrega de credenciais. O alerta correspondente do Semgrep desapareceu. |
| Baixa, testes | Um cenário do painel usava um tipo de credencial inválido na fixture. Outras verificações dependiam do momento em que o diálogo fechava ou a configuração de acesso acabava de carregar. | A fixture passou a usar o tipo do contrato do webhook. Os testes de rotação e de reativação aguardam o estado interativo do formulário. Os cenários passaram em Chromium. |

## Resultado consolidado

Os 627 cenários tiveram resultado positivo, incluindo os retestes focalizados do painel.

- Compilação TypeScript e 276 testes automatizados de API, SQLite e regras de negócio.
- 52 testes de carga, concorrência, recuperação e limites.
- 253 testes do painel em Chromium, executados em quatro grupos.
- 46 testes de Conversas em Chromium.
- Semgrep aplicou 84 regras a 69 ficheiros. O alerta restante aponta para a inserção de um valor Base64URL gerado no servidor num atributo HTML fixo e foi classificado como falso positivo após verificar a origem e o formato do valor.
- `npm audit` devolveu zero avisos, incluindo as dependências de desenvolvimento. `npm audit signatures` verificou 141 assinaturas de registo e 52 atestações. [Referência npm](https://docs.npmjs.com/cli/commands/npm-audit/)
- `docker compose config --quiet` validou a configuração com uma chave fictícia. O manifesto Kubernetes foi analisado e confirmou execução sem root, sem token da conta de serviço montado, com raiz só de leitura e sem capacidades adicionais.
- A validação de destinos do webhook inclui restrição de endereços, reutilização dos resultados DNS verificados e recusa de redirecionamentos. Os testes do recetor local e da fila cobriram essas restrições. [Referência OWASP para SSRF](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

## Ficheiros modificados

| Área | Ficheiros |
| --- | --- |
| Frontend e documentação de acesso | [app.js](../public/app.js), [chat.js](../public/chat.js), [panel.html](../public/panel.html), [README.md](../README.md) |
| API, permissões e integração | [api.ts](../src/api.ts), [panel-auth.ts](../src/panel-auth.ts), [chat.ts](../src/chat.ts), [images.ts](../src/images.ts), [chat-webhook.ts](../src/chat-webhook.ts), [chat-webhook-delivery.ts](../src/chat-webhook-delivery.ts) |
| Testes | [app.test.mjs](../test/app.test.mjs), [chat.test.mjs](../test/chat.test.mjs), [chat-ui.mjs](../test/chat-ui.mjs), [panel.mjs](../test/panel.mjs) |
| Relatório | [auditoria-bug-hunting.md](auditoria-bug-hunting.md) |

## Limites e riscos residuais

- A integração WhatsApp foi exercitada com sockets simulados. A validação de Docker e Kubernetes foi estática. O ambiente não disponibilizava um daemon Docker ativo nem um cluster de teste.
- Um recetor de webhook pode já ter processado o corpo de um pedido quando o servidor cancela a entrega. Isso limita o efeito da redação às entregas que ainda podem ser interrompidas ou repetidas.
- O modo de painel aberto continua disponível por configuração e permite operações do painel a quem consegue aceder à instância.
- O teste de seleção tátil e por teclado em RTL falhou numa execução concorrente e passou isoladamente. A verificação aguarda agora a atualização esperada da caixa de seleção.

## Reauditoria de 30 de dezembro de 2026

A reauditoria foi executada na branch `bug_hunting` sobre `1df1525`, sem merges nem force push. O único estado inicial preservado foi a exclusão de `tarefas.md` no `.gitignore`. Os ensaios usaram dados sintéticos, SQLite temporário ou em memória, sockets WhatsApp simulados e recetores HTTP locais; não foram lidos `.env`, `data/` nem ligadas contas reais. A checklist local de 270 tarefas (245 originais e 25 de seguimento de cinco achados) permaneceu fora do índice e dos commits.

### Referência de ambiente e execução

- Linux x86_64, Node.js 22.22.2 (`engines: >=22.18`), npm 12.0.0, SQLite 3.51.2, Playwright 1.60.0/Chromium 1223.
- Compilação TypeScript: `npm run build` e `npx --no-install tsc -p tsconfig.json --noEmit` com código 0.
- Bateria final: `npm test` 306 aprovados/0 falhas; `npm run test:panel` 261/0; `npm run test:chat` 54/0; `npm run test:load` 52/0.
- Cadeia de fornecimento: `npm audit` e `npm audit --omit=dev` com 0 avisos; `npm audit signatures` com 141 assinaturas e 52 atestações verificadas.
- Contentor: imagem construída a partir de cópia isolada sem `.env`/`data/`, executada com utilizador 1000, raiz só de leitura, capacidades retiradas e volume temporário; `/health/live` e `/health/ready` responderam 200, `/api/status` 401 sem chave e 200 com chave, encerramento com código 0. `sharp` confirmou descodificação PNG dentro da imagem.
- Compose: `docker compose config --quiet` validado numa cópia isolada com token fictício. Kubernetes: `kubectl kustomize k8s` produziu cinco recursos válidos; validação estática, sem aplicar ao cluster. Semgrep não está instalado; a análise estática usou `tsc --noEmit`, revisão de código, rotas registadas pelo Fastify e testes automatizados.

### Achados corrigidos nesta reauditoria

| Código | Gravidade | Causa raiz e consequência | Correção e prova | Commit |
| --- | --- | --- | --- | --- |
| F01 | Crítica | Eventos externos `protocolMessage` e `messages.update` de edição/revogação aplicavam a alteração a qualquer mensagem existente sem verificar se o autor coincidia com o remetente armazenado. Um participante podia alterar o texto ou apagar/redigir mensagens de outra pessoa na cópia local. | `src/chat.ts` compara `fromMe` e identidades (participante, alternativas e JID canónico) antes de editar ou remover; mensagens legítimas do autor continuam a funcionar. Teste sintético em `test/chat.test.mjs` cobriu grupo, edição, revogação, autor forjado e autor legítimo, com falha antes e sucesso depois; fixtures de `messages.update` receberam o participante real. | `4b46b1d`, `5858b8f` |
| F02 | Alta | `config.ts` convertia com `Number()` variáveis vazias/espaços em 0 e aceitava hexadecimal ou notação científica; `SEND_INTERVAL_MS=` desativava silenciosamente o intervalo de proteção. `PORT` também aceitava valores não decimais. | `src/config.ts` exige dígitos decimais para inteiros definidos e `src/server.ts` aplica a mesma regra a `PORT`, preservando valores por omissão apenas quando a variável está ausente. Teste de regressão em `test/app.test.mjs` cobre vazio, espaços, hexadecimal, científico, negativo, limites válidos e arranque com `PORT` inválido. | `cb7a5c3` |
| F03 | Alta | Ao receber uma nova associação PN para um LID já associado, o alias mudava mas o histórico já fundido ficava no PN anterior, duplicando conversas e perdendo mensagens, recibos e multimédia da vista ativa. | `src/chat.ts` conserva o PN anterior como identidade própria, funde o histórico anterior no novo PN e evita remapear o alias do PN antigo. Teste em `test/chat.test.mjs` confirma conversa, mensagens, nova mensagem e download de multimédia após a realocação. | `4b46b1d` |
| F04 | Média | O calendário do painel limitava a seleção a dez anos após o ano atual; um agendamento válido em 2045 abria com o ano em branco e navegação desativada. | `public/datepicker.js` expande o intervalo de anos para incluir o valor selecionado, mantendo o intervalo padrão para novos agendamentos. Teste Playwright em `test/panel.mjs` abre um picker com 2045, verifica seleção, ano seguinte e navegação até 2055. | `36035be` |
| F05 | Média | O OpenAPI marcava o corpo de `POST /api/chat/conversations/{jid}/typing` como obrigatório embora o servidor aceite pedido sem corpo, e a referência HTTP descrevia `delivery.headers[].name` com a regra de nomes de placeholders, contradizendo o exemplo e o servidor. | `src/api.ts` publica `requestBody.required: false` para `typing`, `docs/openapi.json` e `docs/referencia-http.md` foram alinhados e o teste de OpenAPI verifica ambos os pontos. | `02851c6` |

Os cincos achados geraram 25 tarefas de seguimento (`AUD-246`–`AUD-270`) nas fases de origem, com investigação, correção, teste, validação e documentação concluídas. O total final da checklist é 270 tarefas (199 críticas, 58 altas e 13 médias).

### Riscos residuais e decisões

- Semgrep não está disponível no ambiente; a revisão estática recorreu a TypeScript estrito e à bateria automatizada. A imagem `node:22-bookworm-slim` não está fixada por digest, embora o lockfile e as assinaturas npm tenham sido verificados.
- A integração WhatsApp continua validada apenas com sockets simulados; não foi associada qualquer conta real. O cluster Kubernetes atendido pelo `kubectl` não foi modificado: a validação ficou estática e o Compose/Docker foram exercitados em ambiente descartável.
- O `HEAD` automático das rotas `GET` executa o handler sem devolver corpo; em `/api/chat/media` um `HEAD` de multimédia normal pode preencher a cache, enquanto `HEAD` de visualização única devolve 404 sem consumir. O comportamento foi registado como limitação de método automático, não como alteração de contrato.
- `StorageUsage` assume que as três bases SQLite partilham a diretoria de dados usada pelo servidor (`data/`); configurações programáticas com diretórios separados não são suportadas pelo comando de instalação. A limpeza de ficheiros de cache com `channels` em memória e o caso de `.env` preexistente vazio em `npm run setup` ficaram registados como limitações de configuração fora do fluxo suportado.
- O relatório anterior e os códigos R01–R09 foram mantidos como referência histórica; os resultados desta execução constam nesta secção e na checklist local.
