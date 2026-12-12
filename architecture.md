# Arquitetura — Notable Tasks

## Módulo nativo Planilhas

A página `SpreadsheetPage` apresenta os documentos do utilizador e usa rotas tRPC para listar, criar, obter, guardar e eliminar planilhas. O modelo `spreadsheets` armazena `userId`, nome, snapshot JSONB e timestamps; todas as queries e mutations incluem o proprietário autenticado. A migration é aditiva e os testes funcionais usam PGlite, sem escrita em qualquer base de dados partilhada.

A página e o editor Univer ficam em módulos separados. O editor é aberto com `React.lazy` e o pacote SDK (`@univerjs/presets` mais `@univerjs/preset-sheets-core`) só é importado quando um documento é aberto. O snapshot obtido pelo Facade API (`workbook.save()`) é enviado pelo botão Guardar e restaurado com `createWorkbook(snapshot)`. O restante app não carrega o bundle do editor até essa interação.

## Plugin Ociosidade

O pacote React/Vite vive separadamente em `plugins/ociosity/` e comunica-se com o backend autenticado pelo SDK público e pela bridge do `PluginRenderer`. O formulário envia apenas o XLSX. `ociosityService` lê as datas dos dados na coluna B desde a linha 10, parando no primeiro vazio; usa essas datas para classificar o relatório e determinar o período. Um intervalo de datas diferente indicado explicitamente no cabeçalho identifica um pedido de compilação. Os uploads diários são guardados em bucket privado usando caminhos por utilizador; o histórico guarda `userId`, datas e chaves dos objetos.

Quando o cabeçalho solicita um intervalo, o serviço seleciona os relatórios diários do mesmo `userId` para cada dia, usa a revisão mais recente se houver reenvio e verifica se a sequência mensal está completa. Com todos os dias presentes, o primeiro workbook fornece cabeçalho e layout, as linhas de dados são copiadas da linha 10 até ao primeiro B vazio e concatenadas cronologicamente. As colunas auxiliares são preservadas e as fórmulas de subtotais/totais são aplicadas uma única vez no fim. As descargas usam URLs assinadas de curta duração; nenhum acesso ao bucket é exposto diretamente ao iframe.
