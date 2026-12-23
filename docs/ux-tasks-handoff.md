# Handoff — auditoria UX/UI WhatsApp API

**Pedido original:** resolver todos os problemas e itens de `docs/ux-tasks.md` (P1–P18, IA1–IA5, C1–C7), testar com browser (skill `screen-control` disponível) e atualizar o relatório.

**Estado em 23/12/2026** — As 30 tarefas têm correção e verificação funcional no simulador. O [relatório](ux-tasks.md#7-fila-de-tarefas) regista os ensaios por tarefa e inclui [capturas](ux-capturas/). As alterações estão na árvore de trabalho, sem commit.

## Validação

- `npm run build && node --test test/*.test.mjs test/panel.mjs` passou com 119 testes e zero falhas.
- Os três conjuntos exploratórios passaram em Chromium e Firefox, com 30 cenários por motor. Os scripts temporários foram removidos.
- A validação complementar abrangeu 15 idiomas no acesso e na confirmação de desconexão, teclado, toque emulado, reconexão, troca de conta, paginação e listas com 1000 contactos.
- Foram acrescentados testes permanentes para foco, toque em RTL, aviso do Swagger, pesquisa de emojis, calendário, pesquisa no histórico, cancelamento e revisões de valores personalizados.
- O simulador não usou produção, QR real nem telemóvel físico. O WebKit não arrancou por falta de dependências e o comando `ui` estava indisponível. A matriz integral de combinações não foi repetida para cada tarefa.

## Ficheiros/áreas relevantes

- UI: `public/app.js`, `public/library.js`, `public/datepicker.js`, `public/panel.html`, `public/index.html`, `public/style.css`, `public/guide.html`, `public/i18n.js`, `public/locales/*.json`, `public/emoji/*.json`.
- Servidor: `src/api.ts`, `src/channels.ts`, `src/library.ts`, `src/placeholders.ts`, `src/queue.ts`, `src/resilience.ts`.
- Docs/contrato: `docs/api-rest.md`, `docs/openapi.json`, `README.md`, `docs/ux-tasks.md` (untracked).
- Testes: `test/panel.mjs`, `test/app.test.mjs`, `test/i18n.test.mjs`, `test/load.mjs`.
- Novos idiomas/catálogos untracked: `ar`, `bn`, `hi`, `id`, `ru`, `ur`, `zh` (locales + emojis em `public/emoji/`).
