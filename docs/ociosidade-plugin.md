# Instalar o Plugin Ociosidade

O plugin Ociosidade processa relatórios de estacionamento em Excel, aplica as fórmulas de totais acordadas e guarda uma cópia privada do original e do resultado.

## Instalação e uso

1. Abra **Loja de Plugins** no menu lateral do Notable Tasks.
2. Procure **Ociosidade** e selecione **Instalar**.
3. Depois da instalação, abra **Ociosidade** no menu lateral.
4. Selecione ou arraste um arquivo `.xlsx` e clique em **Processar relatório**. O backend lê as datas dos registros na coluna B e usa um intervalo explícito no cabeçalho para reconhecer um pedido de compilação; não é necessário preencher campos de data nem escolher Diário/Compilado.
5. Baixe o arquivo produzido no botão apresentado. Os relatórios anteriores ficam no histórico.

Um relatório de um único dia é processado e armazenado como diário, mesmo quando o cabeçalho repete essa data nos horários inicial e final. Para gerar um compilado, envie um Excel cujo cabeçalho contenha um intervalo com datas diferentes. O backend usa esse cabeçalho para determinar o mês e a data final, procura os relatórios diários da sua conta desde o primeiro dia do mês e informa os dias ausentes antes de gerar o arquivo. Se estiverem todos presentes, concatena as linhas diárias na ordem das datas, mantém o cabeçalho e as mesclagens do primeiro relatório e recalcula os totais finais.

O ficheiro deve conter datas na coluna B a partir da linha 10. A varredura termina no primeiro B vazio, que marca o início das linhas de totalização. As colunas auxiliares Q:S são mantidas. As fórmulas de soma são escritas nas colunas H, I, L, M, N e O, três linhas após o último dado, e os totais gerais em H e M na linha seguinte. A ligação de download assinada expira após cinco minutos; o histórico permite gerar uma nova ligação.

## Disponibilização pelo administrador

O catálogo inclui o plugin público aprovado `ociosity`. Para apresentar a interface hospedada, o administrador deve publicar o pacote independente `plugins/ociosity/` num host HTTPS (Vercel, Netlify ou GitHub Pages), configurar `OCIOSITY_PLUGIN_URL` no ambiente servidor do Notable Tasks com a URL pública do `index.html` hospedado e garantir que o SDK oficial está disponível em `https://notable-tasks.onrender.com/plugin-sdk.js` (ou ajustar o `script src` ao domínio real do servidor). O processo e a configuração do bucket estão descritos no README do pacote independente.

O bucket Supabase deve ser privado e dedicado. Configure `OCIOSITY_STORAGE_BUCKET` no servidor e permita o MIME type `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`. Não use o bucket geral de anexos, nem coloque chaves `service_role` no frontend.
