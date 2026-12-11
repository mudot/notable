# Arquitetura — Notable Tasks

## Módulo nativo Planilhas

A página `SpreadsheetPage` apresenta os documentos do utilizador e usa rotas tRPC para listar, criar, obter, guardar e eliminar planilhas. O modelo `spreadsheets` armazena `userId`, nome, snapshot JSONB e timestamps; todas as queries e mutations incluem o proprietário autenticado. A migration é aditiva e os testes funcionais usam PGlite, sem escrita em qualquer base de dados partilhada.

A página e o editor Univer ficam em módulos separados. O editor é aberto com `React.lazy` e o pacote SDK (`@univerjs/presets` mais `@univerjs/preset-sheets-core`) só é importado quando um documento é aberto. O snapshot obtido pelo Facade API (`workbook.save()`) é enviado pelo botão Guardar e restaurado com `createWorkbook(snapshot)`. O restante app não carrega o bundle do editor até essa interação.
