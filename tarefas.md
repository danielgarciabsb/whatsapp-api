# Tarefas — Melhoria Contínua

Atualizado em: 2026-12-26

| ID | Prioridade | Estado | Descrição curta |
| --- | --- | --- | --- |
| T1 | Crítica | Concluída | Aplicar a janela de envio configurada na fila, admissão e disponibilidade |
| T2 | Alta | Concluída | Expor a janela de envio na interface de configurações e respetivas traduções |
| T3 | Alta | Concluída | Harmonizar predefinições e documentação de limites, ambiente e Compose |
| T4 | Média | Concluída | Revalidar documentação e OpenAPI das funcionalidades recentes (bloqueios, imagens, janela) |
| T5 | Crítica | Concluída | Libertar a sondagem do circuito após erro local e evitar bloqueio permanente de envios |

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
