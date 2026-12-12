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
- Manter a interface React/Vite independente em `plugins/ociosity/`, ignorada pelo repositório principal e distribuída separadamente.
- Aceitar um único arquivo XLSX no formulário; detectar `daily` ou `compiled` e as datas automaticamente no cabeçalho, priorizando a linha 5/coluna F e usando a data da linha 4 como alternativa. Não pedir ao utilizador tipo ou datas.
- Classificar como diário quando o período começar e terminar na mesma data, mesmo se a data aparecer duas vezes junto aos horários inicial e final. Classificar como compilado quando o cabeçalho trouxer datas diferentes.
- Processar diários com ExcelJS, detectar a última linha de dados pela coluna C a partir da linha 10 e guardar o original e o processado com `userId` e a data detectada.
- Tratar um período com datas diferentes como comando para gerar um compilado a partir dos relatórios diários do próprio utilizador, desde o primeiro dia do mês até à data final do cabeçalho; usar a versão diária mais recente se houver reenvio do mesmo dia.
- Se faltar algum dia do intervalo, não criar o compilado e mostrar as datas ausentes. Se todos estiverem presentes, concatenar as linhas de dados em ordem cronológica, manter o cabeçalho e as mesclagens do primeiro dia e recalcular os totais sem duplicar os subtotais diários.
- Escrever as somas nas colunas H, I, L, M, N e O três linhas após o último dado; escrever os totais gerais em H e M na linha +4. Preservar as colunas auxiliares Q:S.
- Usar os padrões de nome corporativos para relatórios diários e compilados.
- Guardar original e processado num bucket privado dedicado; armazenar chaves internas e gerar ligações assinadas de download com validade curta.
- Isolar histórico, seleção dos diários e downloads por `ctx.user.id`; aplicar autenticação, validação XLSX e limite de tamanho em uploads multipart.
- Incluir migration 0025 no setup PGlite e validar extração, deteção de dias ausentes e compilação com workbooks sintéticos. Não aplicar migrations em produção nem fazer deploy sem autorização específica.
