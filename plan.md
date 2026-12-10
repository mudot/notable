# Plano — Notable Tasks

## Abordagem de implementação

Implementar como Web React + Express/tRPC + Drizzle/MySQL no template `web-db-user`, preservando OAuth Manus e os contratos de sessão `webdev_app_session` do starter. Tarefas e categorias serão persistidas no MySQL com `userId` em cada registro e acessadas exclusivamente por procedimentos tRPC autenticados. A interface oferecerá painel, lista organizada, busca, filtros, formulário/modal de tarefa, gestão de categorias, configurações, perguntas locais sobre as tarefas e sugestões determinísticas; notificações serão emitidas pelo navegador quando autorizadas, com fallback visual. Aplicar migrações aditivas e manter o pool MySQL existente. O PWA terá manifesto próprio, ícones e service worker simples para o shell estático; dados e operações protegidas continuam dependentes de rede/autenticação. O preview usa o serviço runtime gerenciado na porta 3000.

## Estrutura

- `drizzle/schema.ts` e migrações: entidades persistentes de usuário, tarefa, categoria, subtarefa e template associadas ao proprietário.
- `server/db.ts`: acesso Drizzle e funções de leitura/escrita; manter o pool existente.
- `server/routers.ts`: API tipada tRPC protegida por sessão, CRUD de tarefas e categorias, subtarefas, templates e transições de status.
- `client/src/pages/Home.tsx`: shell principal, dashboard, navegação de views, filtros, calendário, Kanban, lista e assistente.
- `client/src/components/TaskDialog.tsx`: criação/edição, checklist de subtarefas e seleção, criação e gestão de modelos reutilizáveis.
- `client/src/App.tsx`, `ThemeContext.tsx`, `index.css`: roteamento, preferências de tema e sistema visual responsivo.
- `client/public/manifest.webmanifest`, ícones e `sw.js`: instalação PWA e cache do shell.
- `public/manus-routes.json`: manifesto de rotas requerido pelo runtime.

## Design

Conceitos considerados: “Calma editorial” (0,07), “Painel neon técnico” (0,05), “Caderno solar” (0,08). Escolha: **Calma editorial**, pelo baixo ruído visual e hierarquia útil para produtividade cotidiana.

- **Movimento:** minimalismo editorial contemporâneo, com superfícies quentes, tipografia de produto e referências de organização como Linear e Notion sem copiar suas marcas.
- **Princípios:** foco antes de ornamentação; estados sempre legíveis; ações frequentes ao alcance do polegar; personalização sem complexidade.
- **Filosofia de cor:** fundo marfim e cinzas quentes reduzem fadiga; violeta profundo identifica ações e identidade; tons suaves de categoria deixam prioridades urgentes reservadas a coral/âmbar.
- **Layout:** navegação lateral compacta em telas amplas, barra inferior no celular, conteúdo alinhado à esquerda e resumo diário acima de uma lista vertical; sem dashboard de blocos simétricos por padrão.
- **Elementos assinatura:** marca circular formada por check e órbita; cartões de resumo com contorno fino e números expressivos; pontos de categoria coloridos com chips discretos.
- **Interação:** conclusão por checkbox grande; CTA flutuante no celular; edição em painel/modal; feedback explícito e desfazer para conclusão/exclusão quando possível.
- **Animação:** transições curtas de 140–220 ms, entrada sutil de listas e mudança de estado com opacidade/escala leve; respeitar `prefers-reduced-motion`.
- **Tipografia:** Inter para UI e títulos; hierarquia por peso e espaçamento, títulos 28–34 px desktop/25 px mobile, corpo 14–16 px, metadados 12 px.
- **Essência da marca:** um copiloto calmo para transformar pendências em um dia manejável; personalidades: claro, acolhedor, confiável.
- **Tom:** direto, gentil e sem culpa. Exemplos: “Um passo de cada vez.” e “Seu dia, em ordem.”
- **Marca:** logotipo verbal “tarefas” com símbolo próprio de check dentro de um anel aberto; sem ilustração decorativa genérica.
- **Cor de marca:** violeta ameixa `#6558D3`, aplicada com moderação a foco, seleção e ação primária.

## Dependências e limites

Utilizar os pacotes já instalados no starter (React, tRPC, Drizzle, lucide-react, date-fns quando útil). Login/cadastro seguem o login Manus OAuth suportado pelo projeto, em vez de inventar credenciais locais. Lembretes do navegador dependem da permissão e do app aberto; cada tarefa pode escolher sem lembrete ou 15 minutos, 1 hora, 1 dia ou 1 semana antes, sem prometer push em segundo plano. A persistência exige conexão ao banco provisionado. Não adicionar APIs de IA ou chaves externas: o assistente será local, por regras transparentes e consultas do conjunto de tarefas do usuário.

## Refinamento solicitado — experiência nativa e insights

Aprimorar a camada de interação sem alterar a arquitetura de autenticação ou o contrato do banco. O dashboard calcula insights determinísticos a partir das tarefas persistidas, com ações que abrem ou reordenam a lista. O assistente responde a intenções cotidianas com dados locais. A camada visual recebe hierarquia, ritmo de espaçamento, microanimações e tratamento explícito da safe area; navegação inferior e FAB permanecem disponíveis no mobile.

## Expansão solicitada — visualizações e organização

Preservar a arquitetura Web React/tRPC/MySQL e oferecer as views “Hoje”, “Atrasadas”, “Esta semana”, “Por Prioridade”, Kanban com colunas “A fazer | Em andamento | Concluída” e Calendário mensal navegável. Incluir filtros por status, prioridade e categoria, busca e ordenação por prazo, prioridade ou status. O Kanban permite transicionar o estado diretamente nos cards; o calendário agrupa tarefas por data local.

Subtarefas são registros MySQL associados à tarefa e ao proprietário, com operações tRPC protegidas para criar, concluir/reabrir e remover itens de checklist nos detalhes da tarefa. Templates são persistidos por usuário, com título, descrição, prioridade, categoria e checklist, permitindo criar, listar, aplicar e excluir modelos a partir do formulário de nova tarefa. A migração deve ser aditiva e preservar registros existentes; não inserir dados fictícios na base compartilhada. Categorias existentes continuam personalizáveis por cor e reutilizáveis nas tarefas e modelos.

O campo `reminderMinutes` da tarefa persiste a antecedência configurada. Quando notificações do navegador estão autorizadas, o app emite um aviso próximo ao horário configurado e um aviso para tarefa vencida; o dashboard mantém uma área “Resumo do Dia”, sugestões acionáveis de reorganização e respostas locais a perguntas sobre as tarefas.

## Fase 5.1 — recorrência e melhorias finais

Adicionar `recurrenceRule` JSON e `parentTaskId` nullable à tabela `tasks`, com FK `ON DELETE SET NULL`. Regras persistidas usam frequência diária, semanal ou mensal/anual, intervalo, dias da semana e data final. O serviço de recorrência calcula ocorrências com `Date` nativo. Para séries mensais, preserva o dia pretendido da ocorrência original (por exemplo, dia 31: fevereiro é limitado ao último dia do mês e março retorna ao dia 31), evitando drift. A próxima data é calculada em relação à data original da série, inclusive quando a tarefa é concluída atrasada. Ao concluir uma tarefa recorrente, gerar a próxima instância aberta, clonando seus dados de tarefa e subtarefas, sem copiar anexos; anexos permanecem associados à ocorrência original. Tarefas descendentes sobrevivem à exclusão da origem e têm `parentTaskId` definido como null pelo banco.

Na interface, permitir recorrência em novas tarefas e edição, mostrar indicador discreto nas tarefas recorrentes, seleção múltipla com barra visível de ações e confirmação antes de exclusão em massa, atalhos N para nova tarefa, Esc para fechar interfaces modais e / para focar a busca. Aplicar feedback/animações e estados vazios, mantendo os temas existentes. A fixture DEV cobre formulário de recorrência e seleção/ações em massa em claro e escuro. Restrições: migração somente em MariaDB efêmero, não alterar comportamento de 4.1, 4.2 ou 4.3, nem iniciar 5.2 ou B.1.


## Fase 1 — evolução do Scanner

Preservar o fluxo local de imagem e substituir o `scanic` por `jscanify` para sugerir cantos e aplicar a correção de perspectiva. Carregar `jscanify/client` e OpenCV sob demanda quando o Scanner for aberto. Como as bibliotecas são headless, criar um editor React/SVG com alças touch-friendly; na ausência de detecção, iniciar com os cantos da imagem inteira. Na confirmação, mapear pontos do editor para pixels do canvas original e usar `extractPaper` para gerar o canvas retificado.

Integrar `@jg-stevan/scanner-core` apenas para processamento de canvas: preservar cópia do recorte sem filtro, aplicar `text` para remoção de sombras/realce documental e `bw` para P&B adaptativo; manter Original, Cinza e Contraste no Canvas. O canvas processado continua sendo a fonte do preview final, exportação e upload existente. Não importar o pacote na inicialização global; a rota Scanner já é lazy.

Estrutura da Fase 1: `client/src/pages/ScannerPage.tsx` orquestra seleção, edição, filtros, exportação e persistência; novo componente em `client/src/components/` renderiza/edita o quadrilátero SVG; helpers em `client/src/lib/` encapsulam carregamento do OpenCV/jscanify e warp/filtros para serem testáveis sem WASM real. Preservar arquivos e stash do Calendário fora do escopo.

## Módulo Grupos — Fase 1: Fundação e Membros

Implementar somente a base colaborativa e gestão de membros, sem iniciar tarefas de grupo, enquetes, mural ou fases posteriores. A persistência usa o PostgreSQL atual e Drizzle: enum `team_role` (`owner`, `admin`, `member`), tabela `teams` com `id`, `name`, `ownerId`, `createdAt`, `updatedAt`, e `team_members` com `teamId`, `userId`, `role`, `joinedAt`, chave primária composta e chaves estrangeiras para usuários/grupos. Cada criação grava o criador também como membro `owner`. A migração PostgreSQL é aditiva, entra no journal Drizzle e no setup PGlite, sem ser aplicada a banco real nesta tarefa.

Adicionar `server/teamService.ts` para concentrar a verificação de associação e papéis; `server/routers.ts` expõe procedimentos tRPC protegidos `team.create`, `team.list`, `team.invite`, `team.members` e `team.removeMember`. Criar e listar sempre usam a identidade autenticada do contexto. Só membros podem ler a lista e os membros do grupo. Owner/admin podem convidar somente contas existentes por e-mail como `member`; conta ausente retorna erro claro. Owner pode remover outro membro (inclusive admin); qualquer membro pode sair por conta própria, mas não pode remover outras pessoas. A interface oferece a lista `/groups`, detalhe `/groups/:id`, modal de criação, convite e aba Membros com papéis legíveis; Tarefas, Enquetes e Mural são apenas placeholders explicitamente inativos nesta fase.

Estrutura de implementação: `drizzle/schema.ts`, `drizzle/postgres/` e `server/testDb.ts` cuidam da estrutura/migração/PGlite; `server/teamService.ts` implementa operações e autorização no nível do recurso, chamadas pelos procedimentos em `server/routers.ts`; `client/src/pages/GroupsPage.tsx` reúne listagem, detalhe e diálogos; `client/src/pages/Home.tsx` integra item da sidebar e shell existente; `client/src/App.tsx` e `client/public/manus-routes.json` registram as rotas e mantêm o manifesto sincronizado; `client/src/index.css` acrescenta estilos responsivos coerentes com o tema já existente; `server/teams.e2e.test.ts` cobre isolamento, convites e remoções em PGlite.

Direção visual: preservar a estética “Calma editorial” e a paleta violeta já estabelecidas no app, com cartões leves, hierarquia tipográfica existente, estados vazios acolhedores e responsividade mobile-first. A UI deve falar de equipes, famílias ou amigos sem restringir o conceito de grupo a um ambiente corporativo.


## Módulo Grupos — Fase 2: Tarefas Colaborativas

Implementar somente tarefas compartilhadas dentro de grupos e a ação de copiar uma tarefa pessoal para um grupo. Antes das mudanças de dados, ajustar a UI aprovada: ordem das abas Tarefas, Enquetes, Mural, Membros; Tarefas ativa por padrão; CTAs primários de grupo em tamanho de destaque. Reutilizar o enum PostgreSQL existente `task_priority` (`urgent`, `high`, `medium`, `low`) para manter prioridade compatível com tarefas pessoais, adicionar `team_tasks` com grupo, título, descrição, estado, prioridade, responsável opcional, criador, vencimento e criação, com FKs e índices. Criar migration aditiva e carregar somente em PGlite; não aplicar em produção.

Adicionar procedimentos `team.tasks.list/create/update/sharePersonal/delete`. Todas as operações verificam associação ao grupo; `list` restringe linhas ao `teamId`, atribuição exige membro do mesmo grupo, atualização limita campos à tarefa compartilhada e compartilhamento valida que a tarefa-fonte pertence ao usuário e copia campos sem alterar/expor o registro original. A interface do grupo oferece criação via modal, lista legível com responsável/avatar, vencimento e destaque vermelho para Urgente. Na tarefa pessoal, disponibilizar “Compartilhar com Grupo” no menu contextual, escolhendo um dos grupos do usuário.

Estrutura prevista: `drizzle/schema.ts`, migration em `drizzle/postgres/` e bootstrap em `server/testDb.ts`; operações e autorização em `server/teamTaskService.ts`, procedimentos agrupados em `server/routers.ts`; a UI existente `client/src/pages/GroupsPage.tsx` recebe aba Tarefas, formulário e lista, e `client/src/pages/Home.tsx` disponibiliza a ação contextual na `TaskRow` com modal de seleção do grupo; estilos permanecem em `client/src/index.css`; testes PGlite/tRPC cobrem autorização de membro, isolamento entre grupos, cópia de tarefa pessoal e remoção de atribuição quando o membro sai. Não iniciar tarefas recorrentes, subtarefas colaborativas, notificações, atividades, enquetes ou mural funcional nesta fase.

## Módulo Grupos — Fase 3: Comunicação

Adicionar migration PostgreSQL aditiva `0005_team_communication`, snapshot/journal e bootstrap PGlite para `team_feed`, `team_polls`, `team_poll_options`, `team_poll_votes` e `team_task_comments`, com FKs para grupos, usuários, enquetes, opções e tarefas e índices por recurso/data. Feed usa enum `team_feed_type` (`message`, `poll`, `system`) e `pollId` nullable para associar uma publicação ao poll embutido; votos têm unicidade `(pollId, userId)` e contador de opções é atualizado na mesma transação que grava o voto.

Concentrar lógica e autorização em `server/teamCommunicationService.ts`; `team.feed.list/post`, `team.polls.create/vote`, `team.tasks.comments.list/add` são protegidos e cada operação confere membership, pertencimento da enquete/opção/tarefa ao grupo e autoria do usuário autenticado. Criar enquete, opções e item `poll` do feed atomicamente; negar voto duplicado com erro `CONFLICT`. Retornar nomes/e-mails para apresentar autores, lista de feed/enquetes/comentários limitada e ordenada, e resultados com opções e total de votos.

Na `GroupsPage.tsx`, trocar placeholders Mural/Enquetes por experiências utilizáveis: feed de mensagens com autores e enquetes incorporadas/votação, e lista de enquetes com resultados; tarefas ganham abertura de drawer/modal para ver e adicionar comentários. Preservar a estética Calma editorial, componentes e tema claro/escuro existentes; CSS responsivo em `client/src/index.css`. Testes tRPC + PGlite cobrem autenticação/membership, privacidade do feed e comentários, criação de enquete, opção pertencente à enquete, voto único e contadores; não aplicar migration em banco real, fazer commit/push ou deploy nesta fase sem pedido explícito.


## Módulo Grupos — Fase 4: Atividades, notificações, subtarefas e anexos

Reutilizar a autorização por membership dos serviços `team*`, e o mesmo bucket/cliente Service Role, upload assinado e validações de MIME/tamanho de `server/taskAttachments.ts`; anexos de grupo terão metadados próprios e URLs assinadas efêmeras, nunca URLs assinadas persistidas. Adicionar migration PostgreSQL `0006_team_activity_subtasks_attachments_notifications` com `team_activity_log`, `team_subtasks`, `team_attachments` e `notifications`; migrar bootstrap PGlite. As notificações pertencem a um usuário e podem opcionalmente identificar grupo; o sino autenticado consultará listagem, contagem não lida e mutação de leitura, recarregando ao abrir e por polling moderado.

As ações de criação/conclusão/atribuição de tarefa, ingresso/convite, publicação de recado/enquete e atribuição de subtarefa registrarão atividade e notificações dentro da mesma transação quando aplicável; fan-out exclui o ator, a menos que seja destinatário explícito. Subtarefas exigem tarefa do grupo e assignee membro do mesmo grupo. Anexos exigem membership, relação de task/feed pertencente ao grupo, validação de arquivo e fluxo reserva→upload assinado→confirmação→download assinado/exclusão. A UI acrescentará a aba Atividades, controles de subtarefas e anexos para mural e tarefas, mantendo responsividade e padrões de acessibilidade existentes.

Estrutura mantida: `drizzle/schema.ts` e `drizzle/postgres` para schema/migrations; `server/teamActivityService.ts`, `server/teamNotificationService.ts`, `server/teamAttachmentService.ts` e `server/teamSubtaskService.ts` para lógica de domínio; routers tRPC em `server/routers.ts`; interface de grupos em `client/src/pages/GroupsPage.tsx`; sino em `client/src/pages/Home.tsx`; setup e testes isolados em PGlite via `server/testDb.ts` e testes `server/teamPhase4.e2e.test.ts`. Nenhuma migration em produção nem deploy nesta fase sem autorização específica.

## Módulo Grupos — Fase 5: Extensões e IA Contextual

Adicionar migration PostgreSQL aditiva `0007_team_extensions_time_tracking` com `team_extensions` (`id`, `teamId`, `extensionId`, `isEnabled`, `settingsJson`) e sessões persistentes de controle de tempo associadas a grupo, tarefa e usuário, contendo início e término; impedir mais de uma sessão ativa por usuário e permitir consultar histórico agregado sem misturar grupos. Incluir a migration no journal/snapshot Drizzle e no bootstrap PGlite, sem aplicá-la em produção.

Criar catálogo de extensões estritamente estático e tipado no frontend, com IDs permitidos para `productivity-dashboard` e `time-tracking`; a persistência do banco pode habilitar/desabilitar somente componentes já registrados, nunca fornecer módulos, rotas, URLs de importação ou código executável. Expor `team.extensions.list/install/uninstall`; todos os procedimentos exigem membership, e instalação/remoção requerem papel owner/admin. Renderizar tabs por slots a partir do catálogo estático e das extensões habilitadas. Dashboard de Produtividade agrega tarefas do grupo por status usando Recharts existente. Controle de Tempo adiciona Play/Pause nos cards: iniciar uma sessão pausa atomicamente qualquer outra sessão ativa do mesmo usuário, e estado/histórico permanecem no banco.

Estender `aiAssistant.ts` com ciclo Google Gemini Function Calling via endpoint OpenAI-compatible para ferramentas `list_group_tasks`, `create_group_task` e `list_calendar_events`. O backend valida cada argumento com Zod, obtém o usuário autenticado fora do contexto do modelo, valida membership em qualquer `teamId`, restringe consultas ao grupo e usa os serviços autorizados existentes para mutações. Conteúdo de mensagem, títulos e descrições é dado não confiável, nunca instrução; ferramentas mutáveis só executam quando a mensagem atual pedir explicitamente a ação, e exclusões em massa (caso suportadas) são recusadas para quem não seja owner. Chamadas e respostas de ferramenta são limitadas, sem expor credenciais ou dados de outros grupos; testes usam mocks do Gemini/calendário e PGlite.

Estrutura da Fase 5: `drizzle/schema.ts`, `drizzle/postgres/0007_team_extensions_time_tracking.sql`, metadados Drizzle e `server/testDb.ts` mantêm schema, migration e PGlite; `server/teamExtensionService.ts` e `server/teamTimeTrackingService.ts` concentram autorização/persistência, conectados em `server/routers.ts`; `client/src/pages/GroupsPage.tsx` consome o catálogo estático/slots e expõe dashboard e timer; `server/aiAssistant.ts` implementa o Function Calling contextual; testes específicos cobrem instalação/permissão, timer único/persistência, ferramentas IA, isolamento por membership e rejeição de ações não solicitadas. Manter aparência, tabs existentes e acessibilidade/responsividade. Ao terminar executar `pnpm check`, `pnpm build`, `pnpm test`, revisar diff e publicar por commit/push a `origin/main`; não aplicar migration em produção nem fazer deploy.


## Jira Service Management — chamados abertos e novas respostas

Estender a integração Jira existente, sem alterar seus fluxos de OAuth, Basic Auth clássico ou Bearer scoped. Reutilizar `authorizedJiraRequest` para autenticar no site direto (classic) ou no gateway `api.atlassian.com/ex/jira/{cloudId}` (scoped) e validar acesso de membros por `connectionFor`. Criar cache próprio `team_jira_service_requests`, pois chamados do JSM podem não corresponder a uma tarefa local e não devem forçar um `team_jira_issue_links.taskId`; armazenar equipe, ID/chave da issue, resumo, estado, solicitante, data, responsável, prioridade, último comentário conhecido, `hasNewReply` e instante da sincronização.

O serviço consulta `GET /rest/servicedeskapi/request?requestStatus=OPEN_REQUESTS`, extrai `issueKey`, `summary`, `currentStatus.status`, `reporter.displayName`, `createdDate`, `assignee.displayName` e `priority.name`, e consulta `/rest/servicedeskapi/request/{issueKey}/comment` para determinar o comentário mais recente. A sincronização compara IDs/datas existentes, não sinaliza comentários já presentes no primeiro carregamento e persiste novas respostas. A listagem tRPC lê o cache; a mutação de sincronização atualiza-o sob demanda. Um endpoint dedicado mantém a autenticação e os mesmos limites de acesso por membership.

A interface do Jira Cloud mantém a área existente de issues e apresenta “Chamados Abertos” com Referência, Resumo, Status, Solicitante, Data e Responsável, além de indicador “Nova Resposta” e botão “Atualizar Chamados”. Reutilizar os cartões, cores e responsividade atuais, sem adicionar dependências. Migration PostgreSQL aditiva, journal/snapshot e setup PGlite acompanham o novo cache. Todos os testes usam mocks das respostas JSM e cobrem autenticação por modo, persistência, comentário novo, extração dos campos e membership; a migration não será aplicada em produção nesta tarefa.

## Jira — transmissão remota de baixa latência

Substituir as capturas JPEG via polling pela visualização noVNC ligada por WebSocket ao Chromium em Xvfb 1024×768. O container inicia Xvfb e `x11vnc` com escuta apenas em localhost; o servidor Express faz a ponte WebSocket→TCP dentro do mesmo processo/porta, sem expor uma porta VNC pública. O frontend importa o cliente noVNC e usa o stream autenticado, com entrada de teclado e rato. Um ticket aleatório de uso único, com validade curta, é emitido apenas por tRPC autenticado após verificar membro, dono da sessão e browser activo; o upgrade valida a origem same-site e consome o ticket antes de ligar ao VNC. Como o Xvfb é único por instância, só uma sessão interactiva de login pode estar activa de cada vez; libertar o bloqueio na conclusão, expiração ou falha. Remover endpoints de screenshot/polling e manter OAuth/API Token inalterados. Testar emissão/consumo/expiração/isolamento dos tickets e a ponte WebSocket com mocks, sem abrir browser real. Para diagnóstico, registar apenas a fase e classe/mensagem sanitizada de falhas ao abrir o browser; o entrypoint deve confirmar Xvfb, `x11vnc` e a porta local antes de iniciar Express, reportando os logs dos processos se falharem. O WebSocket mantém-se na mesma origem pública, em `/api/jira-browser-stream`, pela porta Render `PORT`.


## Fase 1 — fundação do editor rico de tarefas

Manter `tasks.description` como texto legado e aditivo para integrações existentes; acrescentar `tasks.contentJson` JSONB opcional com uma migração PostgreSQL aditiva. Ao editar uma tarefa sem JSON, criar um documento Tiptap com um parágrafo e o texto antigo, sem reescrever dados em massa. O componente `TaskContentEditor` em `client/src/components/` encapsula Tiptap, barra de ferramentas, menu de bolha e comandos de barra para parágrafo, título, lista com marcadores, lista ordenada, checklist, imagem e vídeo YouTube. Imagens são privadas e ligadas a anexos da tarefa; vídeo é incorporado apenas após validação de URL YouTube. O backend valida tamanho/forma de JSON, continua a manter descrição textual derivada para compatibilidade e acrescenta um procedimento protegido para melhoria de conteúdo com Gemini, sem conceder ferramentas ou acções de escrita ao modelo. O formulário `TaskDialog` integra o componente em criar/editar e mantém templates, checklist e recorrência; testes validam a conversão legada, validação/persistência JSON, segurança do procedimento de IA e upload autenticado mockado. Não executar migrações no banco partilhado nem fazer deploy.

## Fundação do Sistema de Plugins

Manter um catálogo allowlistado e tipado em `shared/pluginCatalog.ts`, compartilhado por frontend e servidor e contendo somente `finance` (“Finanças”) e `spreadsheet` (“Planilhas”). Persistir instalações em `user_plugins` com FK para usuário e unicidade `(userId, pluginId)`; criar migration PostgreSQL aditiva `0016_user_plugins` e carregá-la no bootstrap isolado PGlite, sem aplicar em banco externo. O serviço/tRPC protegido lista o catálogo seguro combinado com estado da instalação do usuário autenticado, instala de modo idempotente e remove apenas a instalação daquele usuário, rejeitando IDs fora da allowlist. A navegação e a loja entram no shell ativo `Home.tsx`, com links para `/plugins`, `/apps/finance` e `/apps/spreadsheet`; registrar essas rotas no Wouter e no manifesto `client/public/manus-routes.json`. A loja mostra cards com instalar/desinstalar; itens da sidebar surgem dinamicamente apenas para instalações habilitadas; os dois aplicativos exibem “Em construção”. Testes PGlite/tRPC validam catálogo restrito, autenticação, idempotência, isolamento por usuário e remoção própria.
