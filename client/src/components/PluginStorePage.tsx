import { ArrowUpRight, Blocks, Check, LoaderCircle, Store, Table2, Wallet } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import type { PluginId } from "@shared/pluginCatalog";

type Plugin = inferRouterOutputs<AppRouter>["plugin"]["list"][number];
type Props = {
  plugins: Plugin[];
  isLoading: boolean;
  isError: boolean;
  isPending: boolean;
  onInstall: (pluginId: PluginId) => void;
  onUninstall: (pluginId: PluginId) => void;
  onOpen: (plugin: Plugin) => void;
  onRetry: () => void;
};

function PluginIcon({ id, size = 20 }: { id: PluginId; size?: number }) {
  return id === "finance" ? <Wallet size={size} /> : <Table2 size={size} />;
}

export default function PluginStorePage({ plugins, isLoading, isError, isPending, onInstall, onUninstall, onOpen, onRetry }: Props) {
  return <section className="plugin-store-page">
    <div className="plugin-store-intro">
      <span className="plugin-store-mark"><Store size={19}/></span>
      <div><span className="eyebrow">EXPANDA SEU ESPAÇO</span><h2>Encontre seu próximo fluxo</h2><p>Instale módulos aprovados e acesse-os direto pela navegação lateral.</p></div>
    </div>
    {isLoading ? <div className="plugin-store-state" role="status"><LoaderCircle size={18} className="plugin-spinner"/>Carregando catálogo…</div>
      : isError ? <div className="plugin-store-state" role="alert"><p>Não foi possível carregar a loja agora.</p><button type="button" className="button-secondary" onClick={onRetry}>Tentar novamente</button></div>
      : <div className="plugin-store-grid">{plugins.map(plugin => <article className="plugin-card" key={plugin.id}>
        <div className={`plugin-card-icon plugin-${plugin.id}`}><PluginIcon id={plugin.id}/></div>
        <span className="plugin-card-category">{plugin.category}</span>
        <h3>{plugin.name}</h3><p>{plugin.description}</p>
        <div className="plugin-card-footer">{plugin.isInstalled && plugin.isEnabled
          ? <><button type="button" className="button-primary plugin-open" onClick={() => onOpen(plugin)}>Abrir <ArrowUpRight size={15}/></button><button type="button" className="button-quiet plugin-remove" onClick={() => onUninstall(plugin.id)} disabled={isPending}>Desinstalar</button></>
          : <button type="button" className="button-primary" onClick={() => onInstall(plugin.id)} disabled={isPending}>{isPending ? <LoaderCircle size={15} className="plugin-spinner"/> : <Blocks size={15}/>}Instalar</button>}
          {plugin.isInstalled && <span className="plugin-installed"><Check size={13}/> Instalado</span>}
        </div>
      </article>)}</div>}
  </section>;
}
