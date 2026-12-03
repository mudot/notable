# Notable Tasks

Organizador pessoal de tarefas com assistente inteligente, persistência por conta e sincronização opcional com Google Calendar. Construído com React, Express, tRPC e Drizzle.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

## Google Calendar

Para habilitar a conexão OAuth, crie credenciais OAuth 2.0 do tipo aplicativo Web no Google Cloud Console e configure `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET` no `.env` local. Cadastre a URL de callback indicada pela aplicação nas credenciais OAuth do Google. O segredo é usado somente no servidor e não deve ser commitado; o `.env` está excluído do Git. O aplicativo solicita apenas o escopo de eventos do calendário.

## Renomeação do projeto

O projeto foi renomeado de **Assistente de Tarefas** para **Notable Tasks**. O nome de exibição compartilhado pelo código está centralizado em `shared/const.ts` como `APP_NAME`; esta mudança altera o conteúdo do projeto, sem renomear o repositório Git.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.
