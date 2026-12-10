import { ArrowLeft, Construction } from "lucide-react";
import type { PluginId } from "@shared/pluginCatalog";

const pluginNames: Record<PluginId, string> = { finance: "Finanças", spreadsheet: "Planilhas" };

export default function PluginPlaceholderPage({ pluginId, onBack }: { pluginId: PluginId; onBack: () => void }) {
  return <section className="plugin-placeholder-page" aria-labelledby="plugin-placeholder-title">
    <div className={`plugin-placeholder-icon plugin-${pluginId}`}><Construction size={24}/></div>
    <span className="eyebrow">MÓDULO INSTALADO</span>
    <h2 id="plugin-placeholder-title">{pluginNames[pluginId]} está em construção</h2>
    <p>Estamos preparando este espaço. Ele estará disponível em uma próxima atualização.</p>
    <span className="plugin-construction-status">Em construção</span>
    <button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar para tarefas</button>
  </section>;
}
