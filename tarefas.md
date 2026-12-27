# Tarefas — Melhoria Contínua

Atualizado em: 2026-12-27

| ID | Prioridade | Estado | Descrição curta |
| --- | --- | --- | --- |
| T1 | Crítica | Concluída | Aplicar a janela de envio configurada na fila, admissão e disponibilidade |
| T2 | Alta | Concluída | Expor a janela de envio na interface de configurações e respetivas traduções |
| T3 | Alta | Concluída | Harmonizar predefinições e documentação de limites, ambiente e Compose |
| T4 | Média | Concluída | Revalidar documentação e OpenAPI das funcionalidades recentes (bloqueios, imagens, janela) |
| T5 | Crítica | Concluída | Libertar a sondagem do circuito após erro local e evitar bloqueio permanente de envios |
| T6 | Alta | Concluída | Traduzir a interface e rótulos acessíveis do seletor de data e hora |
| T7 | Alta | Concluída | Devolver à fila envios assíncronos em espera sem os manter em curso nem consumir o prazo |
| T8 | Alta | Concluída | Distinguir erros internos de falhas externas do WhatsApp e registar erros inesperados |
| T9 | Alta | Concluída | Isolar o envio de falhas ou indisponibilidade do armazenamento do separador |
| T10 | Alta | Concluída | Repor envios pendentes após reinício em vez de os manter em curso |
| T11 | Média | Concluída | Corrigir teste de carga desatualizado após retirada imediata do destinatário removido do canal |
| T12 | Alta | Concluída | Finalizar o estado do envio ao remover destinatários pendentes do canal |

## T1 — Aplicar a janela de envio na fila, admissão e disponibilidade

- **Descrição:** A janela de envio (`sendWindow`) já é persistida e validada pela API, mas a fila nunca a consulta. Mensagens são submetidas fora do horário configurado.
- **Causa:** `SendControls.nextAllowed` não é chamado por `availability`, `projection` nem pela submissão em `queue.ts`; apenas existe nos testes unitários.
- **Prioridade:** Crítica.
- **Impacto:** Regra de negócio principal incumprida; risco de envios fora do horário permitido, agendamentos estimados incorretamente e relatórios de espera errados.
- **Solução:** Integrar `nextAllowed` em `availability` e `projection`; validar a janela imediatamente antes de registar/submeter, devolvendo tarefas não síncronas à fila quando o horário fecha; manter tarefas agendadas e admitidas para execução na próxima abertura; ajustar testes para desativar a janela fora dos testes dedicados e adicionar testes de integração.
- **Critérios de aceite:**
  - `GET /api/send-controls`, `GET /api/queues` e estimativas refletem a próxima abertura quando a janela está fechada.
  - Envio síncrono fora da janela devolve 429 com `Retry-After` e não submete.
  - Envio assíncrono admitido fora da janela fica pendente sem submeter e é entregue quando a janela é alterada para aberta.
  - Nenhuma submissão ocorre fora da janela mesmo em corrida na fronteira.
  - Testes unitários e de integração passam.
- **Testes:** `npm run build`, `npm test` (87/87) e `npm run test:panel` (176/176) — todos aprovados.
- **Commit:** `T1 — Aplica a janela de envio na fila, admissão e disponibilidade` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T2 — Expor a janela de envio na interface de configurações

- **Descrição:** A API suporta `sendWindow`, mas o painel de limites só permite intervalo e quotas por hora/dia.
- **Causa:** Formulário e `public/app.js` não têm campos para ativar/editar dias, horas, dia inteiro e fuso.
- **Prioridade:** Alta.
- **Impacto:** Utilizadores não conseguem consultar nem alterar a janela pela interface; estado atual fica invisível.
- **Solução:** Adicionar controlos acessíveis, validação alinhada com a API, traduções e testes de painel.
- **Critérios de aceite:** Configuração é apresentada, editável, validada e persistida; traduções completas; testes de painel cobrem alteração e erro.
- **Testes:** `npm run build`, `npm test` (87/87) e `npm run test:panel` (177/177) — todos aprovados.
- **Commit:** `Expõe a janela de envio nas configurações` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T3 — Harmonizar predefinições e documentação de limites, ambiente e Compose

- **Descrição:** `.env.example`, `compose.yaml`, README e documentação apresentam valores por omissão antigos e omitem `SEND_WINDOW_*`, enquanto `settings()` usa 120000 ms / 20 por hora / 50 por dia e janela Seg–Sex 09:00–18:00.
- **Causa:** Funcionalidade recente não atualizou configuração de exemplo, Compose e documentação.
- **Prioridade:** Alta.
- **Impacto:** Instalações novas divergem do documentado; operadores não descobrem a janela de envio.
- **Solução:** Alinhar `.env.example`, `compose.yaml`, README e docs com `src/config.ts`; documentar códigos e formato da janela.
- **Critérios de aceite:** Predefinições documentadas coincidem com `settings()`; variáveis da janela estão documentadas e configuráveis no Compose; sem segredos.
- **Testes:** `npm test` (87/87), incluindo compilação, e validação YAML de `compose.yaml` e `k8s/statefulset.yaml`.
- **Commit:** `Alinha predefinições e documentação dos limites de envio` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T4 — Revalidar documentação e OpenAPI das funcionalidades recentes

- **Descrição:** Confirmar que `docs/openapi.json`, `docs/api-rest.md`, guia e README cobrem bloqueios, imagens e janela de envio sem contradições.
- **Causa:** Alterações recentes podem ter deixado lacunas ou exemplos desatualizados.
- **Prioridade:** Média.
- **Impacto:** Integrações e utilizadores podem interpretar mal limites e respostas.
- **Solução:** Auditar documentação e esquemas; incluir `sendWindow` nas rotas, exemplos e texto de `waitMs`; documentar formato, validação, predefinições e comportamento síncrono/assíncrono fora da janela; enriquecer descrições do OpenAPI e regenerar `docs/openapi.json`; atualizar guia localizado e fallback de `public/guide.html`.
- **Critérios de aceite:** Exemplos e esquemas coerentes com a implementação e testes; documentação cobre bloqueios, imagens, janela e predefinições sem contradições; todas as traduções do guia atualizadas.
- **Testes:** `npm run build`, `npm test` (87/87, incluindo igualdade do OpenAPI gerado com `docs/openapi.json` e catálogos i18n) e `node --test --test-name-pattern="Documentação" test/panel.mjs` (1/1) aprovados.
- **Commit:** `Revalida documentação e OpenAPI dos limites e janela de envio` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.


## T5 — Libertar a sondagem do circuito após erro local

- **Descrição:** Um erro local durante a sondagem de um circuito aberto deixa `probing=true` e bloqueia indefinidamente novos envios com `Circuito suspenso.`.
- **Causa:** Em `Gateway.call` (`src/resilience.ts`), o ramo `error instanceof ApiError && error.local` relança sem repor `circuit.probing`. Se a submissão de teste sair da janela (ou for bloqueada por quota/consentimento), `circuit.delay` permanece em 100 ms e a fila nunca volta a drenar.
- **Prioridade:** Crítica.
- **Impacto:** A fila pode ficar permanentemente presa após a janela fechar durante uma sondagem `half_open`; envios deixam de ocorrer até reinício.
- **Solução:** Repor `probing=false` no ramo de erro local quando a época do circuito se mantém; adicionar teste de regressão unitário em `test/resilience.test.mjs`.
- **Critérios de aceite:** Erro local numa sondagem liberta o circuito; a chamada seguinte é tentada e fecha o circuito; toda a suite passa.
- **Testes:** `npm run build`, `node --test test/resilience.test.mjs` (1/1), `npm test` (88/88) e `npm run test:load` (40/40) — todos aprovados.
- **Commit:** `Liberta a sondagem do circuito após erro local` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T6 — Traduzir a interface do seletor de data e hora

- **Descrição:** O seletor de data e hora (`public/datepicker.js`) mostra textos visíveis e rótulos acessíveis fixos em português em todos os idiomas, apesar de o painel suportar 15 idiomas e já conter as chaves de tradução correspondentes em `public/locales/*.json`.
- **Causa:** O template do elemento `<schedule-picker>` usa literais em português (`Escolher data e hora`, `Limpar agendamento`, `Hoje`, `Amanhã`, `Em 1 semana`, `Hora`, `Minuto`, `Limpar`, `Agendar`, etc.) e `localize()` apenas atualiza meses, anos, dias da semana e rótulos relativos dos botões de navegação. O evento `localechange` chama `localize()`, mas os literais não são atualizados.
- **Prioridade:** Alta.
- **Impacto:** Utilizadores de qualquer idioma diferente de português veem um calendário parcialmente traduzido e leitores de ecrã anunciam controlos em português; a interface fica inconsistente com o restante painel e os seus 15 idiomas.
- **Solução:** Remover os literais do template, preencher texto e atributos (`aria-label`, `title`) com as chaves existentes via `tr()` em `localize()` e atualizar o controlo já montado quando o idioma muda, preservando a data confirmada e o estado aberto/fechado. Adicionar teste de painel para os rótulos em vários idiomas e para a troca dinâmica de idioma.
- **Critérios de aceite:**
  - Todos os textos visíveis e rótulos acessíveis do seletor seguem `i18n.locale`, incluindo botão de limpar, diálogo, grelha, atalhos, campos de hora/minuto, erro e ações.
  - A troca de idioma atualiza o seletor já montado (fechado e aberto) sem perder a data/hora confirmada nem o rascunho.
  - Não existem literais de interface em português no template de `public/datepicker.js`.
  - Testes unitários, de painel e de carga existentes continuam a passar, acrescido o novo teste de regressão.
- **Testes:** `npm run build`, `node --test --test-name-pattern="datepicker labels" test/panel.mjs` (1/1), `npm test` (88/88), `npm run test:panel` (178/178) e `npm run test:load` (40/40) — todos aprovados. A primeira execução completa de `test:load` teve uma falha transitória de timing em `prazos antes da submissão` (45 ms); o teste isolado e a execução completa seguinte passaram.
- **Commit:** `Traduz a interface do seletor de data e hora` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T7 — Devolver à fila envios assíncronos em espera sem os manter em curso

- **Descrição:** Quando um envio assíncrono é interrompido durante a verificação, pausa ou espera por disponibilidade (quota, intervalo ou janela), a tarefa volta a `queued` mas o envio direto/canal continua `running` e o `expires` original permanece, podendo expirar antes de chegar a vez.
- **Causa:** Os três pontos de requeue em `src/queue.ts` (`process`: espera por disponibilidade, erro local `OutsideWindow` e catch transitório/abortado) atualizavam apenas `tasks.phase='queued'`, sem limpar `expires` nem repor o estado do envio pai (`direct_sends`/`channel_sends`). A pausa termina com `interruptUnsent`/abort e o mesmo catch repunha a tarefa, mantendo o recibo em curso. O arranque (`resetPending`/`storageFault`) também repunha `phase` sem limpar `expires`.
- **Prioridade:** Alta.
- **Impacto:** A interface e o histórico mostram envios presos em curso sem tarefa ativa; a tarefa reenfileirada pode expirar antes da próxima vaga horária e falhar sem tentar submeter.
- **Solução:** Centralizar o requeue assíncrono em `SendQueue.requeue(task)`, em transação: repor `phase='queued'` e `expires=0` apenas se ainda em `checking`; se não houver outra tarefa do envio em `checking`/`submitting`, repor o envio pai para `pending` (direto), ou para `pending` no canal quando não existam resultados já não pendentes; limpar `expires` no reset de arranque. Adicionar regressão em `test/load.mjs` cobrindo espera por quota, relatório pendente e estado de processamento.
- **Critérios de aceite:**
  - Um envio assíncrono que aguarda quota fica `pending` no histórico e no relatório, sem ser apresentado como em curso.
  - A tarefa requeirizada fica `queued` com `expires=0` e mantém-se elegível para a próxima vaga.
  - Pausa, cancelamento, bloqueios e falhas transitórias continuam a preservar o envio já submetido e o resultado por destino.
  - Testes unitários, de carga e de painel passam.
- **Testes:** `npm run build`, `node --test --test-name-pattern="espera por quota devolve" test/load.mjs` (1/1), `npm test` (88/88), `npm run test:load` (41/41) e `npm run test:panel` (178/178) — todos aprovados.
- **Commit:** `Devolve envios em espera à fila sem manter estado em curso` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T8 — Distinguir erros internos de falhas externas do WhatsApp

- **Descrição:** Erros internos inesperados (exceções não tratadas, sem serem `ApiError` ou erros de armazenamento) devolviam `502` com a mensagem de falha ao comunicar com o WhatsApp e não eram registados. Em paralelo, erros externos crus do WhatsApp/Baileys só eram convertidos no handler da API.
- **Causa:** O ramo `default` de `setErrorHandler` em `src/api.ts` respondia `502` com `failedToCommunicateWithWhatsappCheckThe` para qualquer erro restante, sem log distinto; `Gateway.call` em `src/resilience.ts` relançava erros crus de origem externa. Com `LOG_HTTP` oculto, erros internos ficavam sem rasto e o cliente era induzido a pensar que houve submissão ao WhatsApp.
- **Prioridade:** Alta.
- **Impacto:** Diagnóstico de falhas internas dificultado e semântica HTTP incorreta para erros 500; o cliente podia receber orientação de submissão incerta sem qualquer chamada ao WhatsApp.
- **Solução:** Normalizar em `Gateway.call` erros externos crus para `ApiError(502)` com mensagem adequada ao tipo (`read`: consulta falhou; `send`: comunicação falhou, confirme o resultado), preservando `ApiError` e erros de armazenamento; no handler da API, registar erros inesperados (`request.log.error` e `console.error` quando o logging HTTP está oculto) e responder `500` com `couldNotCompleteTheRequest`, sem expor detalhes. Atualizar docs de erros e registos; adicionar testes de regressão.
- **Critérios de aceite:**
  - Exceção interna inesperada devolve `500` com `errorKey: "couldNotCompleteTheRequest"` e texto localizado, sem o conteúdo do erro, e é registada.
  - Erros externos crus continuam a devolver `502` com a mensagem/`errorKey` adequados ao tipo de operação e sem vazar detalhes.
  - `ApiError` explícitos e erros de armazenamento mantêm o tratamento anterior.
  - Documentação de estados HTTP e registos coerente; testes unitários, de API, de carga e de painel passam.
- **Testes:** `npm run build`, `node --test test/resilience.test.mjs` (2/2), `node --test --test-name-pattern="valida número|erro interno inesperado" test/app.test.mjs` (2/2), `npm test` (90/90), `npm run test:load` (41/41; a primeira execução completa teve uma falha transitória de timing no teste existente `prazos antes da submissão`, que passou isolado e na repetição completa) e `npm run test:panel` (178/178) — todos aprovados.
- **Commit:** `Distingue erros internos de falhas externas do WhatsApp` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## Auditoria contínua — estado após T8

- **Âmbito revisto:** fila e recuperação (`src/queue.ts`), admissão/controlos e janela de envio (`src/send-controls.ts`, `src/config.ts`), circuito, fronteiras de erro e classificação de falhas (`src/resilience.ts`, `src/api.ts`), canais/histórico/favoritos (`src/channels.ts`), contactos, bloqueios, biblioteca, placeholders, imagens, armazenamento e métricas; documentação/OpenAPI e traduções; seletor de data e hora e fluxos de painel cobertos por `test/panel.mjs`.
- **Validação global após T8:** `npm run build`; `npm test` (90/90); `npm run test:load` (41/41); `npm run test:panel` (178/178), todos aprovados.
- **Conclusão:** T8 corrigiu a distinção entre erros internos e externos e a observabilidade de erros inesperados. Não foram identificados novos defeitos ou melhorias relevantes com evidência suficiente para justificar alteração sem risco ou complexidade desnecessários. A auditoria foi limitada a testes simulados (sem conta WhatsApp real nem inspeção visual manual em dispositivos físicos).

## T9 — Isolar o envio de falhas ou indisponibilidade do armazenamento do separador

- **Descrição:** Com o armazenamento de sessão (`sessionStorage`) bloqueado, cheio ou indisponível durante o envio, o painel expõe uma exceção crua do navegador ao utilizador ou falha a confirmação de uma mensagem já submetida.
- **Causa:** `public/app.js` acede diretamente a `sessionStorage` em `clearAttempt`, `recoverAttempt`, `request` e `changeSession`. A leitura/escrita durante o envio lança `DOMException` antes do `fetch`, mostrando texto nativo não traduzido em vez da mensagem já existente `enableTabStorageToProtectOutgoingMessages`; uma falha ao remover a chave em `clearAttempt` após uma resposta de sucesso transforma um envio concluído em erro visível com recibo perdido.
- **Prioridade:** Alta.
- **Impacto:** Utilizadores em contextos com armazenamento restrito (modo privado, políticas de privacidade, quotas) recebem erros incompreensíveis; após submissão Confirmada, uma falha de limpeza pode ocultar o recibo e induzir nova tentativa duplicada.
- **Solução:** Centralizar a leitura/escrita/remoção da chave pendente em helpers com tratamento de erro; bloquear o envio antes do `fetch` com erro localizado e seguro (`503` local, mensagem de tentativa segura) quando não for possível ler ou guardar a chave; ignorar falhas na limpeza e comparação da chave para preservar o recibo e o estado da interface quando o envio já ocorreu. Adicionar testes de painel para armazenamento bloqueado e para falha de escrita/limpeza.
- **Critérios de aceite:**
  - Com `sessionStorage` bloqueado ou cheio, o envio não chega ao servidor, mostra a mensagem localizada `enableTabStorageToProtectOutgoingMessages` e indica que a mensagem não foi enviada.
  - Uma falha ao guardar a chave impede a submissão sem deixar estado inconsistente; repetir quando o armazenamento recupera funciona.
  - Uma falha ao remover a chave após submissão confirmada não oculta o recibo nem apresenta erro falso; o envio é único.
  - `recoverAttempt` e `changeSession` não lançam exceções cruas com armazenamento indisponível e o fluxo normal de idempotência mantém-se.
  - Testes unitários, de painel e de carga existentes continuam a passar, acrescidos os novos testes de regressão.
- **Testes:** `npm run build`; `node --test --test-name-pattern="armazenamento bloqueado|armazenamento indisponível durante o envio" test/panel.mjs` (2/2); `npm test` (90/90); `npm run test:panel` (180/180); `npm run test:load` (41/41) — todos aprovados.
- **Commit:** `Isola o envio de falhas do armazenamento do separador` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T10 — Repor envios pendentes após reinício em vez de os manter em curso

- **Descrição:** Um envio assíncrono (direto ou canal/seleção) interrompido durante a verificação e recuperado no arranque ou após falha de armazenamento fica com a tarefa em fila (`queued`), mas o envio pai permanece `running` e aparece como em curso no histórico e nos relatórios.
- **Causa:** O construtor e o reset de `pump` em `src/queue.ts` alteram apenas `tasks.phase='queued'`/`expires=0`, sem repor os pais que estavam `running`. O `requeue` de T7 só cobre a devolução em execução normal; no encerramento gracioso/arranque a tarefa `checking` sobrevive sem transitar por `requeue` e o pai fica órfão em `running`. Reproduzido com `prepare` pendente, encerramento e reinício: tarefas `queued`/`expires=0`, mas `direct_sends.status='running'` e `/api/messages/async/:id` com `status: "running"`.
- **Prioridade:** Alta.
- **Impacto:** Estado inconsistente no histórico, filtros e relatórios (`running`/`em curso` para trabalho apenas em fila), perda da distinção entre execução ativa e espera e risco de decisões erradas por integrações que consultam o estado.
- **Solução:** Centralizar em `SendQueue.resetTasks()` o reset transacional de tarefas para `queued`/`expires=0` e a reparação dos envios pais sem tarefas em `checking`/`submitting` (`direct_sends.status='pending'` e `channel_sends.status='pending'` apenas quando não existam resultados não pendentes), usado no arranque e no reset de `pump`. Adicionar regressões em `test/load.mjs`: envios direto e de canal bloqueados em `prepare`, reinício com a janela de envio fechada para manter a fila em espera e API online, e conclusão após reabrir a janela; e lote parcial com um resultado já entregue que conserva estado e resultados.
- **Critérios de aceite:**
  - Após reinício com verificação interrompida, envio direto e canal sem resultados entregues ficam `pending` no histórico/relatório, tarefas `queued` com `expires=0` e fila sem envio ativo.
  - Após reabrir a janela e retomar a ligação, os envios pendentes são submetidos uma única vez e concluídos.
  - Resultados já entregues de um canal não são revertidos para `pending`; num lote parcial o envio mantém-se `running` e conclui os restantes destinos.
  - Testes unitários, de carga e de painel existentes continuam a passar com as novas regressões.
- **Testes:** `npm run build`; `node --test --test-name-pattern="reinício durante verificação|719 destinos" test/load.mjs` (3/3); `npm test` (90/90); `npm run test:load` (43/43); `npm run test:panel` (180/180) — todos aprovados.
- **Commit:** `Repõe envios pendentes após reinício durante verificação` (branch `melhoria-continua`).
- **Impedimentos:** Nenhum.

## T11 — Corrigir teste de carga desatualizado após retirada imediata do destinatário removido do canal

- **Descrição:** `npm run test:load` falha no teste `lote • canais abertos avançam e destinatário comum aguarda todas as janelas após reinício` com `Cannot read properties of undefined (reading 'state')`.
- **Causa:** O commit anterior (retirada imediata do destinatário removido do canal) introduziu `SendQueue.removeScheduledMembers`, que retira corretamente a origem do canal removido das tarefas em fila. O teste editava o canal com `recipients: [other]`, removendo o destinatário comum `phone` da origem `a`; com o novo comportamento, `phone` fica apenas no canal `b` (janela aberta), é submetido de imediato e a fila fica vazia, tornando `items[0]` indefinido.
- **Prioridade:** Média.
- **Impacto:** Suite de carga vermelha; risco de regressões passarem despercebidas.
- **Solução:** Manter `recipients: [phone]` ao alterar apenas a janela do canal para `night`, de modo que o teste valide exatamente o que o título descreve (incompatibilidade de janelas entre canais) e continue a verificar a recuperação ao repor a janela.
- **Critérios de aceite:** `npm run test:load` verde; restantes suites inalteradas e verdes.
- **Testes:** `npm run build`; `npm test` (123/123); `npm run test:load` (50/50); `npm run test:panel` (223/223) — todos aprovados.
- **Commit:** `Corrige teste de carga desatualizado após retirada imediata do destinatário removido do canal` (branch `melhoria_continua`).
- **Impedimentos:** Nenhum.

## T12 — Finalizar o estado do envio ao remover destinatários pendentes do canal

- **Descrição:** Um envio de canal ou seleção múltipla que já submeteu alguns destinos fica permanentemente em `running` quando os restantes destinatários pendentes são removidos do canal antes da respetiva vaga horária.
- **Causa:** `SendQueue.removeScheduledMembers` apagava a tarefa e o resultado do destinatário removido e decrementava `channel_sends.total`, mas nunca recalculava `channel_sends.status`. Como o envio tinha passado a `running` na primeira submissão e `finish` só fecha o estado quando já não há tarefas, o registo ficava `running` sem tarefas ativas e sem `finished_at`.
- **Prioridade:** Alta.
- **Impacto:** Histórico e relatórios mostram envios `running`/em curso indefinidamente (sem trabalho real), comprometendo filtros, relatórios e decisões de integrações que consultam o estado.
- **Solução:** Extrair a finalização de `channel_sends` para `SendQueue.closeChannelSend` (o mesmo `CASE` de `finish`, com `finished_at` e a guarda `NOT EXISTS tasks`) e chamá-la em `removeScheduledMembers` quando o envio ainda tem resultados após a remoção. Adicionar regressão em `test/load.mjs` (envio parcial com a janela a fechar e remoção dos pendentes).
- **Critérios de aceite:** Após remover os pendentes, o envio passa a `completed` (ou `completed_with_errors`) com `total` correto e `finished_at` preenchido; envios ainda com tarefas ativas mantêm o estado; envios esvaziados continuam a ser eliminados.
- **Testes:** `npm run build`; `node --test --test-name-pattern="remover destinatários pendentes" test/load.mjs` (1/1); `npm test` (123/123); `npm run test:load` (51/51); `npm run test:panel` — todos aprovados.
- **Commit:** `Finaliza o estado do envio ao remover destinatários pendentes do canal` (branch `melhoria_continua`).
- **Impedimentos:** Nenhum.
