# Requisitos do produto — Notable Tasks

## Fase 1 do Plugin de Planilhas

- Disponibilizar uma aplicação nativa Planilhas para o utilizador autenticado.
- Permitir listar, criar, abrir, renomear/guardar e eliminar documentos de planilha.
- Persistir o snapshot JSON do Univer e associar cada documento ao seu proprietário.
- Garantir isolamento por `ctx.user.id` em todas as operações tRPC; utilizadores não podem ler, alterar ou eliminar documentos de terceiros.
- Carregar o editor Univer de forma assíncrona e separada do bundle principal.
- Manter a aplicação atual, plugins e dados existentes inalterados; adicionar uma migration compatível e incluí-la no PGlite.
- Usar somente testes locais/PGlite para validação. Não aplicar migrations em produção nem fazer deploy sem autorização específica.

## Fase 1 do Plugin Ociosidade

- Disponibilizar o plugin público aprovado `ociosity` no Marketplace e no menu após instalação.
- Separar a interface React/Vite em `plugins/ociosity/`; manter essa pasta ignorada pelo repositório principal para publicação independente.
- Processar ficheiros XLSX de relatórios diários ou compilados com ExcelJS no backend; detectar a última linha de dados pela coluna C a partir da linha 10.
- Escrever somas nas colunas H, I, L, M, N e O na última linha de dados + 3; escrever totais gerais nas células H e M na linha + 4 sem alterar merges ou colunas Q:S.
- Usar os padrões de nome corporativos para relatórios diários e compilados.
- Guardar original e processado num bucket privado dedicado; armazenar chaves internas e gerar ligações assinadas de download com validade curta.
- Isolar histórico e downloads por `ctx.user.id`; aplicar autenticação, validação XLSX e limite de tamanho em uploads multipart.
- Incluir migration 0025 no setup PGlite e validar com workbooks sintéticos. Não aplicar migrations em produção nem fazer deploy sem autorização específica.
