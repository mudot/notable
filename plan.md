# Plano — Assistente de Tarefas

## Abordagem de implementação

Implementar como Web React + Express/tRPC + Drizzle/MySQL no template `web-db-user`, preservando OAuth Manus e os contratos de sessão `webdev_app_session` do starter. Tarefas e categorias serão persistidas no MySQL com `userId` em cada registro e acessadas exclusivamente por procedimentos tRPC autenticados. A interface oferecerá painel, lista organizada, busca, filtros, formulário/modal de tarefa, gestão de categorias, configurações, perguntas locais sobre as tarefas e sugestões determinísticas; notificações serão emitidas pelo navegador quando autorizadas, com fallback visual. Aplicar migrações aditivas e manter o pool MySQL existente. O PWA terá manifesto próprio, ícones e service worker simples para o shell estático; dados e operações protegidas continuam dependentes de rede/autenticação. O preview usa o serviço runtime gerenciado na porta 3000.

## Estrutura

- `drizzle/schema.ts` e `drizzle/0001_tasks.sql`: entidades persistentes de tarefa/categoria associadas ao usuário.
- `server/db.ts`: acesso Drizzle e funções de leitura/escrita; manter o pool existente.
- `server/routers.ts`: API tipada tRPC protegida por sessão, CRUD, categorias e resumo.
- `client/src/pages/Home.tsx`: shell principal, dashboard e lista com filtros, pesquisa e agrupamentos temporais.
- `client/src/components/TaskDialog.tsx`: criação/edição e visualização dos campos da tarefa.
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

Utilizar os pacotes já instalados no starter (React, tRPC, Drizzle, lucide-react, date-fns quando útil). Login/cadastro seguem o login Manus OAuth suportado pelo projeto, em vez de inventar credenciais locais. Lembretes do navegador dependem da permissão e do app aberto; não prometer push em segundo plano. A persistência exige conexão ao banco provisionado. Não adicionar APIs de IA ou chaves externas: o assistente será local, por regras transparentes e consultas do conjunto de tarefas do usuário.


## Refinamento solicitado — experiência nativa e insights

Aprimorar a camada de interação sem alterar a arquitetura de autenticação ou o contrato do banco. O dashboard passa a produzir insights determinísticos a partir das tarefas persistidas (principal recomendação, próximas 24 horas, distribuição de concluídas/abertas), com ações que abrem ou reordenam a lista. O assistente amplia a compreensão local de intenções cotidianas e converte sugestões em filtros/ordenação utilizáveis, sem depender de chamadas externas. A camada visual recebe superfícies de maior contraste, hierarquia, ritmo de espaçamento, microanimações e tratamento explícito da safe area; navegação inferior e FAB permanecem disponíveis no mobile com posições independentes.
