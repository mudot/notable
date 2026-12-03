# Notable Tasks

Organizador pessoal de tarefas com assistente inteligente, persistência por conta e sincronização opcional com Google Calendar. Construído com React, Express, tRPC e Drizzle.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

### Banco de dados

O ambiente gerenciado do projeto utiliza **TiDB Cloud Serverless**, compatível com o protocolo MySQL (versão reportada: `8.0.11-TiDB-v8.5.3-serverless`). O schema e as migrações Drizzle usam o dialeto MySQL; a paridade com MySQL padrão é aproximada e recursos específicos do servidor devem ser validados. MariaDB local é usado somente em testes isolados de integração, não como substituto da validação de comportamentos exclusivos do TiDB.

## Google Calendar

Para habilitar a conexão OAuth:

1. No Google Cloud Console, habilite Google Calendar API e crie credenciais OAuth 2.0 do tipo **Aplicativo da Web**.
2. Configure no `.env` do servidor `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET`. Opcionalmente, defina `GOOGLE_CALENDAR_REDIRECT_URI`; caso contrário, a aplicação calcula `/api/calendar/google/callback` a partir do host. Cadastre essa URI exata como URI de redirecionamento autorizada.
3. Antes de usar a integração em qualquer ambiente, aplique as migrações pendentes do projeto: `pnpm db:migrate`. O comando conecta ao banco definido por `DATABASE_URL`. Esta migração cria as tabelas de conexão e mapeamento; não execute contra produção sem o processo operacional de aprovação aplicável.
4. Reinicie o servidor. O OAuth solicita somente `https://www.googleapis.com/auth/calendar.events`; access/refresh tokens são cifrados e mantidos no servidor. Nunca versione `.env` nem exponha o client secret no navegador.

A exportação `.ics` das tarefas com data e hora é um fallback local e **não exige OAuth**. A duração padrão exportada é de 30 minutos.

## Renomeação do projeto

O projeto foi renomeado de **Assistente de Tarefas** para **Notable Tasks**. O nome de exibição compartilhado pelo código está centralizado em `shared/const.ts` como `APP_NAME`; esta mudança altera o conteúdo do projeto, sem renomear o repositório Git.

## Dívida técnica conhecida

- Injeção de dependências (`getDb`, `authenticateRequest`, helpers de criptografia) em `googleCalendarOAuth.ts` e `googleCalendarService.ts` amplia a superfície além de I/O. Mitigado por guard de runtime que bloqueia overrides em produção. Refatorar para escopo mínimo na 5.2.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.
