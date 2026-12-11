# Instalar o Plugin Ociosidade

O plugin Ociosidade processa relatórios de estacionamento em Excel, aplica as fórmulas de totais acordadas e guarda uma cópia privada do original e do resultado.

## Instalação

1. Abra **Loja de Plugins** no menu lateral do Notable Tasks.
2. Procure **Ociosidade** e seleccione **Instalar**.
3. Depois da instalação, abra **Ociosidade** no menu lateral.
4. Escolha se o ficheiro é **Diário** ou **Compilado**, indique a data (ou o intervalo), seleccione o `.xlsx` e prima **Processar relatório**.
5. Descarregue o ficheiro produzido no botão apresentado. Os relatórios anteriores ficam no histórico.

Um relatório diário requer a mesma data inicial e final. O ficheiro tem de conter dados na coluna C a partir da linha 10; linhas auxiliares e colunas Q:S são mantidas. A ligação de download assinada expira após cinco minutos; o histórico permite gerar uma nova ligação.

## Disponibilização pelo administrador

O catálogo inclui o plugin público aprovado `ociosity`. Para apresentar a interface hospedada, o administrador deve publicar o pacote independente `plugins/ociosity/` num host HTTPS (Vercel, Netlify ou GitHub Pages), configurar `OCIOSITY_PLUGIN_URL` no ambiente servidor do Notable Tasks com a URL do `index.html` hospedado e garantir que o SDK oficial está disponível em `https://notable-tasks.onrender.com/plugin-sdk.js` (ou ajustar o `script src` ao domínio real do servidor). O processo e a configuração do bucket são descritos no README do pacote independente.

O bucket Supabase deve ser privado e dedicado. Configure `OCIOSITY_STORAGE_BUCKET` no servidor e permita o MIME type `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`. Não use o bucket geral de anexos, nem coloque service-role keys no frontend.
