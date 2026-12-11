# Notable Tasks — API de Plugins

A API pública permite que um desenvolvedor publique uma submissão de plugin no Marketplace e acompanhe sua análise. Todas as requisições usam HTTPS. A chave é exibida uma única vez na criação; o servidor armazena somente o hash, então gere outra chave se perder a original.

## Criar uma API Key

No Portal do Desenvolvedor (`/developer`), crie uma chave com um nome identificável e copie-a para um gerenciador de segredos. Envie-a no header `Authorization: Bearer <API_KEY>`. Não coloque a chave em código-fonte, URLs ou logs. Nunca a compartilhe em issue pública.

## Submeter plugin

`POST /api/v1/plugins` com `Content-Type: application/json` e o header de autenticação. Exemplo:

```json
{
  "name": "Meu Plugin",
  "description": "Uma descrição clara do que o plugin oferece.",
  "repo_url": "https://github.com/empresa/meu-plugin",
  "category": "Produtividade",
  "entrypoint_url": "https://plugins.example.com/notable/index.html",
  "permissions": ["storage"],
  "visibility": "public"
}
```

Campos obrigatórios: `name`, `description`, `repo_url`, `entrypoint_url`; `permissions` aceita `storage`, `tasks:read` e `tasks:write`. `category` assume `Developer tools` e `visibility` assume `public`. A URL de entrada e o repositório devem usar HTTPS. Campos adicionais no manifesto são preservados sem alteração. Submissões públicas entram em `pending` para aprovação; plugins privados entram em `approved` e só aparecem no catálogo do autor.

Resposta de sucesso: HTTP `201`, com o identificador, status e visibilidade do plugin. Manifestos inválidos retornam `400`; credenciais inválidas ou ausentes retornam `401`.

## Consultar submissões

`GET /api/v1/plugins/status` com o mesmo header retorna somente os plugins criados por aquela chave/desenvolvedor e seus estados (`pending`, `approved` ou `rejected`). Uma chave não pode consultar submissões de outra conta.

## JavaScript SDK e integração com o app

Plugins externos podem carregar o SDK hospedado em `https://notable-tasks.onrender.com/plugin-sdk.js`:

```html
<script src="https://notable-tasks.onrender.com/plugin-sdk.js"></script>
<script>
  const tasks = await NotableTasks.getTasks();
  const created = await NotableTasks.createTask({
    title: "Nova tarefa criada pelo plugin",
    description: "Opcional",
    priority: "medium",
    status: "todo"
  });
  const user = await NotableTasks.getUser(); // { id, name }
</script>
```

O SDK expõe `NotableTasks.getTasks()`, `NotableTasks.createTask(task)` e `NotableTasks.getUser()`. Todas retornam Promises; erros de permissão ou validação rejeitam a Promise. A criação usa as validações tRPC existentes (`title` obrigatório; campos opcionais incluem `description`, `dueAt`, `reminderMinutes`, `priority`, `status` e `categoryId`). `getTasks()` retorna tarefas visíveis para a conta autenticada, inclusive as compartilhadas com ela.

Declare no manifesto somente as permissões necessárias: `read:tasks` autoriza listar tarefas e `write:tasks` autoriza criar tarefas. Sem o escopo correspondente, o app responde com erro de permissão. `getUser()` não exige escopo de tarefas. Por compatibilidade, também são reconhecidos os nomes legados `tasks:read` e `tasks:write`.

A bridge usa `postMessage` com IDs de requisição/resposta. O app valida a origem HTTPS cadastrada e a janela do iframe, aplica as permissões do manifesto e retorna a resposta apenas à origem do plugin. Nenhum token de sessão é exposto ao plugin.


Cada iframe recebe o parâmetro `pluginToken` na URL. O SDK oficial lê esse token e o inclui em todas as solicitações e validações das respostas; plugins que implementem a bridge diretamente devem preservar e devolver exatamente o token recebido. A origem é validada contra a origem cadastrada do entrypoint; para ambientes de sandbox, somente `https://cdpn.io`, `https://codepen.io` e `https://cdpn.dev` também são aceitos.

## Ambientes de Teste Recomendados

O CodePen pode não funcionar com a comunicação do SDK: o preview pode usar um iframe wrapper aninhado, fazendo com que `window.parent` aponte para o wrapper do CodePen em vez do Notable Tasks. Para testar, prefira JSFiddle no modo `/show/`, Vercel ou GitHub Pages, que carregam o plugin diretamente no iframe esperado. O SDK encerra a solicitação após 3 segundos e informa essa possibilidade na mensagem de timeout.
