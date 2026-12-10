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
