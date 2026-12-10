import { ArrowLeft, Construction } from "lucide-react";
export default function PluginPlaceholderPage({ pluginId, pluginName, onBack }: { pluginId: string; pluginName?: string; onBack: () => void }) {
  return <section className="plugin-placeholder-page" aria-labelledby="plugin-placeholder-title">
    <div className={`plugin-placeholder-icon plugin-${pluginId}`}><Construction size={24}/></div>
    <span className="eyebrow">MÓDULO INSTALADO</span>
    <h2 id="plugin-placeholder-title">{pluginName ?? (pluginId === "finance" ? "Finanças" : pluginId === "spreadsheet" ? "Planilhas" : "Este aplicativo")} está em construção</h2>
    <p>Estamos preparando este espaço. Ele estará disponível em uma próxima atualização.</p>
    <span className="plugin-construction-status">Em construção</span>
    <button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar para tarefas</button>
  </section>;
}
