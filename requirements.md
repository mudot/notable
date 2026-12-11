# Requisitos do produto — Notable Tasks

## Fase 1 do Plugin de Planilhas

- Disponibilizar uma aplicação nativa Planilhas para o utilizador autenticado.
- Permitir listar, criar, abrir, renomear/guardar e eliminar documentos de planilha.
- Persistir o snapshot JSON do Univer e associar cada documento ao seu proprietário.
- Garantir isolamento por `ctx.user.id` em todas as operações tRPC; utilizadores não podem ler, alterar ou eliminar documentos de terceiros.
- Carregar o editor Univer de forma assíncrona e separada do bundle principal.
- Manter a aplicação atual, plugins e dados existentes inalterados; adicionar uma migration compatível e incluí-la no PGlite.
- Usar somente testes locais/PGlite para validação. Não aplicar migrations em produção nem fazer deploy sem autorização específica.
