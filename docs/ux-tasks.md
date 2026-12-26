# Auditoria de Produto e UX/UI — WhatsApp API

## 1. Resumo

**Escopo** — 23 de dezembro de 2026 · `whatsapp-teste` · base `0dafd57` com as alterações locais presentes na recolha. O relatório e a fila partilham este ficheiro. As linhas referem-se a essa versão. As secções 1 a 6 descrevem a recolha inicial. A secção 7 regista as correções e os ensaios posteriores.

**Recolha concluída** — 11 áreas em seis rotas. [Plano priorizado](#5-plano-priorizado) · [Fila de 30 tarefas](#7-fila-de-tarefas) · [Primeira tarefa](#p1).

| Impacto | Produto | Arquitetura de informação | Componentes | Total |
|---|---|---|---|---|
| Alto | 10 | 2 | 0 | 12 |
| Médio | 8 | 3 | 6 | 17 |
| Baixo | 0 | 0 | 1 | 1 |

A prioridade é impedir envios involuntários. A pesquisa de emojis submeteu texto e o calendário manteve «Agendar» depois de voltar ao modo imediato. Numa reconexão, o painel perdeu a confirmação de uma seleção já aceite. Noutro ensaio, confirmar um cancelamento tardio apagou o registo de uma mensagem já submetida. A largura das páginas foi estável nos dois motores testados. As dificuldades de navegação apareceram sobretudo ao atualizar listas e ao rever muitos destinos.

**Cinco intervenções prioritárias**

1. Reservar a submissão para ações explícitas no editor (P1).
2. Fazer a data, o botão e o pedido usarem a mesma escolha confirmada (P4).
3. Mostrar o recibo de um lote mesmo que a ligação caia (P5).
4. Distinguir cancelamento e exclusão na transação do servidor (P9).
5. Permitir reconhecer o lote antes de o cancelar (IA1).

### Ambiente e repetição

Cópia temporária privada de `src`, `public`, `test`, `docs`, manifestos e `tsconfig.json`, com as dependências já instaladas. Node 22.22.2, Fastify, SQLite em memória nos ensaios do painel, Playwright 1.60.0. O servidor de teste escuta em `http://127.0.0.1:<porta efémera>`. A função `setup` em `test/panel.mjs:13` gera uma credencial por execução e substitui o WhatsApp por um objeto que regista chamadas em `sent`. Sem sessão de produção, leitura de QR real ou destinatários externos.

```sh
npm run build
node --test test/*.test.mjs test/panel.mjs
```

**Resultado de referência** — 115 testes passaram, zero falhas. Os comandos reproduzem os testes existentes. Os ensaios exploratórios abaixo foram adicionais, com scripts e capturas temporários. Para os repetir, partir de `setup`, escolher o motor em `launch`, definir o viewport em `newPage` e, para testar a entrada, observar antes de preencher o token. Usar `wa.getStatus` com `paired=false`, `qrAvailable=true` e `wa.qrcode` com PNG fictício antes de passar a ligado. Para as séries rápidas aumentaram-se as quotas por minuto no duplo, mantendo o limite de 100 destinos. Não executar estes ensaios contra uma conta ligada.

### Cobertura por percurso

Cada célula cobre **Chromium 148.0.7778.96 e Firefox 150.0.2**, em português de Portugal. ✓ indica que se alcançou o resultado descrito e que a página e os diálogos medidos couberam na largura. Os cenários de falha adicionais estão descritos por ID na secção 7. As colunas usam píxeis CSS.

| Entrada e resultado verificado | 320×568 | 390×844 | 844×390 | 768×1024 | 1366×768 | 1440×900 |
|---|---|---|---|---|---|---|
| `/` · autenticar, mostrar QR simulado, ligar e carregar contactos | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/` · Pessoas e Grupos, vazio por pesquisa, favorito, selecionar permitidos e consultar resultados do lote | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/` · Canais, criar, pesquisar destinatário, editar nome, enviar e abrir resultados | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/` → `/compose` · escolher contacto, pesquisar e inserir emoji, expandir mantendo texto | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/compose` → `/` · escolher Amanhã, obter recibo, consultar Agendamentos, cancelar antes do prazo | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/` · Histórico, filtrar por tipo e texto e abrir Resultados | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/templates` · vazio, criar, pesquisar, editar e usar em página inteira | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/placeholders` · criar, pesquisar no seletor, inserir e conferir valor | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/settings` · verificar disponibilidade da limpeza, abrir desconexão e sair com Esc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `/docs` · pesquisar no guia, mudar para Swagger, expandir operação e regressar | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

- 27 observações por percurso completo em cada combinação de dimensão e motor. Comparação de `scrollWidth` e `clientWidth`, consola, respostas HTTP e revisão visual de capturas selecionadas. Toque emulado no Chromium nas quatro primeiras dimensões, rato nas restantes e no Firefox. Temas claros a 320, 844 e 1366, escuros a 390, 768 e 1440. A conclusão do percurso de agendamento comprova a criação e o cancelamento. O rótulo incorreto tem teste próprio em P4.
- **Redimensionamento** — Chromium, larguras 335, 380, 400, 410, 510, 520, 600, 620, 700, 720 e 970, cada uma também a ±1 px, altura 568. Acesso, painel, grupos, editor de canal, filtros de histórico, composição nas duas formas, bibliotecas, definições, guia e Swagger sem excesso horizontal detetado. Calendário aberto a 519/520/521. A imagem de acesso a 390 px desapareceu a 619 e 620 px de altura e reapareceu a 621. Texto e destinatário mantiveram-se em 390 → 844 → 390.
- **Zoom real** — Chromium com `chrome.tabs.setZoom` a 2, confirmado por `getZoom`. Janela 1366×768 com área útil 683×384. Painel, modal, expansão, calendário, agendamento e histórico utilizáveis com deslocação vertical, sem excesso horizontal.
- **Idiomas** — Chromium, mudança em Configurações para ar, bn, de, en, es, fr, hi, id, it, nl, pt-BR, pt-PT, ru, ur e zh. Painel a 320/390/768, editor a 320/390, configurações, calendário, placeholders e guia a 320. Treze campos automáticos por idioma. Árabe e urdu em RTL, restantes em LTR. O título alemão e a ação passaram a duas linhas a 320. O número no editor precisa de isolamento bidirecional (C1). Catálogos, variáveis e exemplos também cobertos por `test/i18n.test.mjs:11`.
- **Contraste** — Relação de luminância das cores calculadas no Chromium a 390, texto ativo sobre fundo sólido, claro/escuro. Nova mensagem 4,73/9,70, estado ligado e ação do contacto 5,78/8,26, telefone 6,31/8,50, separador inativo 5,34/7,04 e ID de envio 4,66/6,98. Os seis pares superaram 4,5 nos dois temas. Não constitui certificação de acessibilidade.
- **Limites** — WebKit não arrancou por falta de dependências do sistema, incluindo libicu74, libxml2, libflite1 e libwoff1. Sem telemóvel físico, teclado virtual, leitor de ecrã, avaliação linguística nativa, entrega real ou execução de operações Swagger. Os ensaios por idioma e por limite CSS são complementares à matriz, sem cruzamento exaustivo. A frequência de ocorrência em produção é desconhecida.

## 2. Produto, funcionalidades e regras de negócio

### Mapa de navegação e estado

A interface é HTML e JavaScript sem framework. Fastify serve o formulário de acesso, entrega o fragmento `/panel` após autenticação e valida os pedidos protegidos. Há um operador com token e uma associação WhatsApp ativa. Não há menu por perfil. A permissão de publicar em cada grupo pertence à conta associada e volta a ser verificada antes da submissão (`src/whatsapp.ts:319-320`). O cabeçalho de sessão permite rejeitar uma ação desatualizada com 409 (`src/api.ts:244-268`). O token fica em memória. Recarregar exige nova autenticação.

| Percurso e objetivo | Regra, dados e persistência |
|---|---|
| Acesso → `/` · o operador liga a conta e decide se pode enviar | Mostrar/ocultar token, aviso de erro, estado e QR condicional. `/api/status`, `/api/queue` e `/api/qrcode` são consultados em ciclos com espera de pelo menos 3 s. Uma associação diferente aborta operações e limpa a seleção e os rascunhos (`public/app.js:267-306`, `public/app.js:1589-1722`). |
| `/` → Pessoas ou Grupos · o operador encontra e seleciona destinos autorizados | Pessoas é o separador inicial. Pesquisa local, contactos atualizados após cerca de 10 s quando visíveis, grupos à entrada ou por atualização. Favoritos por conta em `/api/favorites`, com reversão em erro. «Selecionar todos» respeita filtro e permissão. Seleção transversal em memória. O servidor expande canais, elimina destinos repetidos e valida a versão (`public/app.js:623-638`, `public/app.js:707-731`, `public/app.js:1724-1827`, `src/channels.ts:280-301`). |
| `/` → Canais → Criar, Editar, Histórico ou Enviar · o operador mantém uma lista reutilizável | `/api/channels` guarda nome e pelo menos um destino. O painel fornece revisão ao editar/excluir e versão de destinos ao enviar. Envios ativos impedem a exclusão. O histórico do canal abre relatórios no próprio painel (`public/app.js:1866-1906`, `public/app.js:1935-2022`, `src/channels.ts:147-175`, `src/channels.ts:305-320`). |
| Nova mensagem, ação da linha ou seleção → diálogo → `/compose` · o operador revê destino, texto e momento | O mesmo formulário expande sem perder o texto. Pesquisa ou número, formatação, emojis, modelo, placeholders, prévia por destino e data opcional. Região telefónica vem do navegador. Texto final visível até 4096 pontos de código. `/api/messages/send` para direto imediato, `/api/messages/async` para direto agendado, `/api/messages/batch` para seleção e `/api/channels/:id/send` para canal (`public/app.js:43-61`, `public/app.js:1108-1188`, `public/app.js:1454-1540`, `public/library.js:317-370`). |
| `/` → Agendamentos · o operador identifica e cancela um pedido futuro | Seletor em hora local, envio em ISO, servidor exige futuro. Guarda texto, valores personalizados, idioma e fuso na admissão. Dados de relógio são resolvidos no envio. Lista por `/api/history?status=scheduled` e botão Atualizar (`public/guide.html:59-61`, `src/queue.ts:207-244`, `public/app.js:2127-2171`). |
| `/` → Histórico → Destinatários ou Resultados · o operador verifica o que foi submetido | Sem filtro inicial, texto após 300 ms, tipo e estado imediatos, páginas de 30 por criação decrescente. Dados por conta em SQLite. Filtros, página e separador não constam do URL. Até três destinos na linha. Consulta de resultados por envio, texto original, eventual texto submetido e IDs. Exclusão individual com confirmação (`public/app.js:2078-2113`, `public/app.js:2286-2365`, `src/channels.ts:185-220`). |
| Cabeçalho → `/templates` · o operador escreve uma vez e reutiliza uma cópia | Pesquisa local por nome ou conteúdo, criar e editar no compositor, duplicar como novo modelo, usar em `/compose`. Alterar a cópia preserva o original. Revisão obrigatória ao alterar ou excluir (`public/library.js:102-175`, `public/library.js:235-265`, `src/library.ts:72-110`). |
| Cabeçalho → `/placeholders` · o operador consulta campos e mantém valores personalizados | Personalizados antes dos automáticos. Pesquisa, cópia, formulário e seletor no editor. Nome minúsculo, sem acentos, começa por letra. Reservas globais, proteção de referências e valores por conta. Chavetas duplas escapam campos (`public/panel.html:53-95`, `src/placeholders.ts:5-30`, `src/library.ts:72-110`). |
| Engrenagem → `/settings` · o operador muda idioma, desconecta a conta ou apaga o histórico | Tema, idioma e emojis recentes em `localStorage`. «Sair» recarrega o acesso. «Desconectar» pede confirmação e remove a associação. Limpeza global com duas confirmações abrange terminados, incluindo falhas, preservando pendentes (`public/theme.js:5-35`, `public/i18n.js:76-91`, `public/app.js:1351-1358`, `public/app.js:2175-2201`, `src/channels.ts:228-237`). |
| Livro → `/docs#sistema` ou `/docs#swagger` · o integrador pesquisa instruções e consulta operações | `/docs` abre o guia por omissão. O hash escolhe o separador. Guia e traduções carregados a pedido, pesquisa sem acentos abre tópicos. Swagger carrega o contrato de `/docs/json`. Voltar regressa ao painel (`public/index.html:93-101`, `public/app.js:420-497`). |

### Regras que vale a pena preservar

- A partir de um contacto bastam a ação na linha, escrever e Enviar. Em Nova mensagem acrescenta-se a escolha do destino. Na seleção há uma revisão de destinos únicos antes de escrever. É uma proteção importante contra sobreposição de canais.
- A chave de uma tentativa pendente fica em `sessionStorage` por sessão. `/api/messages/receipt` permite recuperar o resultado depois de nova autenticação, sem repetir o envio. O conteúdo do rascunho vive no formulário (`public/app.js:103-180`). Um ID de submissão não comprova entrega.
- A bateria de testes verificou erro e reconexão com texto preservado, troca de sessão, conflito de revisão, resposta perdida, nova tentativa e dupla confirmação (`test/panel.mjs:288`, `test/panel.mjs:724`, `test/panel.mjs:772`, `test/panel.mjs:827`, `test/panel.mjs:1613`). Num lote com uma falha simulada e um sucesso, Resultados mostrou «Concluído com falhas · 2 / 2», erro individual e ID apenas no sucesso. A seleção de hoje à meia-noite, já passada, mostrou erro e desativou Agendar no calendário.

## 3. Arquitetura de informação, disposição e balanceamento

### Responsabilidades e decisões por página

A necessidade é uma estimativa pelo papel do bloco na tarefa. «Sempre» indica uma decisão necessária nesse percurso. «Às vezes» identifica um estado condicional. «Raro» indica manutenção persistente. Não há dados de uso para medir estas frequências.

| Bloco e origem | Necessidade e sinal | Decisão e custo |
|---|---|---|
| Painel, estado, fila e Nova mensagem · `public/panel.html:1-12`, `public/panel.html:179-194` | Sempre para decidir se pode enviar. QR, bloqueios e recibos só quando há algo a resolver | Manter antes dos separadores. A 1366 e 1440 veem-se pesquisa e primeiros contactos. Evitar uma segunda coluna que afaste a ação do respetivo destino. |
| Pessoas e Grupos, filtro, permissão, estrela e ação na linha · `public/panel.html:211-248` | Sempre para escolher. Favoritar e copiar ID só às vezes | Manter as listas separadas pelas diferentes permissões. Preservar acesso direto à mensagem. IA4 mantém a seleção conjunta acessível ao deslocar. |
| Seleção transversal · `public/panel.html:195-202` | Às vezes, só após marcar. O total e a revisão são então necessários | IA4 desloca o resumo para junto da área visível e recolhe a lista de nomes. Custa uma expansão e uma faixa de altura. |
| Canais, nome, ID, total, ações e editor · `public/panel.html:250-261`, `public/panel.html:306-324` | Sempre identificar a lista e o alcance. Manutenção e histórico às vezes | Manter envio na linha, edição em diálogo e histórico contextual. Selecionados antes dos candidatos. A 844×390 o diálogo exige deslocação vertical até Guardar, que foi alcançado. |
| Composição, destinos, mensagem, prévia, data e recibo · `public/panel.html:97-172` | Destino e texto sempre. Prévia ao escrever, data e inserções só quando necessárias | Manter formulário único, expansão opcional e data explícita junto à ação. Recolher emojis e seletores após sair. O custo de duplicar o editor seria sincronizar dois rascunhos. |
| Agendamentos, data e cancelamento · `public/panel.html:262-269` | Sempre identificar o pedido antes de cancelar. Listas longas exigem navegação | IA1 traz Destinatários do Histórico para a linha. IA3 traz paginação para o rodapé. Há mais altura e uma ação extra para listas grandes. |
| Histórico, filtros, registos e pormenor · `public/panel.html:270-305` | Sempre identificar estado e destino. Resultados e texto original às vezes | Manter filtros junto à lista e pormenor a um clique. Partilhar componentes com Agendamentos. Conservar separadores distintos para trabalho futuro e auditoria de envios. |
| Biblioteca, catálogo e configuração · `public/panel.html:14-95` | Pesquisa sempre na reutilização, manutenção da conta rara | Conservar rotas próprias, atalhos no editor e exclusão global no fim das definições. IA5 apresenta equivalências só quando procuradas, com custo de indexação. |
| Guia e Swagger · `public/index.html:93-101` | Consulta por tarefa. Consequência de executar é sempre relevante no Swagger | IA2 repete o aviso do guia junto ao executor. Custa uma linha adicional, sem exigir passagem pelo guia. |

As propostas mantêm as rotas, as ligações diretas e a ordem do menu. Os desenhos mostram as alterações de posição e de conteúdo. O detalhe técnico e os critérios de conclusão estão na fila.

### Agendamentos · IA1 e IA3

```text
ANTES — / → Agendamentos
+------------------------------------------------------------+
| Agendamentos (30+)                            [Atualizar]  |
| Seleção múltipla · amanhã 09h · 2 destinatários            |
| Olá equipa                                     [Cancelar]  |
| ... fim após 30 registos                                   |
+------------------------------------------------------------+
DEPOIS
+------------------------------------------------------------+
| Agendamentos                                  [Atualizar]  |
| Amanhã 09h · Seleção múltipla · 2 destinatários            |
| Ana · Grupo A      [novo, padrão do Histórico]             |
| Olá equipa                                     [Cancelar]  |
| Outro lote · [Destinatários (8)] [recolhido]               |
| [Anterior]                Página 1       [Seguinte] [novo]  |
+------------------------------------------------------------+
```

### Seleção em listas extensas · IA4

```text
ANTES — / → Pessoas
+------------------------------------------------------------+
| Selecionados (1)   [Limpar]    [[Enviar aos selecionados]] |
| [Pessoa ×]                                                 |
| [Pessoas]  Grupos  Canais  Agendamentos  Histórico          |
| ... muitas linhas ...                                      |
| [x] Último contacto                    [Enviar mensagem]   |
+------------------------------------------------------------+
DEPOIS — ao deslocar até à última linha
+------------------------------------------------------------+
| ... contactos e respetivas ações ...                       |
| [x] Último contacto                    [Enviar mensagem]   |
| [Selecionados (1) v] [Limpar]  [[Enviar aos selecionados]] |
+------------------------------------------------------------+
[movido] resumo acompanha a lista  [recolhido] nomes e remoção
```

### Documentação e descoberta de nomes · IA2 e IA5

```text
ANTES — /docs#swagger             DEPOIS
+----------------------------+    +-----------------------------+
| Sistema [API REST]         |    | Sistema [API REST]          |
| WhatsApp API · operações   |    | [novo] Ações na conta real  |
| [Try it out]               |    | WhatsApp API · operações    |
+----------------------------+    | [Try it out]                |
                                  +-----------------------------+
ANTES — /placeholders             DEPOIS
+----------------------------+    +-----------------------------+
| Pesquisa {name}            |    | Pesquisa {name}             |
| Sem resultados             |    | [novo] {name} equivale a    |
| Placeholders automáticos   |    | {nome} · reservado [Copiar] |
+----------------------------+    +-----------------------------+
```

## 4. Componentes e acessibilidade

O CSS próprio usa variáveis de cor e espaçamento, largura máxima de 1040 px, flex e grelha, controlos de 40 px ou 44 px com toque e redução de movimento (`public/style.css:1-66`, `public/style.css:117-134`). Reutilizar `.field`, `.actions`, `.tabs`, os diálogos nativos, `askConfirmation`, `role=status` e `role=alert`. Não é necessária outra biblioteca.

- As setas e Home moveram o foco entre Pessoas e Grupos. Em árabe, a seta esquerda avançou para Grupos. Esc na confirmação de cancelamento devolveu o foco ao botão da linha. Já a reconstrução das listas de favoritos, escolhas do canal, resultados históricos e categorias de emojis removeu o controlo focado (C2–C5).
- Em toque, a estrela e Enviar mediram 44×44, a caixa individual 19×19 (C6). No editor RTL o prefixo do número mudou de lado (C1). No acesso, a falha de autenticação também muda o nome da ação de acesso (C7).

## 5. Plano priorizado

Executar de cima para baixo na secção 7. Impacto alto cobre envio incorreto, perda de trabalho ou de registo e bloqueio da tarefa principal. Impacto médio cobre atrito recuperável. Impacto baixo cobre inconsistência sem bloqueio. Para o mesmo impacto, dar preferência a menor esforço e maior confiança. P significa alteração local, M envolve vários componentes ou traduções e G envolve contrato ou persistência. O risco descreve o que uma correção pode afetar.

| Ordem | Intervenções | IDs |
|---|---|---|
| 1 | Impedir submissões implícitas e conversões indevidas | [P1](#p1), [P2](#p2), [P3](#p3) |
| 2 | Alinhar agendamento, recibos, rascunhos e decisões irreversíveis | [P4](#p4), [P5](#p5), [P6](#p6), [P7](#p7), [P8](#p8), [IA1](#ia1), [IA2](#ia2) |
| 3 | Garantir estado e conteúdo confirmados no servidor | [P9](#p9), [P10](#p10) |
| 4 | Recuperar contexto, melhorar validação, foco e pesquisa | [P11](#p11), [C1](#c1), [C2](#c2), [C3](#c3), [C4](#c4), [P12](#p12), [P13](#p13), [P14](#p14), [P15](#p15), [P16](#p16), [P17](#p17), [IA3](#ia3), [IA4](#ia4), [IA5](#ia5), [C5](#c5), [C6](#c6) |
| 5 | Explicar o limite de destinos e manter o destino do acesso | [P18](#p18), [C7](#c7) |

## 6. Hipóteses e pontos em aberto

- **Prévia concorrente (P10)** — É demonstrável que uma alteração externa pode mudar o texto submetido. Confirmar com o responsável do produto se o operador deve aprovar a nova versão ou se a organização exige sempre o último valor. Não congelar a data, a saudação ou o nome dinâmico.
- **Rascunhos (P12)** — A perda ao voltar foi observada. A preferência entre aviso e recuperação temporária exige testar com operadores e conhecer as regras de retenção. A proposta inicial evita persistir conteúdo sensível.
- **Escala e hierarquia (IA3, IA4, P18)** — Validar a prioridade com distribuição de tamanhos de lista, número de agendamentos pendentes e tentativas acima do limite. Testar a faixa de seleção com teclado virtual. Não presumir que uma lista de mil contactos é habitual.
- **Organização** — Avaliar numa prova de utilização se os operadores procuram pendentes primeiro em Histórico ou em Agendamentos. Uma eventual fusão exige dados de utilização e não integra a fila.

## 7. Fila de tarefas

**Estado em 23/12/2026** — 30 de 30 tarefas com correção e verificação funcional no simulador. Cada entrada mantém a observação original e identifica o que foi repetido. A marca de conclusão refere-se aos ensaios descritos. A matriz integral de combinações de motor, largura, idioma e método de entrada não foi repetida para cada tarefa.

**Validação das alterações** — Build concluído e 119 de 119 testes aprovados em 23/12/2026. Três conjuntos exploratórios em Chromium e Firefox, complementados por ensaios de teclado, toque emulado e capturas em Chromium. Sem produção, QR real, dispositivo físico ou validação das barras do navegador móvel. O WebKit não arrancou por falta de dependências. A revisão visual usou Playwright porque o comando `ui` não estava disponível.

**Capturas a 320 px** — [Swagger em árabe](ux-capturas/ux-docs-ar.png) · [Agendamentos](ux-capturas/ux-schedules-320.png) · [Destinatários](ux-capturas/ux-recipients-320.png) · [Fim de 1000 contactos](ux-capturas/ux-list-320.png) · [Nomes reservados em árabe](ux-capturas/ux-alias-ar.png)

**Convenções de teste** — Salvo indicação em contrário, partir de uma sessão ligada no simulador em pt-PT. «Ambos» designa Chromium e Firefox. Os números isolados de largura referem-se à matriz acima. Repetir os aceites de interface com teclado e com toque a 390 e conferir regressão a 1366. A conta e o respetivo histórico devem permanecer isolados em todos os casos. A confiança refere-se à reprodução do comportamento.

<a id="p1"></a>

- [x] **P1** — concluída — Impedir que Enter na pesquisa de emojis envie a mensagem
  - **Prioridade** — impacto alto · esforço P · confiança alta · risco baixo, atalhos do editor
  - **Depende de** — sem dependências
  - **Onde** — Pessoas → Enviar mensagem · `public/panel.html:104-168`, `public/app.js:1383-1390`, `public/app.js:1454-1467`
  - **Reproduzir** — Abrir um contacto, escrever texto válido, abrir emojis, pesquisar «sol» e premir Enter. A pesquisa submete o formulário inteiro sem uma escolha explícita de Enviar.
  - **Correção** — Impedir a submissão implícita em `#emoji-search`. Manter a filtragem, a composição de caracteres e Esc para voltar à mensagem. Seguir o tratamento local de Enter de `public/app.js:1059`.
  - **Aceite** — Com e sem resultados, Enter não faz POST, mantém o texto e permite escolher um emoji. Enviar por clique ou Enter no próprio botão produz uma única chamada. Repetir em `/compose` e ao editar um modelo.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O simulador registou mais uma mensagem e surgiu um ID de submissão.
  - **Verificação** — 23/12/2026 · Enter na pesquisa com e sem resultados manteve a mensagem. Em página inteira e no editor de modelos, escolher o emoji e confirmar produziu apenas uma operação.

<a id="p2"></a>

- [x] **P2** — concluída — Evitar que a pesquisa de destinatários guarde o canal
  - **Prioridade** — impacto alto · esforço P · confiança alta · risco baixo, teclado na edição
  - **Depende de** — sem dependências
  - **Onde** — Canais → Criar ou Editar · `public/panel.html:309-322`, `public/app.js:1866-1897`
  - **Reproduzir** — Indicar nome, adicionar um contacto, pesquisar outro em `#search-target` e premir Enter. O editor fecha e grava a lista antes de incluir o segundo contacto.
  - **Correção** — Tratar Enter no campo de pesquisa sem propagar a submissão do formulário. Preservar Enter em Número para adicionar e em Guardar para confirmar.
  - **Aceite** — Pesquisa, inclusive sem resultados, nunca dispara POST ou PUT. O diálogo continua aberto com os escolhidos. Só Guardar aplica a composição final uma vez.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O canal apareceu na API logo após Enter na pesquisa.
  - **Verificação** — 23/12/2026 · Enter com e sem resultados manteve o editor aberto. A lista só recebeu o canal após Guardar.

<a id="p3"></a>

- [x] **P3** — concluída — Rejeitar texto misturado com dígitos no número manual do canal
  - **Prioridade** — impacto alto · esforço P · confiança alta · risco médio, formatos de números existentes
  - **Depende de** — sem dependências
  - **Onde** — Canais → Número internacional · `public/app.js:5-23`, `public/app.js:835-840`, `public/app.js:1885`, `public/app.js:2009-2021`, `public/panel.html:312-315`
  - **Reproduzir** — Intercalar «abc» e «xyz» entre blocos do número fictício do teste, com indicativo e parênteses. Adicionar elimina as letras e cria um destino. Guardar também chama essa conversão quando o campo está preenchido.
  - **Correção** — Partilhar a validação de caracteres de `typedRecipient` antes de normalizar. Distinguir uma entrada inválida de uma pesquisa por nome. Alinhar a ajuda «sem +» com o exemplo e os formatos aceites.
  - **Aceite** — Letras, ID de grupo e sinais deslocados não alteram a seleção nem permitem gravar. Aceitar +, 00 e formatos locais válidos de PT e BR. Conferir os destinatários gravados e a deduplicação.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O contacto existente apareceu em Selecionados apesar das letras. O teste de entrada equivalente no compositor passa em `test/panel.mjs:179`.
  - **Verificação** — 23/12/2026 · Letras, sinal deslocado e ID de grupo foram recusados. Número local, + e 00 produziram um único destinatário gravado em pt-PT e pt-BR.

<a id="p4"></a>

- [x] **P4** — concluída — Sincronizar a data confirmada, o botão e o tipo de envio
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco alto, momento efetivo do envio
  - **Depende de** — sem dependências
  - **Onde** — Modal e `/compose` · `public/datepicker.js:129-141`, `public/datepicker.js:158-181`, `public/datepicker.js:223-240`, `public/datepicker.js:293-309`, `public/app.js:542-555`, `public/app.js:1186`, `public/app.js:1466`
  - **Reproduzir** — Abrir um contacto, escrever, escolher Amanhã e confirmar. O botão ainda diz Enviar. Alterar o texto para atualizar o botão, reabrir o calendário e usar Limpar dentro dele. A data continua visível com «Agendar». Ativar esse botão envia imediatamente. Amanhã seguido de Esc também deixa uma data sem confirmar.
  - **Correção** — Separar a seleção temporária do valor confirmado. Aplicar só ao confirmar. Os dois controlos de limpeza devem atualizar o valor e a apresentação e emitir um único evento `input` com propagação. Esc e saída sem confirmação restauram a escolha anterior.
  - **Aceite** — Testar ambos os controlos de limpeza, atalhos, dia, hora, Esc, clique fora e data passada. «Imediato» e «Enviar» chamam o envio imediato. Data e «Agendar» submetem `scheduledAt` futuro sem chamada imediata ao WhatsApp. Verificar direto, lote e canal a 320, 844 e 1366.
  - **Histórico** — 23/12/2026 · Ambos, 1366 e Esc no Chromium a 390 · Após Limpar, `#schedule.value` ficou vazio, a data antiga continuou no ecrã e o simulador recebeu a mensagem.
  - **Verificação** — 23/12/2026 · Direto, lote e canal a 320, 844 e 1366 px. Esc e evento de ponteiro externo conservaram a data confirmada. Limpar repôs Enviar. O duplo recebeu apenas os envios imediatos. Ambos os controlos de limpeza foram exercitados.

<a id="p5"></a>

- [x] **P5** — concluída — Conservar a confirmação recebida durante uma reconexão
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco alto, repetição e isolamento entre sessões
  - **Depende de** — sem dependências
  - **Onde** — Seleção e canal → envio · `public/app.js:107-143`, `public/app.js:1116`, `public/app.js:1483-1510`, `public/app.js:1644`
  - **Reproduzir** — Reter a resposta de `POST /api/messages/batch` com `route.fetch()`, depois da admissão 202. Mudar `wa.status` para `reconnecting` até à consulta seguinte, entregar a resposta e repor `connected` na mesma sessão. O texto volta a estar pronto para envio sem recibo. Fechar, reabrir e repetir gera outro envio.
  - **Correção** — Registar o resultado aceite por sessão antes de limpar a tentativa, mesmo sem ligação. Mostrar o ID e voltar a consultar Resultados quando possível. Se faltar confirmação, manter a chave e recuperar por recibo. Invalidar ao mudar de associação.
  - **Aceite** — Atrasar 202 de lote e canal, imediato e agendado. Ao voltar há um ID, uma admissão e acesso ao resultado sem novo POST. Reabrir não sugere repetir. Trocar a sessão não revela o pedido anterior. Manter `test/panel.mjs:827`.
  - **Histórico** — 23/12/2026 · Chromium, 390 · Sem relatório, recibo vazio e nenhuma chave pendente. Após repetição manual havia dois registos e duas chamadas simuladas.
  - **Verificação** — 23/12/2026 · Respostas 202 retidas até à reconexão em lote e canal. Um registo no histórico por pedido, com recibo no agendado e relatório no imediato.

<a id="p6"></a>

- [x] **P6** — concluída — Encerrar corretamente a composição depois de agendar uma seleção
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco médio, reutilização de destinatários
  - **Depende de** — sem dependências
  - **Onde** — Pessoas → Enviar aos selecionados · `public/app.js:1121-1129`, `public/app.js:1161-1186`, `public/app.js:1485-1489`
  - **Reproduzir** — Marcar os dois contactos no painel, rever, escrever e agendar. Depois do recibo escrever outra mensagem. O modal ainda anuncia dois destinos, mas o lote foi limpo, o seletor está oculto e Enviar permanece indisponível sem explicação.
  - **Correção** — Após limpar o lote, apresentar um estado final com recibo, Ver agendamentos e Nova mensagem. Esta última ação inicia uma seleção explícita. Evitar deixar um editor ativo ligado a uma seleção inexistente.
  - **Aceite** — Depois do recibo não há destinos fictícios nem texto novo preso. Nova mensagem permite selecionar e enviar. Verificar também seleção feita dentro do editor, que conserva os seus próprios destinos, e envio imediato.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O segundo texto tinha contador e seleção visível, botão desativado e aviso vazio.
  - **Verificação** — 23/12/2026 · Após o recibo de seleção agendada, Nova mensagem abriu sem o lote anterior. Também se verificou o relatório do lote imediato.

<a id="p7"></a>

- [x] **P7** — concluída — Explicar a interrupção de agendamentos antes de desconectar
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco baixo, tradução do aviso
  - **Depende de** — sem dependências
  - **Onde** — `/settings` → Conta associada · `public/app.js:565-575`, `public/locales/pt-PT.json:112`, `src/whatsapp.ts:76-89`, `src/whatsapp.ts:345-360`, `src/queue.ts:345-364`, `src/queue.ts:408-415`
  - **Reproduzir** — Criar pedidos futuros e abrir Desconectar. A confirmação refere a remoção local e novo QR. Simular o evento `reset` do adaptador. A fila interrompe os pedidos, consequência omitida na decisão.
  - **Correção** — Na confirmação existente, distinguir Desconectar de Sair, avisar sobre a interrupção de pendentes e agendamentos e orientar a consultar resultados de envios já iniciados. Conservar o aviso sobre QR e a opção de desistir.
  - **Aceite** — Nos 15 idiomas a consequência surge antes da confirmação, também a 320. Esc mantém os pedidos. Sair preserva a associação. Desconectar no duplo interrompe pendentes sem prometer anulação de mensagens já submetidas.
  - **Histórico** — 23/12/2026 · Chromium, 1366 e leitura do servidor · Foi lido o aviso e emitido o evento do duplo separadamente. A API devolveu `interrupted` para agendamentos.
  - **Verificação** — 23/12/2026 · Os 15 idiomas apresentaram os dois avisos a 320 px. Esc e Sair preservaram o pedido. Apenas a confirmação de Desconectar chamou o adaptador. A suíte cobre a interrupção da fila no logout.

<a id="p8"></a>

- [x] **P8** — concluída — Preservar o rascunho do canal numa quebra temporária
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco médio, revisões e troca de conta
  - **Depende de** — sem dependências
  - **Onde** — Canais → editor · `public/app.js:1644`, `public/app.js:1675-1722`, `public/app.js:1843-1864`
  - **Reproduzir** — Preencher o nome e selecionar um destino. Simular `reconnecting` com o mesmo identificador de sessão e aguardar a consulta. O diálogo fecha, nome e escolhidos são apagados. Repor `connected`.
  - **Correção** — Na limpeza temporária manter o formulário em memória e bloquear Guardar com explicação. Ao voltar, recarregar nomes e permissões, conferir revisão e sinalizar conflitos antes de permitir gravar. Descartar na troca real de conta.
  - **Aceite** — Criar e editar sobrevivem à reconexão com nome, pesquisa e seleção. Uma revisão concorrente exige nova revisão pelo operador. Alterar a sessão limpa o conteúdo e impede gravação na nova conta.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O editor fechou e o nome ficou vazio já na primeira consulta desligada.
  - **Verificação** — 23/12/2026 · A criação conservou nome, filtro e seleção e permitiu guardar após reconectar. Na edição, uma alteração concorrente bloqueou Guardar. Mudar de sessão fechou e limpou o editor.

<a id="ia1"></a>

- [x] **IA1** — concluída — Identificar destinatários antes de cancelar um lote
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco médio, cancelamento do lote correto
  - **Depende de** — sem dependências
  - **Onde** — Agendamentos e confirmação · `public/app.js:2146-2170`, `public/app.js:2203-2214`, `public/app.js:2256-2304`, `public/panel.html:298-305`
  - **Reproduzir** — Agendar duas seleções para a mesma hora, com texto igual, o mesmo grupo e uma pessoa diferente em cada uma. As linhas são iguais e a confirmação só identifica a seleção pela hora. É possível cancelar o lote errado.
  - **Correção** — Mostrar hora, texto, origem e destinos do registo guardado. Reutilizar `historyTargets` até três e `showHistoryRecipients` acima disso. Incluir resumo verificável na confirmação, inclusive quando aberta pelo Histórico. Distinguir «Voltar» de «Cancelar agendamento».
  - **Aceite** — A 320 e 1366 distinguir dois lotes antes da decisão, rever os quatro ou mais destinos sem perder o foco e confirmar pelo ID correto. Alterar o canal depois do agendamento não altera a lista histórica.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · As duas linhas renderizaram texto idêntico. Esc devolveu o foco ao botão da linha.
  - **Verificação** — 23/12/2026 · Dois lotes à mesma hora com o mesmo texto foram distinguidos e o ID correto foi cancelado. A 320 e 1366 px, o diálogo manteve os quatro destinos originais após editar o canal e devolveu o foco ao fechar.

<a id="ia2"></a>

- [x] **IA2** — concluída — Mostrar o aviso de ações reais junto ao Swagger
  - **Prioridade** — impacto alto · esforço M · confiança alta · risco baixo, espaço no topo da documentação
  - **Depende de** — sem dependências
  - **Onde** — `/docs#swagger` · `public/guide.html:17`, `public/index.html:99-100`, `public/app.js:369-371`, `public/app.js:481-492`, `src/api.ts:163-166`
  - **Reproduzir** — Entrar diretamente no endereço com hash e autenticar. A introdução fala de entrega, mas a advertência sobre ações reais está no outro separador. O cliente acrescenta a autorização às chamadas locais.
  - **Correção** — Repetir no início de `#api-docs` o aviso traduzido do guia sobre a conta ativa, envios e desconexão. Manter o aviso original e a distinção entre submissão e entrega.
  - **Aceite** — Entrada direta e por separador apresentam o aviso antes das operações, também a 320 e em RTL. Navegar por teclado até à primeira operação. Conferir no duplo sem executar operações destrutivas.
  - **Histórico** — 23/12/2026 · Chromium, 1366 e inspeção do contrato · Verificado o caminho direto e o intercetor. Nenhuma operação Swagger foi executada.
  - **Verificação** — 23/12/2026 · Entrada direta e pelo separador. Aviso antes das operações, guia preservado e Tab até à primeira operação. Conferidos ar, ur e pt-PT a 320 px, incluindo fundo escuro.

<a id="p9"></a>

- [x] **P9** — concluída — Impedir que um cancelamento tardio apague um envio concluído
  - **Prioridade** — impacto alto · esforço G · confiança alta · risco alto, compatibilidade do contrato de exclusão
  - **Depende de** — sem dependências
  - **Onde** — Agendamentos, Histórico e Resultados · `public/app.js:2203-2222`, `public/app.js:2420-2428`, `src/api.ts:519-523`, `src/channels.ts:239-253`
  - **Reproduzir** — Agendar um direto para alguns segundos no futuro via API de teste. Abrir Cancelar antes da hora. Esperar que `sent` aumente e o Histórico mostre o envio terminado. Confirmar. O DELETE comum apaga o registo já enviado apesar de prometer impedir o envio.
  - **Correção** — Transmitir a intenção de cancelar por operação específica ou condição explícita. Na mesma transação só cancelar se ainda pendente e cancelável. Se começou ou terminou, devolver conflito, atualizar estado e oferecer Resultados. Conservar exclusão explícita de terminados e documentar compatibilidade.
  - **Aceite** — Direto, lote e canal antes do prazo cancelam sem submissão. Durante e após processamento a ação de cancelar preserva resultados e ID. Só uma nova confirmação de exclusão remove o terminado. Cobrir concorrência e clientes existentes na API.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · Antes de confirmar havia dois diretos terminados. Depois restou um. O contador de submissões continuou em dois.
  - **Verificação** — 23/12/2026 · A API cancelou direto, canal e seleção pendentes sem submissão. Após conclusão, cancel=1 devolveu 409 e preservou os resultados. A exclusão explícita continuou disponível.

<a id="p10"></a>

- [x] **P10** — concluída — Detetar alteração de valor personalizado após a prévia
  - **Prioridade** — impacto alto · esforço G · confiança alta · risco alto, prévia, versões e idempotência
  - **Depende de** — confirmar a política de revisão com o responsável do produto antes de alterar o contrato.
  - **Onde** — Editor → envio · `public/library.js:361-368`, `public/app.js:1459-1466`, `src/api.ts:400-424`, `src/library.ts:35-39`, `src/queue.ts:221-244`
  - **Reproduzir** — Criar `empresa` com valor A. Pré-visualizar «Olá {empresa}» para um contacto. Noutro cliente da mesma conta, alterar para B com a revisão válida. Enviar sem tocar no editor. O texto submetido difere da última prévia vista.
  - **Correção** — Proposta a validar com o produto na secção 6. Devolver revisões dos campos personalizados usados, transmiti-las na submissão e compará-las atomicamente antes de uma nova admissão. Se mudaram, preservar texto e pedir revisão. Respeitar o resultado de uma tentativa já admitida.
  - **Aceite** — Com a política proposta, a troca A → B atualiza a prévia e exige confirmação antes de submeter B. Um campo alheio não bloqueia. Repetir com canal, agendamento e repetição idempotente. Preservar os valores já admitidos e os campos de hora dinâmicos.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · A última prévia dizia «Olá A». A mensagem recebida pelo duplo dizia «Olá B». A decisão de política continua aberta.
  - **Verificação** — 23/12/2026 · Mudar A para B exigiu rever a prévia antes de enviar B. No canal agendado, uma alteração alheia não bloqueou, a revisão antiga foi recusada e a mesma chave recuperou o recibo anterior.

<a id="p11"></a>

- [x] **P11** — concluída — Atualizar a biblioteca após Guardar como predefinida
  - **Prioridade** — impacto médio · esforço P · confiança alta · risco baixo, filtro ativo
  - **Depende de** — sem dependências
  - **Onde** — `/templates` → Nova mensagem · `public/library.js:209-220`, `public/library.js:245-248`, `public/app.js:531-534`
  - **Reproduzir** — Começar com a lista vazia. Escrever em Nova mensagem, guardar como predefinida, dar um nome e fechar após o recibo. A biblioteca continua a pedir a primeira criação.
  - **Correção** — Após sucesso em `saveAs`, recarregar a lista se a rota ativa for `/templates`. Manter pesquisa, texto e destinatários. Indicar quando o filtro oculta o novo item.
  - **Aceite** — Um único POST. O item compatível aparece sem Atualizar. Um item filtrado aparece ao limpar a pesquisa. Uma falha de recarga não sugere voltar a guardar.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · A API devolveu um modelo e o ecrã apresentou zero.
  - **Verificação** — 23/12/2026 · Guardar com pesquisa incompatível manteve o filtro e mostrou o aviso. Limpar a pesquisa revelou uma única cópia sem atualização manual. Uma recarga com erro 503 manteve o recibo e a recuperação não repetiu o POST.

<a id="c1"></a>

- [x] **C1** — concluída — Isolar o indicativo telefónico em árabe e urdu
  - **Prioridade** — impacto médio · esforço P · confiança alta · risco baixo, ordem visual de nomes mistos
  - **Depende de** — sem dependências
  - **Onde** — Nova mensagem → contacto selecionado · `public/app.js:973-993`, `public/app.js:933-935`, `public/style.css:701-704`
  - **Reproduzir** — Escolher ar ou ur e selecionar um contacto guardado com nome latino. Na linha selecionada o «+» aparece à direita dos dígitos, ao contrário da lista de Pessoas.
  - **Correção** — Usar `bdi dir="ltr"` ou o isolamento já aplicado a `code` só no telefone da sugestão e do destino escolhido. Manter nome, total de canal e resto do botão na direção da interface.
  - **Aceite** — A 320, 390 e 1366, o prefixo precede visualmente os dígitos em ar e ur. Copiar conserva a ordem lógica. Verificar contacto, número novo, grupo e canal, e regressão em pt-PT.
  - **Histórico** — 23/12/2026 · Chromium, 320 e 1366 · Nas capturas RTL o sinal ficou no fim. Em ar a 1366 a coordenada horizontal do «+» era 575 e a do primeiro dígito 491.
  - **Verificação** — 23/12/2026 · Medição da posição do sinal + antes do primeiro dígito em ar, ur e pt-PT a 320, 390 e 1366 px. O teste permanente também verifica a ordem textual da sugestão e da seleção.

<a id="c2"></a>

- [x] **C2** — concluída — Conservar o foco ao marcar um favorito
  - **Prioridade** — impacto médio · esforço P · confiança alta · risco baixo, reordenação da lista
  - **Depende de** — sem dependências
  - **Onde** — Pessoas, Grupos e Canais · `public/app.js:677-682`, `public/app.js:707-731`, `public/app.js:1772`
  - **Reproduzir** — Focar a estrela com Tab e premir Espaço. Ao reconstruir e reordenar a lista, o botão ativo deixa de existir. A próxima ação por teclado perde a referência.
  - **Correção** — Restaurar a estrela pela chave de tipo e ID depois de habilitada, apenas se a pessoa não deslocou o foco. Repetir na reversão após erro.
  - **Aceite** — Marcar e desmarcar na lista filtrada mantém o mesmo destino focado e o estado anunciado. Um erro de gravação reverte a estrela. Tab durante o pedido não provoca um salto para trás.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · Depois de guardar, `document.activeElement` era `BODY`.
  - **Verificação** — 23/12/2026 · A estrela manteve foco e estado anunciado durante a gravação atrasada. Tab permitiu avançar. Na lista filtrada, a falha 503 reverteu a estrela e manteve o foco.

<a id="c3"></a>

- [x] **C3** — concluída — Manter um ponto de continuação ao escolher membros do canal
  - **Prioridade** — impacto médio · esforço P · confiança alta · risco baixo, ordem de tabulação
  - **Depende de** — sem dependências
  - **Onde** — Canais → Criar ou Editar · `public/app.js:2024-2057`, `public/panel.html:316-319`
  - **Reproduzir** — Focar uma caixa disponível e premir Espaço. As duas listas são substituídas e perde-se o foco quando a pessoa pretende continuar a marcar.
  - **Correção** — Guardar o ID e a posição. Após mover, focar o próximo candidato permitido, ou a pesquisa se esgotou a lista. Aplicar regra equivalente ao remover. Anunciar a contagem existente.
  - **Aceite** — Conseguir marcar três destinos seguidos com teclado, excluir um, filtrar e chegar a Guardar sem reiniciar a tabulação. Saltar grupos bloqueados.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · Nos dois motores o foco passou para `BODY` após uma escolha.
  - **Verificação** — 23/12/2026 · O teste inicial saltou um contacto porque o índice incluía grupos bloqueados. Depois da correção, três Espaços selecionaram os destinos disponíveis. Desmarcar, filtrar e avançar até Guardar manteve o foco.

<a id="c4"></a>

- [x] **C4** — concluída — Evitar perder o foco em cada atualização do Histórico
  - **Prioridade** — impacto médio · esforço P · confiança alta · risco médio, atualização dos resultados
  - **Depende de** — sem dependências
  - **Onde** — Histórico → Resultados · `public/app.js:2333-2365`, `public/app.js:2443-2446`
  - **Reproduzir** — Manter um agendamento futuro na página, focar Resultados e esperar mais de dois segundos. A lista substitui todos os controlos mesmo sem mudança de estado.
  - **Correção** — Preservar nós por `sendId` ou repor pelo par ID e ação se o foco ainda estava na lista. Ajustar a consulta de agendamentos distantes usando o temporizador já usado em Resultados.
  - **Aceite** — Depois de três atualizações manter foco, filtro, página e detalhe aberto. Continuar a atualizar envios em curso. Se a linha desaparecer, focar a seguinte ou o título dos resultados.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · Aos 2,4 s o foco estava em `BODY`.
  - **Verificação** — 23/12/2026 · O foco permaneceu em Resultados durante a atualização do estado. Atualizar com o texto original expandido conservou o detalhe e o foco no resumo.

<a id="p12"></a>

- [x] **P12** — concluída — Proteger o texto ao voltar da página inteira
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco médio, privacidade e navegação
  - **Depende de** — sem dependências
  - **Onde** — `/compose` → Voltar do navegador · `public/app.js:323-342`, `public/app.js:1097-1148`, `public/app.js:1675-1697`
  - **Reproduzir** — Abrir Nova mensagem, escrever, expandir, usar Voltar do navegador e abrir de novo. O editor reinicializa o texto sem oferecer recuperação.
  - **Correção** — Guardar o rascunho apenas em memória da associação ao navegar para trás e oferecer Retomar ou Descartar. Separar essa saída de Cancelar explícito. Revalidar destinos e datas antes de enviar.
  - **Aceite** — Voltar e retomar conserva texto e permite rever destinos. Descartar, envio concluído, saída e troca de conta eliminam o conteúdo. Nada é escrito em armazenamento persistente. Testar também a origem `/templates`.
  - **Histórico** — 23/12/2026 · Chromium, 390 · O texto sobreviveu à expansão e à rotação. Após Voltar e reabrir, o campo estava vazio.
  - **Verificação** — 23/12/2026 · Voltar e retomar preservou o texto e os dois destinos da seleção. Descartar e cancelar explicitamente limparam o compositor. Na origem /templates o rascunho foi retomado sem gravar o texto em localStorage ou sessionStorage.

<a id="p13"></a>

- [x] **P13** — concluída — Permitir encontrar o envio pelo ID do recibo
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco médio, pesquisa em várias tabelas
  - **Depende de** — sem dependências
  - **Onde** — Histórico → pesquisa · `public/app.js:127-129`, `public/app.js:2316-2318`, `src/channels.ts:185-208`
  - **Reproduzir** — Copiar o ID completo de um agendamento da primeira linha, colar na pesquisa e aguardar 300 ms. O próprio envio desaparece. Quem recuperou um recibo tem de conhecer outros dados para o localizar.
  - **Correção** — Comparar também o ID de envio exato nas duas origens da consulta, preservando o isolamento por conta. Atualizar a indicação do campo e o guia.
  - **Aceite** — Encontrar pelo ID um direto, uma seleção e um canal, inclusive na segunda página. Tipo e estado continuam a restringir o resultado. O ID de outra conta não devolve dados.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · O identificador de 36 caracteres devolveu zero linhas. A consulta atual omite `sendId`.
  - **Verificação** — 23/12/2026 · Consultas por ID encontraram direto, canal e lote. Filtro incompatível e consulta do lote por outra conta não devolveram resultados.

<a id="p14"></a>

- [x] **P14** — concluída — Pesquisar no Histórico o telefone tal como aparece na interface
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, falsos positivos em texto
  - **Depende de** — sem dependências
  - **Onde** — Histórico → pesquisa por número · `public/app.js:2235-2239`, `public/app.js:1748-1754`, `src/channels.ts:14`, `src/channels.ts:199-205`
  - **Reproduzir** — Copiar o telefone com «+» e pesquisar. Repetir sem o sinal. Só a segunda consulta encontra os envios, apesar da indicação «nome ou número».
  - **Correção** — Quando a consulta tiver formato telefónico, procurar também a versão só com dígitos em destinos diretos e membros de lotes. Preservar pesquisa textual e de grupos.
  - **Aceite** — «+», espaços, hífen e parênteses dão o mesmo conjunto que os dígitos. Uma frase com números continua a ser procurada como texto. Testar com filtros e paginação.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · A pesquisa com indicativo precedido de «+» devolveu zero. Sem o sinal surgiram 30 na primeira página e dois na seguinte.
  - **Verificação** — 23/12/2026 · A pesquisa por telefone com sinal, espaços, parênteses e hífen encontrou o mesmo envio que a pesquisa por dígitos.

<a id="p15"></a>

- [x] **P15** — concluída — Distinguir histórico vazio de falha na consulta
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, estado de ação destrutiva
  - **Depende de** — sem dependências
  - **Onde** — `/settings` → Histórico de envios · `public/app.js:1612-1619`, `public/panel.html:25-33`, `public/style.css:343`
  - **Reproduzir** — Com um envio terminado, devolver 503 a `/api/history/availability` no navegador. A interface anuncia «Nenhum histórico para excluir» mesmo havendo registos elegíveis.
  - **Correção** — Separar consulta em curso, desligado, erro, vazio e disponível. Manter a ação bloqueada quando não se sabe o resultado. Mostrar erro recuperável e atualizar na próxima consulta.
  - **Aceite** — Só `canClear=false` confirmado apresenta vazio. Em 503 ou sem ligação o motivo é visível. Repor a API habilita a ação. Manter as duas confirmações e a proteção de pendentes.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · O pedido independente à API devolveu `canClear=true` durante o falso vazio.
  - **Verificação** — 23/12/2026 · Falha 503 apresentou o motivo e desativou a exclusão. Após reposição da API, a ação voltou a ficar disponível. A suíte verificou a dupla confirmação.

<a id="p16"></a>

- [x] **P16** — concluída — Explicar o limite e o conteúdo admissível do valor personalizado
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, contagem Unicode e tradução
  - **Depende de** — sem dependências
  - **Onde** — `/placeholders` → Criar · `public/panel.html:75-85`, `public/library.js:195-214`, `src/api.ts:180`, `src/api.ts:351-352`, `src/placeholders.ts:27`
  - **Reproduzir** — Preencher um nome livre e 4097 letras em Valor. Guardar devolve uma indicação genérica de formato e limites em `/docs`, sem identificar o campo.
  - **Correção** — Validar conteúdo visível e 4096 pontos de código antes da chamada, como no editor. Associar ajuda, contador e erro ao campo, manter o valor e focá-lo. Preservar a validação do servidor.
  - **Aceite** — 4096 letras ou emojis simples válidos são aceites. 4097, espaços ou texto invisível dão erro local sem POST ou PUT. Corrigir permite guardar. Repetir a 320.
  - **Histórico** — 23/12/2026 · Ambos, 1366 · O servidor devolveu 400 e o formulário remeteu para a documentação.
  - **Verificação** — 23/12/2026 · Erro local com 4097 caracteres, espaços e conteúdo invisível. Foco e descrição associados ao campo. Correção aceite com 4096 emojis a 320 px.

<a id="p17"></a>

- [x] **P17** — concluída — Evitar indicar uma ligação desatualizada na documentação
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, estado partilhado no cabeçalho
  - **Depende de** — sem dependências
  - **Onde** — `/docs` · `public/index.html:51`, `public/app.js:296-299`, `public/app.js:325-331`, `public/app.js:361-372`
  - **Reproduzir** — Abrir `/docs#swagger` diretamente e autenticar com a conta simulada ligada. O estado permanece «A ligar…». Ao entrar pelo painel mantém o último estado porque o ciclo de consulta é interrompido.
  - **Correção** — Enquanto a documentação estiver visível, consultar apenas o estado necessário ao cabeçalho e atualizar o indicador. Evitar iniciar a carga das listas do painel. Cancelar o temporizador ao sair.
  - **Aceite** — Acesso direto indica o estado atual. Simular queda e recuperação no guia e no Swagger. Regressar ao painel mantém um único ciclo de consultas.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · Após 3,3 s ainda indicava «A ligar…». O ramo de documentação sai sem iniciar `poll`.
  - **Verificação** — 23/12/2026 · Entrada direta no Swagger acompanhou a queda e recuperação do estado sem consultar contactos ou grupos.

<a id="ia3"></a>

- [x] **IA3** — concluída — Dar acesso a todos os pedidos em Agendamentos
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco médio, posição após cancelamento
  - **Depende de** — sem dependências
  - **Onde** — Agendamentos · `public/panel.html:262-269`, `public/app.js:2127-2143`, `src/channels.ts:199-220`, `src/api.ts:500-511`
  - **Reproduzir** — Criar 31 pedidos futuros, o primeiro com vencimento mais próximo. Abrir o separador. «30+» indica outros pedidos mas não há navegação para lá chegar. É preciso mudar para Histórico, filtrar e paginar.
  - **Correção** — Reutilizar os controlos Anterior, Seguinte e a consulta com `offset` do Histórico. Preservar a ordenação contratada e indicar o critério. Após cancelar o último item voltar à última página com dados.
  - **Aceite** — Com 0, 30, 31 e 61 pedidos, todos podem ser vistos e cancelados sem mudar de separador. Verificar primeira e última páginas a 320 e 1366, atualização e troca de conta.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · A última linha era a marcação 2. A marcação 1 estava fora das 30 devolvidas.
  - **Verificação** — 23/12/2026 · A 320 e 1366 px foram enumerados os IDs com 0, 30, 31 e 61 pedidos. Cancelar o único item da última página voltou à anterior. Trocar a conta limpou a lista.

<a id="ia4"></a>

- [x] **IA4** — concluída — Manter a revisão acessível no fim de listas extensas
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco médio, espaço útil e foco
  - **Depende de** — sem dependências
  - **Onde** — Painel → seleção múltipla · `public/panel.html:195-209`, `public/app.js:759-778`, `public/style.css:526-531`
  - **Reproduzir** — Fornecer 1000 contactos fictícios em `wa.contacts()`. Deslocar até ao último e marcá-lo. A ação individual continua visível, mas a contagem e Enviar aos selecionados só aparecem no início da página.
  - **Correção** — Mover o resumo para uma faixa que acompanhe a lista quando houver seleção. Manter Limpar e Enviar aos selecionados disponíveis. Recolher os nomes num controlo expansível. Reservar espaço para a última linha e retirar a faixa ao abrir diálogos.
  - **Aceite** — A 320, 390, 844 e 1366, marcar o último destino e rever sem regressar ao topo. Remover nomes por teclado e toque. Não cobrir o foco, última ação, mensagens de erro ou barra do navegador. Manter a seleção entre listas.
  - **Histórico** — 23/12/2026 · Chromium, 390 com toque · O topo de `#batch-review` ficou em y ≈ −61 472 px. A ação individual visível não revê a seleção.
  - **Verificação** — 23/12/2026 · Com 1000 contactos, seleção no fim, revisão e 40 deslocações de foco com Shift+Tab sem sobreposição a 320, 390, 844 e 1366 px. Remoção por teclado e toque. O erro de favorito ficou abaixo da barra.

<a id="ia5"></a>

- [x] **IA5** — concluída — Explicar nomes reservados que pertencem a outros idiomas
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, nomes antigos e traduções
  - **Depende de** — sem dependências
  - **Onde** — `/placeholders` → automáticos · `public/library.js:102-120`, `src/placeholders.ts:5-20`, `src/library.ts:90-92`, `public/i18n.js:66-73`
  - **Reproduzir** — Pesquisar `{name}` em português. Sem correspondências, tentar criar `name` com um valor válido. A API recusa o nome reservado sem indicar o campo equivalente.
  - **Correção** — Indexar os nomes automáticos dos catálogos já carregados por campo canónico. Ao encontrar um nome alternativo, revelar a equivalência e a reserva no resultado e na validação. Manter os treze campos principais e a precedência de personalizados legados.
  - **Aceite** — `{name}` encontra `{nome}` em português e a pesquisa inversa funciona em inglês. Um personalizado legado continua utilizável. Não listar todas as variantes em permanência. Confirmar a 320 em RTL.
  - **Histórico** — 23/12/2026 · Ambos, 1366 em pt-PT · Pesquisa sem correspondência seguida de 409 «Nome reservado pelo sistema».
  - **Verificação** — 23/12/2026 · A pesquisa por {name} encontrou {nome}. A pesquisa por {nome} encontrou o equivalente em inglês, árabe e urdu a 320 px. O formulário explicou a reserva.

<a id="c5"></a>

- [x] **C5** — concluída — Conservar o foco e permitir setas nas categorias de emojis
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco baixo, navegação dos separadores
  - **Depende de** — sem dependências
  - **Onde** — Editor → Emojis · `public/panel.html:145-149`, `public/app.js:1293-1313`, `public/app.js:383-404`
  - **Reproduzir** — Abrir emojis, usar Shift+Tab a partir da pesquisa e tentar mudar de categoria com as setas. Enter recria todos os botões e perde o foco.
  - **Correção** — Adaptar a navegação de separadores do painel. Manter um único ponto de Tab, setas conforme a direção, Home, End e categoria ativa focada. Associar o painel de resultados à categoria.
  - **Aceite** — Setas e Enter mudam a categoria sem enviar, o foco fica na categoria escolhida, Tab chega à pesquisa e Esc volta ao texto. Verificar ar, ur e pt-PT.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · A seta não mudou a categoria e Enter deixou `BODY` ativo.
  - **Verificação** — 23/12/2026 · Setas e Enter mantiveram a categoria ativa, Tab chegou à pesquisa e Esc voltou à mensagem em ar, ur e pt-PT.

<a id="c6"></a>

- [x] **C6** — concluída — Ampliar a área de seleção individual sem ativar o favorito
  - **Prioridade** — impacto médio · esforço M · confiança alta · risco médio, sobreposição com a estrela
  - **Depende de** — sem dependências
  - **Onde** — Pessoas, Grupos e Canais · `public/app.js:733-757`, `public/style.css:508-519`
  - **Reproduzir** — Comparar a caixa individual, a estrela e Enviar com toque emulado. Apenas o quadrado de 19×19 ativa a seleção individual. O nome não é um rótulo clicável e a estrela começa a 22 px do início.
  - **Correção** — Criar uma área de toque associada à caixa com rótulo próprio. Reposicionar estrela e texto em colunas independentes. Reutilizar `--control` e preservar a densidade visual e o nome acessível.
  - **Aceite** — A 320 e 390 alvos de 44×44 em toque sem interseção. Testar centro e margens, nomes longos, RTL, grupo bloqueado e Espaço. Selecionar nunca marca favorito nem abre envio.
  - **Histórico** — 23/12/2026 · Chromium, 390 com toque · Medição de 19×19 contra 44×44 nas ações adjacentes. A proposta é ergonómica, sem conclusão formal sobre conformidade.
  - **Verificação** — 23/12/2026 · O toque junto à estrela em RTL ativou o favorito antes da correção. A caixa passou a ocupar 44 × 44 px. Margens, centro e Espaço selecionaram sem abrir o compositor nem marcar favorito.

<a id="p18"></a>

- [x] **P18** — concluída — Separar excesso de destinos de uma espera temporária
  - **Prioridade** — impacto médio · esforço G · confiança alta · risco médio, contrato de erros e quotas
  - **Depende de** — sem dependências
  - **Onde** — Pessoas → Selecionar todos → revisão · `public/app.js:623-638`, `public/app.js:189-200`, `src/config.ts:22`, `src/channels.ts:280-291`, `src/queue.ts:240-242`
  - **Reproduzir** — Selecionar os 1000 contactos e pedir revisão. Com o limite de 100 a resposta é 429 e o painel aconselha esperar um segundo. Esperar não reduz a seleção e o bloqueio temporário também afeta consultas.
  - **Correção** — Distinguir por código de erro estável o limite estrutural da quota temporal. Informar máximo e total único após expansão, pedir redução e conservar a seleção. Evitar `Retry-After` para este erro e documentar compatibilidade. Não repartir nem enviar automaticamente.
  - **Aceite** — Com limite configurável, 100 destinos únicos passam e 101 pedem redução sem contagem decrescente. Dois canais sobrepostos contam uma vez por destino. A quota temporal verdadeira continua a obrigar à espera.
  - **Histórico** — 23/12/2026 · Chromium, 390 com toque · O aviso observado foi «Máximo de 100 destinos por envio. Aguarde 1 s.». O limite do servidor continuou válido.
  - **Verificação** — 23/12/2026 · Dois canais sobrepostos produziram 100 destinos únicos. O 101.º devolveu 400 com o total e sem Retry-After.

<a id="c7"></a>

- [x] **C7** — concluída — Manter o destino do botão após token inválido
  - **Prioridade** — impacto baixo · esforço P · confiança alta · risco baixo, texto de autenticação
  - **Depende de** — sem dependências
  - **Onde** — Acesso direto a documentação ou configurações · `public/app.js:267-276`, `public/app.js:285-306`
  - **Reproduzir** — Abrir `/docs#swagger`, submeter credencial fictícia inválida e fechar o aviso. O botão passa de «Abrir documentação» a «Entrar no painel», embora a rota se mantenha.
  - **Correção** — Reaplicar `loginView` ao terminar uma tentativa falhada e devolver o foco ao token após fechar o aviso. Manter o estado ocupado durante o pedido.
  - **Aceite** — Nas entradas por `/docs`, `/settings` e `/` o botão após erro conserva a intenção inicial em cada idioma. Corrigir a credencial com teclado abre o destino original e preserva o hash.
  - **Histórico** — 23/12/2026 · Chromium, 1366 · O pedido a `/panel` devolveu 401. O rótulo mudou e o foco regressou a `BODY`.
  - **Verificação** — 23/12/2026 · Nos 15 idiomas, a falha de acesso manteve o rótulo de /, /settings e /docs#swagger. Fechar devolveu o foco ao token e Enter com a credencial correta abriu o destino original.

## 8. Segunda verificação do painel · 26/12/2026

Esta recolha complementa a auditoria de 23/12. Os ensaios usam Chromium, uma conta simulada e uma base de dados em memória.

[Comparar as capturas antes e depois](ux-capturas/painel/README.md) · 320, 360, 390, 768, 1024 e 1440 px · português, inglês e árabe · temas claro e escuro.

| Tarefa | Problema observado | Correção e verificação |
|---|---|---|
| C8 · Hora | Escolher minutos exatos dependia dos controlos do navegador. | Edição direta em Início e Fim nas configurações e nos canais, com um único par de setas por campo. Toque nas horas ou nos minutos para escolher o que ajustar. Mantenha a seta premida para acelerar. No teclado, use ← e → para selecionar e ↑ e ↓ para ajustar. O calendário conserva os campos de hora e minuto sem abrir outro diálogo. Ensaiados 00:00, 09:05, 14:37 e 23:59, escrita com e sem separador, toque, setas e cancelamento. |
| C9 · Agendamento | Era difícil escolher uma hora próxima e distinguir o pedido da previsão de submissão. | Atalhos de 15, 30 e 60 minutos, confirmação explícita, fuso do navegador e previsão separada. Verificados a passagem da meia-noite, o intervalo inexistente na mudança de hora de Lisboa e Enter sem envio. |
| C10 · Janelas | Configurar dias um a um dificultava reconhecer períodos noturnos e conflitos entre horários. | Atalhos semanais, resumo com dia seguinte, pesquisa por cidade, hora local e desvio UTC. Verificados dias úteis, fim de semana, fusos de Lisboa e São Paulo e períodos sem interseção. O aviso compara a semana com os desvios UTC atuais. O servidor continua a calcular as próximas aberturas com as mudanças de hora. |
| C11 · Formulários | Os erros e as ações ficavam longe do campo em edição. | Nome, destinatários e horário em sequência, ações visíveis e erro junto ao campo com foco no primeiro problema. Verificados nome vazio, hora inválida, fuso desconhecido, cancelamento e conversão de 1,25 minutos em 75 000 ms no pedido. |
| C12 · Destinatários | O resumo deslocava a lista e a linha desaparecia ao selecionar. | Barra inferior com contador e expansão, lista do canal com ordem estável. Verificadas a posição de uma linha intermédia entre 60 contactos, a deslocação interna e a navegação por teclado. Limpar a pesquisa preserva os destinatários escolhidos. |
| C13 · Mensagem e pesquisa | As ferramentas estavam dispersas e faltavam ações de limpeza consistentes. | Agrupadas as ferramentas de modelos e de edição. Verificados os botões de limpeza, os estados sem resultados, as ações do editor e a reposição conjunta de texto, tipo e estado no histórico. |
| C14 · Filas | As previsões não identificavam o fuso e a espera tinha pouco contexto. | Verificados o estado, a próxima tentativa e a conclusão com indicação do fuso do navegador. Quando a API devolve apenas `waiting`, a interface enumera as causas possíveis. |

Os testes de regressão estão em `test/panel.mjs`, incluindo o grupo «painel UX». Na comparação visual, a navegação vertical do calendário ocultava parte dos campos de hora a 768 px. Os botões passaram a ficar lado a lado no computador. A nova recolha confirmou os campos visíveis nessa largura. Nos 15 idiomas, a verificação adicional a 320 px conferiu os rótulos, a navegação com setas e a preservação da hora com Escape.

**Resultados de 26/12/2026** — `npm test` passou 91 testes, `npm run test:panel` passou 188 e `npm run test:load` passou 47. As três execuções terminaram sem falhas.

**Revisão C8** — Retirado o diálogo de horas. Passaram os 20 testes selecionados e as verificações de edição direta nas seis larguras da galeria.
