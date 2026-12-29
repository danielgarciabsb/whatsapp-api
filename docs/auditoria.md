# Auditoria da aplicação WhatsApp

29 de dezembro de 2026 · `bug_hunting` · base `aaf1648` · revisão testada `bdc6d15`

Foram corrigidos **12 problemas na aplicação e um teste intermitente**. A prioridade P0 corresponde à perda de um rascunho em memória. Os testes usaram contas simuladas, bases temporárias e um recetor HTTP local. Não houve envios para contas reais.

| Prioridade | Total | Impacto observado |
| --- | ---: | --- |
| P0 | 1 | Perda de texto e troca de destinatário no compositor |
| P1 | 3 | Alteração de agenda recusada, imagem desatualizada e retenção de imagem após remoção |
| P2 | 7 | Estimativas, manutenção da cache, navegação, confirmações e importação do contrato |
| P3 | 2 | Quebra de linha num número e medição intermitente de uma imagem num teste do navegador |

## Problemas reproduzidos e correções

### Compositor, histórico e confirmações

| Prioridade | Antes e causa | Depois e evidência | Commit |
| --- | --- | --- | --- |
| P0 | Durante um reenvio, uma resposta atrasada de imagem substituía o texto «Rascunho atual» por «Texto 0» e preenchia o destinatário antigo. O código verificava a sessão sem verificar qual editor estava ativo. | Uma nova ação, mudança de página, sessão ou abertura de outro compositor invalida a resposta. O texto mantém-se, o editor fechado fica fechado e o teste não regista qualquer envio. | `0c67bb9` |
| P2 | A resposta a um pedido de edição de agendamento abria o compositor em Pessoas depois de sair do Histórico. O separador não fazia parte da validação. | A mudança de separador invalida a operação, inclusive durante a leitura de grupos e canais. | `0c67bb9` |
| P2 | Ao cancelar e reabrir imediatamente a confirmação do intervalo, o evento de fecho anterior consumia a nova resposta. A segunda confirmação nunca aparecia. | O diálogo aguarda o fecho pendente antes de reutilizar o resultado. O teste força as duas ações no mesmo ciclo e verifica que cancelar mantém o intervalo ativo. | `93a0c54` |
| P3 | Em urdu, a 320 px, o último algarismo de um contacto passava para uma segunda linha. O número ocupava 91 px e a coluna tinha 90 px. | Um ajuste de espaçamento no texto mantém o número testado numa linha, com a mesma fonte e as mesmas áreas de toque. Verificação visual em tema escuro e teste de disposição em Chromium. | `bdc6d15` |
| P3 | No teste de multimédia, a miniatura podia ser substituída durante a atualização da conversa. A medição devolvia `null` com o diálogo já aberto. | O teste lê origem e largura da miniatura visível antes de abrir o diálogo e compara-as com a imagem ampliada. Passou seis execuções consecutivas e a bateria de Conversas. | `b2391a8` |

Ficheiros alterados em [public/app.js](../public/app.js), [public/style.css](../public/style.css), [test/panel.mjs](../test/panel.mjs) e [test/chat-ui.mjs](../test/chat-ui.mjs).

### Fila, canais e datas

| Prioridade | Antes e causa | Depois e evidência | Commit |
| --- | --- | --- | --- |
| P1 | Com um único lugar ocupado, trocar o único membro de um canal devolvia 429 pelo limite da fila ou 400 pelo limite do lote. A validação contava as adições antes de descontar as saídas. | A troca devolve 200 e conserva o ID, a pausa, a hora e o anexo. Uma segunda origem mantém a vaga ocupada. Um aumento real acima do limite continua a falhar e reverte a edição. | `637f76e` |
| P2 | GET e POST de `/api/queues/estimate` aceitavam uma data passada com 200. Só a lista de datas era verificada. | A data individual, a lista e a edição usam a mesma regra de futuro. O instante atual e o passado devolvem 400. A recuperação de recibos já aceites continua a preceder esta validação. | `b3f3262` |
| P2 | Após duas preparações concorrentes, a previsão adiantava-se 100 ms em relação à espera real. Usava o registo em SQLite sem considerar a hora efetiva de submissão. No limite de uma janela previa sexta-feira em vez de segunda-feira. | Previsão e disponibilidade consideram o mesmo intervalo por conta. O teste com relógio controlado confirma a abertura de segunda-feira às 08:00 UTC e a independência de outra conta. | `7e9d3f0` |

Ficheiros alterados em [src/queue.ts](../src/queue.ts), [src/send-controls.ts](../src/send-controls.ts), [src/channels.ts](../src/channels.ts), [test/app.test.mjs](../test/app.test.mjs), [test/load.mjs](../test/load.mjs) e [test/send-window.test.mjs](../test/send-window.test.mjs).

### Imagens e persistência

| Prioridade | Antes e causa | Depois e evidência | Commit |
| --- | --- | --- | --- |
| P1 | Se falhasse a escrita na cache após editar um agendamento, a fila tinha a imagem nova mas o histórico respondia 200 com a anterior. A transação da cache repunha a cópia antiga. | A edição invalida a cópia anterior na própria transação. Perante uma falha de inserção simulada, o anexo novo permanece na fila e a imagem removida devolve 404. | `9c4e4a7` |
| P1 | Ao retirar o último destino em espera, o envio desaparecia mas a imagem ainda respondia 200 à mesma conta. A remoção automática omitia a cache. | A alteração do histórico remove também os metadados na mesma transação. Os ficheiros são apagados após o commit. O teste verifica 404, diretoria vazia e reversão da alteração do canal se a limpeza em SQLite falhar. | `637f76e` |
| P2 | Reduzir `IMAGE_CACHE_LIMIT` de 3 para 1 deixava as três imagens disponíveis até nova escrita. | O arranque aplica a mesma regra de remoção das mais antigas. Mantém apenas a posição 2 sem alterar a contagem original do álbum. | `445572f` |
| P2 | Um ficheiro ausente continuava listado e ocupava uma vaga. A verificação inicial só eliminava ficheiros órfãos. | Uma leitura bem-sucedida da diretoria permite retirar referências sem ficheiro antes de aplicar o limite. O teste verifica que uma nova imagem não expulsa a cópia válida e que bases distintas podem partilhar a diretoria. | `445572f` |

Ficheiros alterados em [src/image-cache.ts](../src/image-cache.ts), [src/channels.ts](../src/channels.ts), [src/queue.ts](../src/queue.ts) e [test/app.test.mjs](../test/app.test.mjs). Não houve alterações de esquema. As cópias da cache servem para reenvio. A fila guarda separadamente os anexos dos envios pendentes.

### Contrato HTTP e cobertura adicional

**P2 · `33ba2d7`** — O validador independente `openapi-spec-validator` 0.9.0 registou 223 erros no contrato original. Havia listas `required` vazias, exemplos de JSON Schema em ramos aninhados e padrões Unicode incompatíveis com alguns importadores. A cópia publicada omite listas vazias, usa `example` e inclui a expressão completa em `x-pattern-unicode`. O padrão portátil é preliminar. A validação do servidor mantém todas as regras Unicode. O validador passou com zero erros e a especificação gerada coincide com [docs/openapi.json](openapi.json). Ver [docs/api-rest.md](api-rest.md), [src/api.ts](../src/api.ts) e [test/app.test.mjs](../test/app.test.mjs).

- `59249a6` verifica as 84 operações dos 64 caminhos documentados. Sem autenticação, as duas sondas de saúde devolveram 200 e as restantes 82 operações devolveram 401, todas com `Cache-Control: no-store`. Este teste verifica acesso, sem pretender cobrir todos os conteúdos possíveis de cada operação.
- `a9daa2b` testa a validade da sessão do painel até ao milissegundo anterior à expiração e a resposta 401 no limite, mantendo o acesso REST independente.
- `b6a8d3b` alarga o teste de configurações em [test/panel.mjs](../test/panel.mjs) a 320, 360, 390, 768, 1024 e 1440 píxeis, temas claro e escuro, português, árabe e urdu. Verifica largura, teclado, foco e descrições acessíveis. Os testes de catálogos comparam chaves e variáveis nos 15 idiomas.

## Validação reproduzível

Node.js 22.22.2, npm 12.0.0, Playwright 1.60.0 e Chromium. A referência usa os testes existentes em `aaf1648`. A execução final inclui as regressões. Aplicados separadamente ao código original, 14 cenários de regressão falharam e os mesmos 14 passaram na revisão corrigida.

| Comando | Referência | Revisão corrigida |
| --- | ---: | ---: |
| `npm run build` | Passou | Passou |
| `npm test` | 168 | 180 |
| `npm run test:panel` | 233 | 236 |
| `npm run test:chat` | 34 | 34 |
| `npm run test:load` | 51 | 52 |
| Total de testes aprovados | 486 | 502 |
| `npm audit` | 0 alertas | 0 alertas |

As execuções intermédias detetaram a falha intermitente na miniatura e o conflito entre confirmações, ambos reproduzidos e corrigidos. A execução final não teve falhas, cancelamentos ou testes ignorados.

Para repetir apenas os 14 cenários de regressão após compilar, use o comando seguinte.

```bash
node --test --test-name-pattern='uma falha ao repor a cache|único membro no limite|último destino em espera|cache • |estimativa • GET|previsão e espera|previsão • respeita|uma imagem atrasada|mudar de separador invalida|cancelar e reabrir no mesmo|OpenAPI • exporta|Em RTL o sinal' test/app.test.mjs test/send-window.test.mjs test/load.mjs test/panel.mjs
```

As baterias também exercitam pedidos simultâneos e idempotentes, resultados incertos, reconexão, troca de conta, recibos, multimédia inválida e álbuns, pausa e retoma, filtros e paginação. Incluem meia-noite, mudanças de hora e janelas incompatíveis, migrações antigas, bloqueios SQLite e recuperação após `SIGKILL`. O recetor local de webhooks cobre demora, erros, repetição, cancelamento, expiração, alteração de credenciais e isolamento de contas.

## Desempenho

| Medição em SQLite local | Referência | Revisão corrigida |
| --- | ---: | ---: |
| p95 de admissão de 100 pedidos simultâneos | 56,6 ms | 56,3 ms |
| Aumento máximo de heap após aquecimento | 0,6 MiB | 0,8 MiB |
| Envios em 40 rondas de 75 | 3 000 | 3 000 |
| Pico de submissões simultâneas | 4 | 4 |
| Capacidade predefinida aceite | 1 000 | 1 000 |
| Rajada com 100 lugares ocupados de 500 | 400 aceites, 600 recusados | 400 aceites, 600 recusados |

A mediana dos p95 em oito execuções adicionais por versão, alternando a ordem, foi de 86,65 ms na referência e 80,4 ms na revisão corrigida. Estas repetições decorreram em simultâneo com testes de navegador. A variação entre execuções impede concluir que houve uma melhoria de velocidade. A medição de memória usa o heap do Node.js após recolha de lixo e não representa a memória total do processo.

## Infraestrutura e limites

- Instalação limpa pelo ficheiro de bloqueio, compilação e remoção das dependências de desenvolvimento com os comandos do Dockerfile. A aplicação compilada arrancou duas vezes em diretoria temporária, com o WhatsApp simulado. As sondas e rotas internas responderam como esperado. As bases de conversas e canais passaram `integrity_check` e `foreign_key_check` em ambos os arranques. Diretoria com permissões 0700 e bases com 0600.
- `docker compose --env-file /dev/null config --quiet` passou com um valor fictício para a variável obrigatória. Os dois Services e o StatefulSet passaram validação estrita do esquema Kubernetes 1.37. O daemon Docker estava indisponível. Ficaram por validar a construção e execução da imagem e o comportamento num cluster real.
- `npm ls --all` e `npm audit` passaram. Não se atualizaram dependências nem se alterou o ficheiro de bloqueio.
- A validação usa simulações locais e Chromium. A entrega real pelo WhatsApp, as integrações externas e outros navegadores não foram testados. Foram inspecionadas capturas do diretório de pessoas e do compositor em urdu a 320 px, árabe a 390 px e português a 1024 px. A revisão visual manual não cobriu todas as combinações possíveis.

## Entrega

O [histórico de bug_hunting](https://github.com/danielgarciabsb/whatsapp-api/commits/bug_hunting) reúne as correções, os testes e este relatório. A revisão técnica termina em `bdc6d15`. A alteração seguinte contém apenas o relatório. A verificação de publicação abrange os ficheiros rastreados e todas as revisões a enviar. Os dados de autenticação e de sessão permanecem locais e as exclusões do Git continuam em vigor.
