# Notable Tasks

Organizador pessoal de tarefas com assistente inteligente, persistência por conta e sincronização opcional com Google Calendar. Construído com React, Express, tRPC e Drizzle.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- Runtime: `SUPABASE_DATABASE_URL` usa o pooler Supabase; migrações Drizzle usam exclusivamente `SUPABASE_DIRECT_URL`.
- `pnpm check` / `pnpm test`: types and application tests.

### Banco de dados

O código atual usa **PostgreSQL via Supabase**. A conexão de runtime usa o pooler de sessão; testes E2E usam PGlite em memória. O banco de produção legado continua no TiDB/MySQL e **não foi acessado nem migrado** nesta fase; não faça deploy desta versão até haver um plano e uma migração de produção aprovados.

As migrações MySQL antigas em `drizzle/` são preservadas como histórico apenas. O baseline PostgreSQL ativo fica em `drizzle/postgres/`. Nunca aplique as migrações MySQL ao Supabase nem as migrações PostgreSQL ao TiDB.

## Ambientes de Banco de Dados

**NUNCA rode migrações apontando para o banco de produção.** Não existe script de migração de produção neste repositório.

Configure as variáveis apenas no ambiente local/DEV, sem incluir valores reais no Git:

- `SUPABASE_DATABASE_URL`: conexão de runtime pelo pooler de sessão Supabase, normalmente porta **6543**, com `sslmode=require`.
- `SUPABASE_DIRECT_URL`: conexão direta Supabase (`db.<projeto>.supabase.co`) ou Session Pooler (`*.pooler.supabase.com`) do projeto de desenvolvimento, sempre na porta **5432**; é o único alvo aceito pelo Drizzle para aplicar migrações.
- `DATABASE_URL`: nome reservado pelo ambiente gerenciado Manus (banco legado MySQL); esta aplicação e o Drizzle **não leem nem usam** essa variável.

O `.env.example` contém apenas placeholders. No ambiente local, configure `SUPABASE_DATABASE_URL` para o pooler de runtime do projeto Supabase DEV e `SUPABASE_DIRECT_URL` para a conexão direta ou Session Pooler na porta 5432 do mesmo banco isolado. `server/db.ts` lê exclusivamente `SUPABASE_DATABASE_URL`; `drizzle.config.ts` e o wrapper de migrações leem exclusivamente `SUPABASE_DIRECT_URL`.

**Migração DEV:** confirme que `SUPABASE_DIRECT_URL` aponta para o projeto Supabase DEV isolado e execute `pnpm run db:migrate:dev -- --confirm-dev` (ou `pnpm run db:migrate -- --confirm-dev`). Para sincronizar alterações do schema, use `pnpm run db:push:dev -- --confirm-dev`. Os comandos recusam execução sem `--confirm-dev`, com `NODE_ENV=production`, sem `SUPABASE_DIRECT_URL`, se a porta não for **5432** ou se o host não for um endpoint Supabase direto/Session Pooler. `SUPABASE_DATABASE_URL` e `DATABASE_URL` nunca são fallback para migrações; não há comando de migração de produção.

Os testes E2E criam uma instância PGlite independente por arquivo de teste, aplicam `drizzle/postgres/0000_postgres_baseline.sql` e não exigem Docker, Supabase ou variáveis de banco reais.

## Autenticação Supabase (e-mail e senha)

Configure no ambiente da aplicação `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`. `SUPABASE_ANON_KEY` pode conter a chave anon legada ou uma chave pública `sb_publishable_`; ambas são usadas como API key pelo SDK. A service role é exclusivamente do backend e nunca deve ser enviada ao cliente ou versionada. No painel Supabase, habilite o provedor de e-mail/senha e configure a confirmação de e-mail conforme a política desejada. O cliente usa `signInWithPassword`/`signUp` e mantém a sessão via `supabase-js`. O Express valida o Bearer access token exclusivamente com `supabase.auth.getUser(token)`, num cliente Auth separado criado com a chave pública; o `sub` devolvido pelo servidor Auth é sincronizado em `users.openId`. O Storage cria outro cliente independente com `SUPABASE_SERVICE_ROLE_KEY`, exclusivamente para operações de ficheiros. Se o endpoint de upload responder 401, o frontend renova a sessão e repete o pedido uma única vez com o novo access token. Logout é feito pelo cliente Supabase; não há cookie de sessão próprio.

## Anexos de tarefas — configuração manual necessária

Nenhum projeto Supabase nem bucket foi criado automaticamente. Antes de ativar anexos, o operador deve:

1. Criar manualmente um projeto Supabase Free no painel da Supabase.
2. Criar o bucket **privado** `notable-task-attachments` (ou escolher um nome e configurar a variável correspondente). Não habilite acesso público.
3. Definir o limite de arquivo do bucket como **10 MiB (10.485.760 bytes)** e permitir somente estes MIME types: `image/jpeg`, `image/png`, `image/webp`, `image/gif` e `application/pdf`.
4. Configurar no ambiente **do backend** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_STORAGE_BUCKET=notable-task-attachments`. `.env.example` contém apenas exemplos/placeholder. Nunca use a service role no cliente, nunca a inclua em bundle ou commit e nunca a compartilhe. O cliente recebe apenas signed URLs de curta duração.

A autorização de anexos de tarefas é verificada pelo backend Express usando a sessão existente e `userId` do contexto; RLS do Supabase não é a fonte de verdade para autorizar esses acessos. O backend assina operações de upload/download com a service role, valida os metadados reais do objeto antes de confirmar e mantém o bucket privado. Sem `SUPABASE_URL`/service role configurados, a API responde “Recurso de anexos não configurado neste ambiente” e o botão de upload fica oculto.

## Scanner — upload autenticado pelo backend

O upload de digitalizações passa pelo backend Express em `POST /api/scans/upload` usando `multipart/form-data`. Antes de ler o ficheiro, o middleware valida o Bearer token com `supabase.auth.getUser(token)`; o `sub` devolvido pelo servidor Auth determina o caminho `<sub>/scans/<uuid>`. O servidor valida tamanho, MIME declarado e assinatura real do ficheiro, usa `SUPABASE_SERVICE_ROLE_KEY` para guardar no bucket privado `notable-task-attachments`, cria o registo em `scans` e devolve uma URL de download assinada de curta duração. A chave de serviço nunca chega ao navegador.

Este fluxo evita depender da validação, pelo Supabase Storage, do JWT do utilizador durante o upload; o SDK valida a sessão no Supabase Auth e o backend realiza a operação de Storage com a Service Role Key. A política RLS não foi alterada.

Pendências `pending` com mais de 24 horas podem ser limpas manualmente com `pnpm attachments:cleanup`, após configurar Supabase e `SUPABASE_DATABASE_URL` no ambiente apropriado. Não há cron automático.

## Google Calendar

Para habilitar a conexão OAuth:

1. No Google Cloud Console, habilite **Google Calendar API** e crie credenciais OAuth 2.0 do tipo **Aplicativo da Web**.
2. Configure no servidor `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` e `GOOGLE_OAUTH_STATE_SECRET`. As variáveis antigas `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` e `GOOGLE_CALENDAR_REDIRECT_URI` continuam aceitas como aliases. Gere `GOOGLE_OAUTH_STATE_SECRET` com pelo menos 32 bytes aleatórios (por exemplo, `openssl rand -base64 32`); ele assina o parâmetro `state` e é separado das credenciais do Google e do Supabase.
3. Cadastre exatamente `https://notable-tasks.onrender.com/api/auth/google/callback` como **Authorized redirect URI** no OAuth Client ID e use o mesmo valor em `GOOGLE_REDIRECT_URI`. O backend atende esse callback e mantém compatibilidade com a rota antiga `/api/calendar/google/callback`; não acrescente curingas nem barra final.
4. O botão **Conectar Google Calendar** inicia um OAuth separado do login Supabase e solicita `https://www.googleapis.com/auth/calendar.events` e `https://www.googleapis.com/auth/calendar.events.readonly`. O callback valida ambos os escopos e guarda access/refresh tokens cifrados no servidor; tokens expirados ou prestes a expirar são renovados usando o refresh token. Após a inclusão do escopo de leitura, quem já conectou o calendário deve reconectar e consentir novamente. Nunca versione `.env` nem exponha o client secret no navegador.

O sync de entrada usa `syncToken` incremental, com reconstrução completa automática se o Google invalidar o cursor (HTTP 410). Eventos externos aparecem na seção **Eventos do Google** do Calendário e só viram tarefas após ação explícita **Importar como tarefa**; repetir a importação é idempotente. Mudanças em eventos já vinculados atualizam a tarefa correspondente. Mudanças originadas no app salvam direção e snapshot para reconhecer o eco do Google e evitar loops; se houver edição local posterior ainda não enviada, a tarefa local é preservada e fica pendente de reconciliação.

O webhook público é `POST /api/calendar/webhook`. Cada canal é registrado com token aleatório e somente seu SHA-256 é armazenado; a rota confere `X-Goog-Channel-Id`, `X-Goog-Resource-ID`, expiração e `X-Goog-Channel-Token` em tempo constante, responde HTTP 200 rapidamente e dispara a sincronização incremental em background. Configure `GOOGLE_CALENDAR_WEBHOOK_URL` com HTTPS público; se não informado, o backend deriva `/api/calendar/webhook` do domínio em `GOOGLE_REDIRECT_URI`.

### Renovação dos canais Google via GitHub Actions

O workflow `.github/workflows/renew-calendar-watch.yml` executa diariamente às **03:00 UTC** e também pode ser iniciado manualmente na aba **Actions** do GitHub (`Renew Google Calendar watches` → **Run workflow**). Ele instala as dependências com lockfile congelado e executa `pnpm tsx scripts/renew-google-calendar-watch.ts`; o script só renova canais ausentes ou que expiram nas próximas 48 horas.

Antes de habilitar o workflow, configure em **Settings → Secrets and variables → Actions** os seguintes repository secrets, usando os mesmos valores do serviço backend: `SUPABASE_DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` e `MANUS_JWT_SECRET`. O segredo `MANUS_JWT_SECRET` deve ser exatamente o mesmo usado pelo backend, pois é necessário para descriptografar os refresh tokens do Google já armazenados. Configure também `GOOGLE_CALENDAR_WEBHOOK_URL` se o webhook público não puder ser derivado do domínio em `GOOGLE_REDIRECT_URI`; sem esse secret o workflow usa a derivação automática do backend. Não coloque credenciais diretamente no arquivo YAML.

A migration aditiva `drizzle/postgres/0002_google_calendar_bidirectional.sql` amplia as tabelas Calendar existentes e está registrada no histórico do Drizzle do Supabase de produção.

A exportação `.ics` das tarefas com data e hora é um fallback local e **não exige OAuth**. A duração padrão exportada é de 30 minutos.

## Assistente de IA — Google Gemini

Configure `GEMINI_API_KEY` somente no ambiente do servidor (por exemplo, nos Secrets do Render). O assistente usa `gemini-3.8-flash` com Function Calling pelo endpoint compatível com OpenAI `https://generativelanguage.googleapis.com/v1beta/openai/`; quando o provedor indica indisponibilidade do modelo principal, o backend tenta `gemini-3.5-flash-lite`. Ambos os códigos de modelo e o Function Calling estão documentados pelo Google; o fallback é estável e tem faixa gratuita, sujeito aos limites de uso, disponibilidade regional e termos do Google AI Studio. O dispatcher global Undici e o SDK usam timeout de 120 segundos; o dispatcher mantém conexões por 60 segundos e o SDK não faz retry automático. O loop executa até cinco chamadas de ferramenta por mensagem e, ao atingir o limite, solicita uma resposta final sem tools. Mensagens do assistant são repassadas sem descartar `tool_calls[].extra_content`, necessário para preservar metadados de pensamento do Gemini entre chamadas. Erros do provedor são registrados com status e detalhes sanitizados; a interface recebe uma mensagem amigável. `.env.example` contém somente um placeholder. Nunca exponha a chave ao cliente nem a versione. Consulte a documentação de [compatibilidade OpenAI do Gemini](https://ai.google.dev/gemini-api/docs/openai), do [Gemini 3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash) e do [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite).

O assistente não usa mais `MANUS_API_KEY` como provedor de IA. Essa variável ainda pode ser necessária para outros serviços de plataforma Manus, então não a remova da configuração desses serviços.

## Renomeação do projeto

O projeto foi renomeado de **Assistente de Tarefas** para **Notable Tasks**. O nome de exibição compartilhado pelo código está centralizado em `shared/const.ts` como `APP_NAME`; esta mudança altera o conteúdo do projeto, sem renomear o repositório Git.

## Dívida técnica conhecida

- A migração do runtime de produção do TiDB legado para PostgreSQL permanece pendente; esta fase preparou somente o schema e o runtime de desenvolvimento, sem acesso ou alteração em produção.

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


## Marketplace de Plugins

A loja lê do catálogo PostgreSQL somente plugins com status `approved`; Finanças e Planilhas mantêm os IDs `finance` e `spreadsheet` e são incluídos como aprovados pela migration `0017_plugin_marketplace.sql`. Novas propostas são gravadas como `pending` e só podem ser aprovadas ou rejeitadas por uma conta com `users.role = 'admin'`, através de `/admin/plugins`. A migration adiciona a chave estrangeira de `user_plugins.pluginId` ao catálogo sem recriar a tabela de instalações. Revise a migration e aplique-a somente no banco DEV isolado, seguindo as salvaguardas na seção de ambientes; não aplique em produção sem autorização explícita.

### Provisionar administrador em DEV

O script `pnpm seed:admin:dev` cria a conta Auth e promove a linha correspondente em `users`. Configure no ambiente isolado de desenvolvimento, sem adicionar valores ao Git: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DATABASE_URL`, `ADMIN_PASSWORD` (mínimo de 20 caracteres, fornecida por secret manager ou variável de ambiente), `SUPABASE_ENV=development` e `ALLOW_ADMIN_SEED_DEV=YES`. `ADMIN_EMAIL` é opcional e assume `ricardogomes@live.com`; não há senha padrão embutida no script. Antes de executar, confirme que URL de Auth e conexão SQL identificam o mesmo projeto Supabase DEV isolado. O script recusa `NODE_ENV=production`, o ref de produção conhecido, usuário de banco incompatível e execução sem a confirmação explícita de DEV. Nunca use `SUPABASE_SERVICE_ROLE_KEY` no frontend, não passe a senha na linha de comando e não execute o seed com credenciais cujo isolamento não tenha sido verificado.
