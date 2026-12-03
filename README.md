# Notable Tasks

Organizador pessoal de tarefas com assistente inteligente, persistência por conta e sincronização opcional com Google Calendar. Construído com React, Express, tRPC e Drizzle.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- Migrações: veja “Ambientes de Banco de Dados”; os comandos Drizzle são protegidos e usam somente `DEV_DATABASE_URL`.
- `pnpm check` / `pnpm test`: types and application tests.

### Banco de dados

O ambiente gerenciado do projeto utiliza **TiDB Cloud Serverless**, compatível com o protocolo MySQL (versão reportada: `8.0.11-TiDB-v8.5.3-serverless`). O schema e as migrações Drizzle usam o dialeto MySQL; a paridade com MySQL padrão é aproximada e recursos específicos do servidor devem ser validados. MariaDB local é usado somente em testes isolados de integração, não como substituto da validação de comportamentos exclusivos do TiDB.

As migrações `0005_task_attachments.sql` e `0006_recurring_tasks.sql` foram aplicadas no TiDB compartilhado em 03/12/2026. O TiDB continua compartilhado entre Preview e a aplicação publicada; não o use como banco de desenvolvimento. O provisionamento do banco separado de desenvolvimento continua pendente (S.1.2).

## Ambientes de Banco de Dados

**NUNCA rode migrações apontando para o banco de produção.** Não existe script de migração de produção neste repositório.

`DATABASE_URL` continua sendo a variável de runtime da aplicação, preservando a configuração atual do Preview. `DEV_DATABASE_URL` é o único alvo aceito pelo Drizzle. `PROD_DATABASE_URL` é somente uma referência opcional para comparação/bloqueio: não é lida pelo runtime nem por scripts de migração. Configure `DEV_DATABASE_URL` para um banco separado (local ou uma instância de desenvolvimento); depois de provisioná-lo, configure também `DATABASE_URL` do ambiente de desenvolvimento para esse mesmo banco para que a aplicação use os dados isolados. Não copie valores reais de produção para arquivos versionados.

Exemplo local com MariaDB 10.11 via Docker (somente desenvolvimento):

```sh
docker run --name notable-dev-db -e MARIADB_ROOT_PASSWORD=devroot -e MARIADB_DATABASE=notable_tasks_dev -e MARIADB_USER=notable -e MARIADB_PASSWORD=dev_password -p 3306:3306 -d mariadb:10.11
```

No `.env` local, defina `DEV_DATABASE_URL=mysql://notable:dev_password@127.0.0.1:3306/notable_tasks_dev` e, para o runtime local, o mesmo destino em `DATABASE_URL`. `drizzle.config.ts` lê exclusivamente `DEV_DATABASE_URL`; não há fallback de migração para `DATABASE_URL`. `pnpm db:migrate` e `pnpm db:migrate:dev` aplicam migrações existentes; `pnpm db:push` e `pnpm db:push:dev` também geram schema e aplicam mudanças. Todos recusam `NODE_ENV=production`, exigem `DEV_DATABASE_URL`, recusam igualdade com `PROD_DATABASE_URL` e exigem confirmação explícita.

Comando recomendado: `pnpm run db:migrate:dev -- --confirm-dev` (ou `pnpm run db:push:dev -- --confirm-dev` para geração + aplicação). Sem `--confirm-dev`, os comandos encerram sem executar Drizzle. Não configure a flag em `.env`; passe-a apenas no comando que você revisou e confirmou. Nunca use esses scripts para produção.

Para habilitar os testes E2E isolados, defina `ATTACHMENT_E2E_ADMIN_URL` (e `GCAL_E2E_ADMIN_URL`, para os E2E existentes) para um servidor MariaDB exclusivamente local (`localhost`, `127.0.0.1` ou `::1`) com privilégios de criar e apagar bancos. A suíte cria nomes aleatórios, aplica todas as migrações, executa os casos e apaga o banco efêmero. Ela recusa URLs remotas.

## Anexos de tarefas — configuração manual necessária

Nenhum projeto Supabase nem bucket foi criado automaticamente. Antes de ativar anexos, o operador deve:

1. Criar manualmente um projeto Supabase Free no painel da Supabase.
2. Criar o bucket **privado** `notable-task-attachments` (ou escolher um nome e configurar a variável correspondente). Não habilite acesso público.
3. Definir o limite de arquivo do bucket como **10 MiB (10.485.760 bytes)** e permitir somente estes MIME types: `image/jpeg`, `image/png`, `image/webp`, `image/gif` e `application/pdf`.
4. Configurar no ambiente **do backend** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_STORAGE_BUCKET=notable-task-attachments`. `.env.example` contém apenas exemplos/placeholder. Nunca use a service role no cliente, nunca a inclua em bundle ou commit e nunca a compartilhe. O cliente recebe apenas signed URLs de curta duração.

A autorização é verificada pelo backend Express usando a sessão existente e `userId` do contexto; RLS do Supabase não é a fonte de verdade para autorizar esses acessos. O backend assina upload/download (5 minutos) com a service role, valida os metadados reais do objeto antes de confirmar, e mantém o bucket privado. O cliente envia o arquivo diretamente por `fetch` `PUT` para a signed URL. Sem `SUPABASE_URL`/service role configurados, a API responde “Recurso de anexos não configurado neste ambiente” e o botão de upload fica oculto.

Pendências `pending` com mais de 24 horas podem ser limpas manualmente com `pnpm attachments:cleanup`, após configurar Supabase e `DATABASE_URL` no ambiente apropriado. Não há cron automático.

## Google Calendar

Para habilitar a conexão OAuth:

1. No Google Cloud Console, habilite Google Calendar API e crie credenciais OAuth 2.0 do tipo **Aplicativo da Web**.
2. Configure no `.env` do servidor `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET`. Opcionalmente, defina `GOOGLE_CALENDAR_REDIRECT_URI`; caso contrário, a aplicação calcula `/api/calendar/google/callback` a partir do host. Cadastre essa URI exata como URI de redirecionamento autorizada.
3. Antes de usar a integração em qualquer ambiente, aplique as migrações no banco de desenvolvimento isolado com `pnpm run db:migrate:dev -- --confirm-dev`; o Drizzle lê apenas `DEV_DATABASE_URL`. Não há comando de migração de produção.
4. Reinicie o servidor. O OAuth solicita somente `https://www.googleapis.com/auth/calendar.events`; access/refresh tokens são cifrados e mantidos no servidor. Nunca versione `.env` nem exponha o client secret no navegador.

A exportação `.ics` das tarefas com data e hora é um fallback local e **não exige OAuth**. A duração padrão exportada é de 30 minutos.

## Assistente de IA — DeepSeek

Configure `DEEPSEEK_API_KEY` somente no ambiente do servidor. O assistente usa o modelo `deepseek-flash` pela API compatível com OpenAI em `https://api.deepseek.com`; `.env.example` contém apenas um placeholder. A chave não deve ser exposta ao cliente nem versionada.

O assistente não usa mais `MANUS_API_KEY` como provedor de IA. Essa variável ainda pode ser necessária para outros serviços de plataforma Manus, então não a remova da configuração desses serviços.

## Renomeação do projeto

O projeto foi renomeado de **Assistente de Tarefas** para **Notable Tasks**. O nome de exibição compartilhado pelo código está centralizado em `shared/const.ts` como `APP_NAME`; esta mudança altera o conteúdo do projeto, sem renomear o repositório Git.

## Dívida técnica conhecida

- O TiDB compartilhado continua sem isolamento estrito entre desenvolvimento e produção. As migrações `0005` e `0006` estão sincronizadas desde 03/12/2026; provisionar um banco separado de desenvolvimento continua no backlog S.1.2.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.


## Tarefas Recorrentes

As tarefas podem repetir diariamente, semanalmente, mensalmente ou anualmente, com intervalo configurável, dias da semana para séries semanais e encerramento por data ou quantidade de ocorrências. Ao concluir uma ocorrência, a próxima é criada em aberto e vinculada à anterior; subtarefas abertas são copiadas e anexos permanecem somente na ocorrência original. A série usa a data base original para manter o alinhamento mesmo se uma tarefa for concluída com atraso. Em frequências mensais, o dia pretendido é preservado: uma série iniciada no dia 31 limita fevereiro ao último dia do mês e retorna ao dia 31 em março, evitando deriva permanente para o dia 28.

### Atalhos de Teclado

- `N`: criar uma nova tarefa.
- `Esc`: fechar modal, painel ou navegação móvel.
- `/`: focar a busca.

O carregamento das páginas usa divisão por rota e os vendors principais são separados em chunks para reduzir o JavaScript inicial.

## Acessibilidade

Os botões de ação compostos apenas por ícones têm nomes acessíveis (`aria-label`), incluindo controles de tarefa, anexos, navegação, conta e fechamento de diálogos. Os controles interativos exibem um contorno de foco `:focus-visible` de alto contraste nos temas claro e escuro. Os atalhos de teclado `N`, `Esc` e `/` também estão documentados acima.
