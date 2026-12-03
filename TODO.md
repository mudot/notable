# TODO — Assistente de Tarefas

- [x] **Autenticação e isolamento dos dados:** login/cadastro via conta real Manus OAuth; tarefas e categorias associadas ao usuário autenticado e protegidas por procedimentos tRPC.
- [x] **Ciclo de vida e campos da tarefa:** criar, editar, concluir e excluir tarefas; cada uma tem título, descrição, vencimento com data e hora, prioridade Baixa/Média/Alta/Urgente, categoria e status A fazer/Em andamento/Concluída.
- [x] **Persistência full-stack:** tarefas e categorias armazenadas em MySQL provisionado, com migração Drizzle persistida e carregamento após recarregar.
- [x] **Organização, filtros e busca:** agrupamentos Hoje, Amanhã, Esta semana, Atrasadas, Depois e Concluídas; filtros por prioridade/categoria e busca textual.
- [x] **Categorias:** criar, editar e excluir categorias personalizadas com seletor de cores; dados vinculados à conta.
- [x] **Dashboard diário:** resumo do dia, tarefas de hoje, contagem de atrasadas e tarefas de prioridade alta/urgente.
- [x] **Assistente de organização:** inclusão de 2–30 tarefas em lote via lista, seguida de sugestão de organização por prioridade; sugestões para atrasos/prioridades; perguntas simples respondidas sobre tarefas de hoje, urgentes, atrasadas, amanhã e semana.
- [x] **Lembretes:** indicadores visuais para tarefas atrasadas e notificações do navegador para vencimentos próximos e tarefas atrasadas, condicionadas à permissão; estado da permissão e explicação de limitações nas configurações.
- [x] **Preferências:** modo claro/escuro salvo no dispositivo, configurações de notificações e perfil conectado com ação para sair.
- [x] **PWA e responsividade:** manifesto próprio, ícones, service worker e suporte à instalação; layout mobile-first responsivo com navegação inferior no celular.
- [x] **Interface e idioma:** textos em português do Brasil, design minimalista, paleta suave violeta, tipografia DM Sans/Manrope, cartões arredondados e animações leves com respeito a movimento reduzido.
- [x] **Acesso rápido:** botão flutuante e fluxo rápido para nova tarefa.

- [x] **Refinamento visual premium:** melhorar hierarquia visual, ritmo de espaçamento, superfícies, estados e animações suaves sem prejudicar leitura ou acessibilidade.
- [x] **Insights no dashboard:** calcular foco recomendado, carga próxima e progresso a partir das tarefas reais; tornar os insights acionáveis.
- [x] **Assistente aprimorado:** sugerir a próxima melhor tarefa com base em atraso, prazo e prioridade e responder perguntas comuns com resumos úteis.
- [x] **Experiência mobile nativa:** ajustar bottom navigation e botão flutuante às áreas seguras do aparelho, reforçar feedback visual e garantir navegação confortável com uma mão.
