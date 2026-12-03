# TODO — Assistente de Tarefas

- [x] **Autenticação e isolamento dos dados:** login/cadastro via conta real Manus OAuth; tarefas e categorias associadas ao usuário autenticado e protegidas por procedimentos tRPC.
- [x] **Ciclo de vida e campos da tarefa:** criar, editar, concluir e excluir tarefas; cada uma tem título, descrição, vencimento com data e hora, prioridade Baixa/Média/Alta/Urgente, categoria e status A fazer/Em andamento/Concluída.
- [x] **Persistência full-stack:** tarefas e categorias armazenadas em MySQL provisionado, com migração Drizzle persistida e carregamento após recarregar.
- [x] **Organização, filtros e busca:** agrupamentos Hoje, Amanhã, Esta semana, Atrasadas, Depois e Concluídas; filtros por prioridade/categoria e busca textual.
- [x] **Categorias:** criar, editar e excluir categorias personalizadas com seletor de cores; dados vinculados à conta.
- [x] **Dashboard diário:** área “Resumo do Dia” com tarefas de hoje, contagem de atrasadas e tarefas de prioridade alta/urgente; sugestões automáticas e acionáveis, por exemplo informar quantas tarefas estão atrasadas e oferecer reorganização por prioridade.
- [x] **Assistente de organização:** inclusão de 2–30 tarefas em lote via lista, seguida de sugestão de organização por prioridade; sugestões úteis para atrasos/prioridades; perguntas simples respondidas com base nas tarefas, incluindo “O que eu tenho para fazer hoje?”, tarefas urgentes/atrasadas, amanhã, semana e resumo da lista.
- [x] **Lembretes:** indicadores visuais claros de atraso; notificações do navegador para vencimentos próximos e tarefas atrasadas quando autorizadas; permitir definir por tarefa sem lembrete ou lembrete 15 minutos, 1 hora, 1 dia ou 1 semana antes; estado de permissão e limitações explicadas nas configurações.
- [x] **Preferências:** modo claro/escuro salvo no dispositivo, configurações de notificações e perfil conectado com ação para sair.
- [x] **PWA e responsividade:** manifesto próprio, ícones, service worker e suporte à instalação; layout mobile-first responsivo com navegação inferior no celular.
- [x] **Interface e idioma:** textos em português do Brasil, design minimalista, paleta suave violeta, tipografia DM Sans/Manrope, cartões arredondados e animações leves com respeito a movimento reduzido.
- [x] **Acesso rápido:** botão flutuante e fluxo rápido para nova tarefa.
- [x] **Refinamento visual premium:** melhorar hierarquia visual, ritmo de espaçamento, superfícies, estados e animações suaves sem prejudicar leitura ou acessibilidade.
- [x] **Insights no dashboard:** calcular foco recomendado, carga próxima e progresso a partir das tarefas reais; tornar os insights acionáveis.
- [x] **Assistente aprimorado:** sugerir a próxima melhor tarefa com base em atraso, prazo e prioridade e responder perguntas comuns com resumos úteis.
- [x] **Experiência mobile nativa:** ajustar bottom navigation e botão flutuante às áreas seguras do aparelho, reforçar feedback visual e garantir navegação confortável com uma mão.

- [x] **Views de tarefas:** oferecer as visões “Hoje”, “Atrasadas”, “Esta semana” e “Por Prioridade”; disponibilizar um Kanban com as colunas “A fazer”, “Em andamento” e “Concluída”, permitindo mover tarefas entre status; disponibilizar Calendário mensal navegável que agrupe tarefas pela data de vencimento.
- [x] **Filtros rápidos e ordenação:** permitir filtrar tarefas por status, prioridade e categoria, além de busca textual; permitir ordenação por data, prioridade e status nas listas.
- [x] **Categorias personalizáveis:** permitir criar, editar e remover categorias com cores selecionáveis e aplicar categorias às tarefas e aos modelos.
- [x] **Subtarefas persistentes:** permitir adicionar, concluir, reabrir e remover subtarefas em checklist dentro de cada tarefa; salvar as alterações no banco e manter os registros isolados pelo usuário.
- [x] **Templates reutilizáveis:** permitir criar, listar, aplicar e excluir modelos com título, descrição, prioridade, categoria e checklist; aplicar um modelo ao formulário de uma nova tarefa e criar suas subtarefas junto à tarefa.
