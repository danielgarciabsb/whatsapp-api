# Auditoria da branch bug_hunting

Base `639b475`. As correções estão em `7a816a3`, `2706e1e` e `ae16776`. A validação usou contas simuladas, bases temporárias e um recetor HTTP local. A [auditoria anterior](auditoria.md) descreve as correções que já faziam parte da base.

## Correções previstas

| Prioridade | Causa e comportamento reproduzido | Correção e evidência | Ficheiros e commit |
| --- | --- | --- | --- |
| P1 | Conversas aceitava a existência do ficheiro como prova de um download completo. Após uma falha de escrita, o pedido seguinte devolvia 200 com três bytes. A cache de uma imagem enviada tinha o mesmo problema. | A escrita usa um temporário privado e renomeação atómica. O download falhado devolve 503, incluindo na variante HD. O pedido seguinte devolve todos os bytes e a cópia pronta é servida depois de reiniciar. O envio devolve o mesmo recibo em pedidos repetidos, com uma única submissão. | [chat.ts](../src/chat.ts), [atomic-file.ts](../src/atomic-file.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | O seletor CSS dos controlos offline também ocultava o aviso e a ação **Atualizar** quando uma conta associada perdia a ligação. | O aviso fica visível durante a interrupção e a reconexão. O QR aparece na primeira associação. A ação consulta o estado e deixa retomar o rascunho quando a mesma conta volta a ligar. Verificado a 1440 e a 320 píxeis, incluindo árabe em RTL. | [app.js](../public/app.js), [style.css](../public/style.css), [panel.mjs](../test/panel.mjs), `7a816a3` |
| P2 | O esquema aceitava um segundo intercalar e a conversão para ISO lançava uma exceção. Cada um dos dois filtros devolvia 500 quando usado isoladamente. | Cada limite inválido devolve 400 no formato habitual. Os testes confirmam intervalos invertidos, instantes equivalentes com desvios UTC diferentes e os limites inclusivo de início e exclusivo de fim. | [channels.ts](../src/channels.ts), [app.test.mjs](../test/app.test.mjs), `2706e1e` |
| P2 | A escrita na cache de reenvio criava o ficheiro antes de o registar para limpeza. Uma falha após três bytes deixava-o órfão. | A cache reutiliza a escrita atómica. O temporário desaparece após a falha. Uma reversão SQLite preserva o ficheiro anterior. Uma nova tentativa guarda integralmente os bytes da imagem nova. | [image-cache.ts](../src/image-cache.ts), [atomic-file.ts](../src/atomic-file.ts), [app.test.mjs](../test/app.test.mjs), `2706e1e` |

## Falhas adicionais

| Prioridade | Causa e comportamento reproduzido | Correção e evidência | Ficheiros e commit |
| --- | --- | --- | --- |
| P1 | Uma queda após o início do envio em Conversas gerava 503 e era registada como anterior à submissão. Depois de reconectar e reiniciar, a mesma chave devolvia 201 e submetia a mensagem outra vez. | O estado segue a fase do envio. Após perda de confirmação, o pedido repetido devolve 409 com `submission=unknown` e continua a haver uma única submissão. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P1 | Durante a espera pela variante HD, uma troca de conta permitia devolver a cópia original ou iniciar outro download para a operação anterior. | O serviço confirma a sessão antes de tentar a alternativa e a API confirma-a novamente antes de devolver os bytes. Os testes com e sem cópia original verificam 409, o cabeçalho de mudança de sessão e a ausência de uma segunda consulta. | [chat.ts](../src/chat.ts), [api.ts](../src/api.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | Um erro de rede no download era interpretado como expiração. O anexo devolvia 404 mesmo depois de reiniciar. | A falha transitória devolve 502 e permite retomar. Uma expiração confirmada continua a devolver 404. Os testes comparam os bytes recuperados após reinício. | [whatsapp.ts](../src/whatsapp.ts), [api.ts](../src/api.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | Associar um LID ao número movia o anexo antes do commit. Uma reversão deixava a mensagem na morada anterior, sem o ficheiro. Uma falha remota tardia também invalidava a cópia recuperada. | A cópia é movida após a confirmação SQLite. Uma cópia pronta recupera também o registo canónico expirado e prevalece sobre um 410 tardio. Os testes verificam a reversão, o acesso pelos dois identificadores e a igualdade dos bytes. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | Apagar uma mensagem removia o ficheiro antes de a alteração SQLite ficar confirmada. Uma falha ao atualizar a pré-visualização repunha a mensagem, mas deixava-a sem anexo. | A eliminação física espera pelo commit. O teste verifica a cópia após reversão e confirma 404 e diretoria vazia após apagar com sucesso. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | Uma falha SQLite ao marcar a cópia como pronta deixava o ficheiro publicado sem metadados válidos. | A falha devolve 503 e remove a cópia. O pedido seguinte guarda e devolve os bytes completos. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs), `2706e1e` |
| P2 | Quando o bloqueio desaparecia antes de sair de Conversas, a condição de salvaguarda do rascunho passava a falsa e o compositor era limpo. | A conversa conserva o rascunho associado ao bloqueio até à retoma. O teste edita o texto depois do desbloqueio, passa pelo painel e recupera a versão mais recente sem submeter uma mensagem. | [chat.js](../public/chat.js), [chat-ui.mjs](../test/chat-ui.mjs), `ae16776` |

## Evidência e cobertura

- Os 14 testes direcionados de API e armazenamento falharam em `639b475` e passaram na revisão corrigida. O caso de leitura antiga usa uma cópia truncada com o estado pendente e pedidos concorrentes. Os testes de metadados e LID também forçam reversões SQLite.
- Os três testes de aviso e retoma do painel falharam na base. O ecrã inicial de QR passou. A revisão corrigida passou os quatro cenários.
- O caso adicional do rascunho após desbloqueio falhou antes da alteração e passou depois. Uma execução intermédia de Conversas apresentou uma falha intermitente no teste anterior de rascunho de grupo. O cenário original passou dez repetições isoladas. O teste agora aguarda a seleção da conversa antes de conferir o texto.
- A auditoria percorreu associação, autenticação do painel e REST, envio, agendamento, Conversas e webhooks. As baterias exercitam pedidos simultâneos, associação e troca de conta, expiração da autenticação, recuperação de resultados incertos, reinício e abertura de bases anteriores. Após uma resposta HTTP 503 do recetor local, foi antecipada a segunda tentativa na base temporária. O reinício restaurou sessão e conversa e o recetor devolveu 204 para o mesmo identificador e conteúdo.
- As bases de sessão, canais e Conversas devolveram `ok` em `integrity_check` e zero violações em `foreign_key_check` antes e depois do reinício. O teste de contrato comparou integralmente `/docs/json` com [openapi.json](openapi.json). O validador OpenAPI também aprovou o artefacto.
- O Compose passou a validação de configuração com um valor fictício. Os dois Services e o StatefulSet passaram o esquema estrito Kubernetes 1.37. O daemon Docker estava indisponível e o servidor Minikube excedeu o tempo de ligação. A construção e execução da imagem, o arranque num cluster e a entrega pelo WhatsApp real ficaram por validar.
- Numa cópia isolada, a instalação pelo ficheiro de bloqueio, a compilação e a remoção das dependências de desenvolvimento seguiram os comandos do Dockerfile. A verificação de reinício também passou com essas dependências de produção.
- O reinício com anexos persistidos foi verificado. A interrupção abrupta durante a publicação de um anexo ficou por exercitar.

## Testes e carga

Node.js 22.22.2, npm 12.0.0, Playwright 1.60.0 e Chromium.

| Comando | Resultado na revisão corrigida |
| --- | ---: |
| `npm test` | 195 testes aprovados |
| `npm run test:panel` | 240 testes aprovados |
| `npm run test:chat` | 35 testes aprovados |
| `npm run test:load` | 52 testes aprovados por execução |
| `npm audit` | 0 vulnerabilidades |

A comparação usa SQLite em disco, 40 rondas de 75 envios e a mesma afinidade de CPU. Foram feitas duas execuções por versão na sequência base, corrigida, corrigida e base.

| Medição por execução | Base `639b475` | Revisão `ae16776` |
| --- | ---: | ---: |
| p95 de admissão de 100 pedidos simultâneos | 120,4 e 145,3 ms | 129,5 e 127,6 ms |
| Aumento máximo de heap após aquecimento | 1,7 e 1,4 MiB | 1,6 e 1,4 MiB |
| Pico de RSS de um processo filho, incluindo compilação | 831,0 e 892,0 MiB | 824,5 e 817,2 MiB |
| Volume concluído | 3 000 em cada execução | 3 000 em cada execução |
| Pico de submissões simultâneas | 4 | 4 |
| Rajada de 1 000 com 100 lugares ocupados de 500 | 400 aceites, 600 recusados | 400 aceites, 600 recusados |

O p95 da revisão corrigida ficou dentro da variação observada na base. A amostra de duas execuções por versão limita a comparação. O heap corresponde ao processo de teste após recolha de lixo e o RSS inclui a compilação.

## Publicação

O histórico da [branch bug_hunting](https://github.com/danielgarciabsb/whatsapp-api/commits/bug_hunting) reúne a implementação, os testes e o relatório. A revisão antes do push abrangeu os ficheiros rastreados e as árvores de todos os commits a publicar, incluindo ficheiros substituídos ou removidos em commits posteriores.

## Continuação da auditoria

Base `0014942`. Os testes de regressão reproduziram as falhas com sockets simulados, bases temporárias e um recetor HTTP local. As correções estão em `fe7cef3`.

| Prioridade | Causa e comportamento reproduzido | Correção e evidência | Ficheiros |
| --- | --- | --- | --- |
| P1 | Um destinatário selecionado individualmente e através de um canal tinha apenas o canal como origem persistida. Ao retirar o contacto do canal, o agendamento perdia-o. | A origem individual fica registada na tarefa. O teste reinicia com o agendamento em pausa, altera o canal e confirma um envio para cada destinatário quando chega a hora. A migração conserva os destinos individuais que já eram identificáveis em bases anteriores. | [channels.ts](../src/channels.ts), [queue.ts](../src/queue.ts), [app.test.mjs](../test/app.test.mjs) |
| P2 | O download de anexos reconstruía uma chave sem o participante do grupo e usava o número canónico após associar um LID. A recuperação devolvia HTTP 404. | O pedido usa a chave original e guarda também o participante quando este vem fora da chave. A migração permite repetir uma vez o download de anexos antigos afetados. Foram comparados os bytes do grupo e da conversa associada por LID depois de reiniciar. | [chat.ts](../src/chat.ts), [whatsapp.ts](../src/whatsapp.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Se a associação de um LID recuperasse uma cópia durante outro download, a resposta concorrente podia substituí-la. Uma falha SQLite ao marcar a substituição como pronta eliminava a cópia recuperada. | O download volta a consultar o estado antes de publicar os bytes. O teste simula uma falha SQLite se houver substituição e confirma que ambos os pedidos recebem a cópia que já estava pronta. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Quando o SQLite ficava bloqueado depois de o recetor devolver 204, a fila podia repetir o POST. Alterar cabeçalhos durante a espera também descartava a confirmação. | A fila repete a gravação local e conserva a confirmação ao alterar cabeçalhos. Uma gravação atrasada mantém visível o resultado de uma tentativa mais recente. Os testes confirmam um POST por evento com e sem alteração de cabeçalhos. | [chat-webhook.ts](../src/chat-webhook.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Um pedido de logout que aguardava uma reconexão devolvia o erro dessa reconexão e interrompia a limpeza das credenciais locais. | Após a falha de reconexão, o logout remove as credenciais e as chaves locais e abre uma nova sessão por associar. O teste verifica `remoteLogoutRequested: false` e a ausência das chaves simuladas. | [whatsapp.ts](../src/whatsapp.ts), [app.test.mjs](../test/app.test.mjs) |

Em lotes antigos com origem individual e de canal sobrepostas, a escolha individual não era guardada e pode não ser recuperável após a migração. Uma paragem entre a resposta do recetor e a gravação no SQLite ainda pode exigir nova entrega com o mesmo `Idempotency-Key`.

As verificações de reinício passaram nas bases temporárias de sessão, canais e Conversas, com `integrity_check` igual a `ok` e zero violações em `foreign_key_check`. O OpenAPI servido coincide com o artefacto versionado. A configuração Compose e os manifestos Kubernetes 1.37 voltaram a passar a validação. A entrega real pelo WhatsApp e a execução em Docker e Kubernetes continuam por validar.

| Comando | Resultado nesta revisão |
| --- | ---: |
| `npm test` | 203 testes aprovados |
| `npm run test:panel` | 240 testes aprovados |
| `npm run test:chat` | 35 testes aprovados |
| `npm run test:load` | 52 testes aprovados |
| `npm audit` | 0 vulnerabilidades |

Os 240 testes do painel foram também repetidos sobre a compilação final em quatro grupos de 60. Os testes direcionados incluem a migração de agendamentos e anexos, a reconexão interrompida e as duas variantes do bloqueio SQLite no webhook.

Nos testes de admissão e carga continuada executados em sequência com a mesma afinidade de CPU, o p95 de 100 pedidos foi 125,3 ms na base e 131,0 ms na revisão corrigida. O aumento máximo de heap após aquecimento foi de 1,2 MiB e 1,1 MiB, respetivamente. Cada versão concluiu 3 000 envios e atingiu um pico de quatro submissões simultâneas. Uma execução por versão permite verificar o volume e os limites, com amostra insuficiente para concluir uma tendência de desempenho.

## Auditoria a partir de `ca21321`

A revisão abrangeu o painel, Conversas, autenticação, contrato REST e OpenAPI, fila e agendamentos, as três bases SQLite, comunicação Baileys, entrega de webhooks, dependências e configuração de contentores. Os cenários de escrita usaram bases temporárias, contas simuladas e recetores HTTP locais.

| Prioridade | Causa e efeito observados | Correção e validação | Ficheiros |
| --- | --- | --- | --- |
| P1 | As consultas assíncronas de Conversas confiavam apenas na sessão à entrada. Uma consulta de membros de grupo que atravessava a troca de conta podia devolver HTTP 200 com o histórico anterior. | A listagem, o histórico, os recibos, o perfil, os avatares e a multimédia confirmam a sessão também no fim. O teste atrasou a consulta do grupo, associou outra conta e confirmou HTTP 409, `X-Session-Changed` e uma nova consulta sem as mensagens anteriores. | [api.ts](../src/api.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P1 | Um evento Baileys que encontrasse o SQLite ocupado era descartado. As atualizações de várias mensagens podiam ainda ficar parcialmente aplicadas. | Cada evento de escrita passou a correr numa transação com repetição para SQLite ocupado. As notificações e a ativação do webhook aguardam o commit. Um bloqueio temporário reproduziu a perda e, após a correção, confirmou uma mensagem e uma única contagem de não lidas mesmo com repetição do evento. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P1 | Se o WhatsApp aceitasse um envio ou as marcas de leitura durante um bloqueio SQLite, o pedido podia voltar com HTTP 503 e deixar o resultado local por confirmar. | Após a operação remota, só a gravação local é repetida, com validação da sessão. Aplicado também a arquivo, reações e ações sobre mensagens. Os testes confirmaram o mesmo ID depois de repetir a chave de envio e uma única chamada remota para marcar como lida. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | O progresso persistido consultava o valor anterior da coluna. O primeiro bloco podia terminar a sincronização por causa de `isLatest` e uma importação parcial podia alterar a percentagem global. | O progresso usa o valor do bloco recebido e exclui importações a pedido e eventos sem percentagem. O teste mantém 50% durante os eventos parciais e confirma a conclusão no bloco de 100%. [Semântica de UPDATE no SQLite](https://sqlite.org/lang_update.html) | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | O compositor associava uma resposta pendente apenas ao JID. Ao regressar à mesma conversa, um erro do envio anterior substituía o novo rascunho. | A resposta fica associada à operação e à abertura da conversa. O compositor bloqueia a edição enquanto aguarda a própria operação. O teste regressou à mesma conversa, recebeu o erro tardio e enviou uma única vez o novo texto. | [chat.js](../public/chat.js), [chat-ui.mjs](../test/chat-ui.mjs) |
| P2 | As notificações de atualização recarregavam apenas a página recente. Uma edição ou eliminação recebida para uma página antiga já aberta permanecia desatualizada no ecrã. | As atualizações relevantes recarregam até ao limite já apresentado. O teste editou e apagou uma mensagem da segunda página e verificou a atualização sem duplicar as mensagens mais recentes. | [chat.ts](../src/chat.ts), [chat.js](../public/chat.js), [chat-ui.mjs](../test/chat-ui.mjs) |
| P2 | A edição de um agendamento decidia a personalização só pela igualdade do texto. Ignorava alterações explícitas na API e, no painel, podia pedir uma prévia de placeholders que o texto original tratava como literais. | A API aplica opções explícitas mesmo com texto igual. Uma edição apenas do horário ou dos anexos conserva a personalização guardada. Os testes verificaram ativação, desativação e preservação por API, e guardaram um novo horário com texto literal no painel móvel. | [queue.ts](../src/queue.ts), [app.js](../public/app.js), [library.js](../public/library.js), [app.test.mjs](../test/app.test.mjs), [panel.mjs](../test/panel.mjs), [api-rest.md](api-rest.md) |
| P3 | O índice da listagem filtrava pela conta e percorria conversas do estado oposto até encontrar a quantidade pedida. | O índice passou a incluir o estado de arquivo, incluindo valores nulos de bases antigas. O teste verificou o plano SQLite e a ordenação de 500 conversas por estado após reiniciar. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P3 | O Compose não encaminhava `LOG_HTTP` para o serviço. | A configuração renderizada confirma `true` quando ativado e mantém o valor predefinido `false`. | [compose.yaml](../compose.yaml) |

### Resultados

| Verificação | Resultado |
| --- | --- |
| `npm test` | 210 aprovados. O OpenAPI servido coincide com o ficheiro versionado. |
| `npm run test:panel` e regressão direcionada de edição | 240 aprovados na execução completa e uma nova regressão aprovada separadamente. |
| `npm run test:chat` | 37 aprovados. |
| `npm run test:load` | 52 aprovados. O p95 de 100 admissões foi 78,9 ms. O cenário continuado concluiu 3 000 envios e atingiu quatro submissões simultâneas. |
| `npm audit`, `npm audit --omit=dev` e `npm ls --all` | Zero vulnerabilidades reportadas e árvore de dependências válida. |
| SQLite e arranque de produção | Instalação pelo lockfile, compilação e remoção das dependências de desenvolvimento. Dois arranques com socket simulado, sondas e rotas HTTP 200. As três bases passaram `integrity_check`, `foreign_key_check` e a verificação de permissões. |
| Pesquisa de conversas arquivadas | Em 40 consultas por versão sobre 50 mil conversas sintéticas, das quais 400 arquivadas, a mediana da consulta SQLite passou de 5,13 ms para 0,18 ms. A medição cobre a consulta isolada. |
| Navegadores | Chromium a 320 píxeis em árabe e Firefox a 1024 píxeis em português. Confirmados autenticação, histórico, tema escuro e ausência de deslocamento horizontal. |
| Infraestrutura | Configuração Compose válida. Os dois Services e o StatefulSet passaram validação estrita do esquema Kubernetes 1.37.4. |

### Limites da validação

A entrega real de mensagens, os recetores externos e a execução num cluster Kubernetes ficaram por verificar. O daemon Docker estava indisponível e o WebKit não arrancou por falta de bibliotecas nativas. Os testes de SQLite cobrem bloqueios transitórios durante a janela de repetição. Uma paragem entre a aceitação remota e a gravação local pode continuar a deixar um resultado incerto.

As correções estão nos commits `af5c6ef`, `d1e0776` e `578b462` da branch `bug_hunting`.

## Auditoria a partir de `bd8a587`

Foram revistos o painel e Conversas, o backend REST, autenticação, paginação e eventos, persistência SQLite, agendamentos, webhook, dependências e infraestrutura. A validação usou dados fictícios, sockets simulados e recetores HTTP locais.

| Prioridade | Causa e efeito observados | Correção e validação | Ficheiros |
| --- | --- | --- | --- |
| P1 | O lockfile mantinha Baileys 7.3.0. O fornecedor publicou correções para autorização de reenvios, privacidade de logs, miniaturas de vídeo, limites da importação e histórico de grupos. O `npm audit` inicial reportava zero alertas para a árvore instalada. | Baileys 7.3.1 foi instalado no mesmo pacote npm. A instalação limpa, a compilação, o arranque com o socket simulado e as suítes passaram com a versão atualizada. [Notas de segurança do Baileys](https://baileys.wiki/release-notes/v7-3-1) | [package.json](../package.json), [package-lock.json](../package-lock.json) |
| P1 | A fusão entre LID e número podia recuperar mensagens e bytes apagados localmente. Uma exclusão recebida antes da mensagem também se perdia, e a fusão podia preferir uma cópia visível de um ID já apagado noutro dispositivo. | As exclusões são guardadas por ID e respeitadas ao importar e fundir registos. A limpeza de anexos aguarda o commit. Os testes confirmaram que o histórico antigo continua ausente após reiniciar, que os anexos rejeitam a leitura, que mensagens novas são preservadas e que uma cópia apagada prevalece sobre a visível. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Um download em curso continuava a consultar o JID antigo depois de o registo migrar para o número, devolvendo HTTP 404. | A confirmação e a cache usam o endereço canónico atual. O teste confirmou os mesmos bytes pelos dois identificadores após reiniciar e uma só consulta remota. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Um envio com `replyTo` indisponível era aceite e chegava ao destinatário sem a citação. | A validação da citação ocorre imediatamente antes da submissão. Uma nova tentativa inválida devolve HTTP 404 com `submission=not_submitted`. O teste confirmou zero envios nesse caso e o mesmo ID numa repetição válida após apagar a mensagem citada. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs), [api-rest.md](api-rest.md) |
| P2 | Reiniciar durante a primeira importação deixava `syncing` ativo no SQLite. O temporizador do processo anterior já não podia terminar a sincronização. | O arranque limpa o estado de execução interrompida e conserva a preferência e o progresso guardados. O teste reiniciou aos 50%, confirmou a disponibilidade do histórico e verificou que voltar a abrir a vista não iniciou outra reconexão. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Cada evento SSE reiniciava o temporizador da interface. Um fluxo contínuo adiava indefinidamente a atualização da lista. | O primeiro evento agenda a atualização e os seguintes são agrupados numa janela de 350 ms. O caso de eventos a cada 35 ms passou em Chromium e Firefox. | [chat.js](../public/chat.js), [chat-ui.mjs](../test/chat-ui.mjs) |
| P3 | Cada mensagem com um LID já resolvido reescrevia a associação e voltava a executar a fusão. | A associação só é gravada quando muda. Continua a ser possível fundir uma conversa legada que ainda esteja no endereço antigo. A medição SQLite passou de 20 para uma gravação do LID em 20 mensagens. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |

| Verificação | Resultado |
| --- | --- |
| Compilação e `node --test test/*.test.mjs` | 217 aprovados, incluindo o contrato OpenAPI, as corridas de armazenamento e a entrega simulada do webhook. |
| Painel Playwright, em quatro grupos | 241 aprovados. |
| Conversas Playwright | 38 aprovados em Chromium. Dois casos de histórico em tempo real repetidos com sucesso em Firefox. |
| Carga | 52 aprovados. O p95 de 100 admissões foi 71,9 ms. O cenário continuado concluiu 3 000 envios, com pico de quatro submissões simultâneas e aumento máximo de heap de 1,6 MiB após aquecimento. |
| Dependências | Baileys 7.3.1 confirmado. `npm audit` e `npm audit --omit=dev` reportaram zero vulnerabilidades. `npm ls --all` concluiu com sucesso. |
| Arranque e persistência | Instalação limpa, compilação e remoção das dependências de desenvolvimento. Cinco rotas HTTP responderam com 200 em dois arranques com socket simulado. As três bases passaram a verificação de integridade, chaves estrangeiras e permissões. |
| Infraestrutura | Compose válido e dois Services e um StatefulSet aprovados pelo esquema estrito Kubernetes 1.37.4. |

Para preservar mensagens novas cujo timestamp coincide com o segundo da exclusão, a fusão usa o ID quando o timestamp é ambíguo. A entrega real pelo WhatsApp e por recetores externos, a execução Docker e um rollout Kubernetes continuam pendentes de validação. O daemon Docker estava indisponível neste ambiente.

## Auditoria a partir de `94a69df`

A revisão percorreu o painel, Conversas, autenticação, contrato REST, fila de envios, SQLite, integração Baileys, entrega de webhooks, dependências e configuração de contentores. Os cenários de escrita usaram contas simuladas, bases temporárias e um recetor HTTP local. As correções estão nos commits `8e9fb65` e `6e98feb`.

| Prioridade | Causa e efeito observados | Correção e validação | Ficheiros |
| --- | --- | --- | --- |
| P1 | Remover um membro do canal só atualizava tarefas em espera. Se a verificação do destinatário já estivesse em curso, o envio podia chegar ao membro removido ou usar uma janela de uma origem que já tinha sido retirada. | A alteração abrange as tarefas ainda em verificação. A transação que autoriza a submissão consulta as origens atuais. Os testes suspenderam a consulta ao WhatsApp e confirmaram que o membro retirado ficou sem envio. Quando o destino também tinha sido escolhido individualmente, recebeu uma única submissão e o grupo permaneceu à espera da sua janela. | [queue.ts](../src/queue.ts), [app.test.mjs](../test/app.test.mjs) |
| P1 | O pedido a Baileys acumulava o anexo inteiro antes de verificar os 25 MiB. Ao expirar o prazo HTTP, a leitura remota podia continuar em segundo plano. | A leitura passa a consumir um fluxo com limite de tamanho e sinal de cancelamento. O teste interrompeu um fluxo de 40 MiB depois de ler até 27 blocos de 1 MiB e confirmou HTTP 413 e ausência de ficheiro local. Um anexo de 25 MiB chegou integralmente. Um fluxo que deixou de produzir bytes foi cancelado, devolveu HTTP 504 e permitiu nova tentativa. | [whatsapp.ts](../src/whatsapp.ts), [chat.test.mjs](../test/chat.test.mjs), [chat-ui.mjs](../test/chat-ui.mjs), [Guia do webhook](webhook-whatsapp.md) |
| P2 | Depois de o recetor devolver 204, um erro de escrita SQLite diferente de um bloqueio libertava a entrega. O mesmo POST voltava a sair. | A fila conserva o resultado HTTP em memória e repete a gravação local com pausa entre tentativas. O teste rejeitou a escrita, confirmou um único POST, removeu a falha e verificou a confirmação em SQLite após reinício. | [chat-webhook.ts](../src/chat-webhook.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P2 | Os 32 KiB de JSON cortavam listas de grupos válidas antes de se aplicar `BATCH_LIMIT`. | As rotas que recebem listas de destinatários reservam espaço para os identificadores. Os testes criaram e editaram um canal com 1.000 grupos, consultaram as prévias e a estimativa e agendaram envios por canal e lote. Uma lista de 1.001 continuou a devolver 400. | [api.ts](../src/api.ts), [app.test.mjs](../test/app.test.mjs), [API REST](api-rest.md), [README](../README.md) |
| P2 | O analisador JSON impunha 32 KiB ao bloqueio em lote, apesar do limite de 1 MiB na rota. | O analisador respeita o limite de cada rota e aplica a regra Base64 às rotas de anexos. O teste guardou 1.000 bloqueios num pedido acima de 32 KiB e confirmou HTTP 413 acima de 1 MiB. Os casos de rejeição de JSON e álbuns continuaram a passar. | [api.ts](../src/api.ts), [app.test.mjs](../test/app.test.mjs) |
| P2 | Eventos contínuos iniciavam pedidos para a mesma lista. Quando a resposta tardava mais de 350 ms, o pedido seguinte invalidava-a antes de a interface a mostrar. | A lista aplica a resposta atual e agrupa os eventos pendentes numa atualização a seguir. Com eventos a cada 35 ms e uma demora de 575 ms, Chromium e Firefox mostraram a conversa durante a sequência, com um único pedido simultâneo para a mesma lista. | [chat.js](../public/chat.js), [chat-ui.mjs](../test/chat-ui.mjs) |
| P3 | A descodificação permissiva aceitava cursores vazios, caracteres extra e instantes incompletos. | Os cursores inválidos devolvem 400. A paginação com os valores devolvidos pela API percorre todas as mensagens empatadas no timestamp e conserva IDs com dois-pontos. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |
| P3 | Ao formatar uma localização, a verificação de valores verdadeiros descartava a latitude ou longitude zero. | O texto conserva as coordenadas finitas. Os testes verificaram `0, 0`, `-12, 0` e a precedência do nome do local quando existe. | [chat.ts](../src/chat.ts), [chat.test.mjs](../test/chat.test.mjs) |

### Validação

| Verificação | Resultado |
| --- | --- |
| `npm test` | 226 aprovados. As nove regressões falharam na base e passaram na revisão corrigida. O OpenAPI servido coincide com o artefacto versionado. |
| Painel Playwright em Chromium | 241 aprovados em quatro grupos. Os testes cobrem acessos, canais, envio, agendamentos, históricos, temas e ecrãs estreitos, incluindo RTL. |
| Conversas Playwright | 39 aprovados em Chromium. Em Firefox, passaram os dois casos de eventos contínuos e o caso de pesquisa, foco e disposição do perfil a 1024 px. A verificação geométrica tolera diferenças de arredondamento inferiores a 0,1 px. |
| `node --expose-gc --test test/load.mjs` | 52 aprovados. A carga continuada concluiu 3.000 envios, com pico de quatro submissões simultâneas e aumento máximo de heap de 1,2 MiB após aquecimento. |
| Dependências | Instalação pelo lockfile, compilação e remoção das dependências de desenvolvimento. `npm ls --all` concluiu com sucesso. `npm audit` e `npm audit --omit=dev` reportaram zero vulnerabilidades conhecidas. [Auditorias npm](https://docs.npmjs.com/getting-started/running-a-security-audit/) |
| Persistência e arranque | Dois arranques com socket simulado e dependências de produção. As seis rotas verificadas devolveram HTTP 200. A sessão, o canal e a mensagem foram recuperados no segundo arranque. As três bases SQLite devolveram `ok` em `integrity_check`, zero violações em `foreign_key_check` e permissões `0600`. |
| Infraestrutura | Configuração Compose renderizada com token fictício. Dois Services e um StatefulSet aprovados no esquema estrito Kubernetes. O documento passou a validação OpenAPI. |

O p95 de admissão de 100 pedidos foi de 166,2 e 184,4 ms na base, e de 143,5 ms na revisão final. A afinidade de CPU foi a mesma e houve atividade do navegador no ambiente. Estas execuções confirmam a capacidade e o limite de concorrência. A amostra é insuficiente para concluir uma tendência de desempenho.

Uma execução inicial do painel excedeu o prazo no teste de reautenticação Basic. O caso passou isoladamente e na execução em quatro grupos. O WebKit não arrancou por falta de `libicudata.so.74`. A execução da imagem Docker, o rollout Kubernetes e a entrega pelo WhatsApp e por recetores externos ficaram por validar. O daemon Docker estava indisponível e o servidor Minikube excedeu o prazo de ligação. Uma paragem entre a resposta do recetor do webhook e a gravação local pode levar a nova entrega com o mesmo `Idempotency-Key`.
