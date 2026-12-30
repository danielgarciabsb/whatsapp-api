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
