import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { themedPluginEntrypoint } from "@/lib/pluginEntrypoint";
import { useTheme } from "@/contexts/ThemeContext";
import PluginPlaceholderPage from "@/components/PluginPlaceholderPage";

type PluginDetail = inferRouterOutputs<AppRouter>["plugin"]["get"];

export default function PluginRenderer({ pluginId, onBack }: { pluginId: string; onBack: () => void }) {
  const { theme } = useTheme();
  const pluginQuery = trpc.plugin.get.useQuery({ pluginId }, { retry: false });
  const plugin = pluginQuery.data as PluginDetail | undefined;
  const manifest = plugin?.manifest && typeof plugin.manifest === "object" ? plugin.manifest : null;
  const entrypoint = typeof manifest?.entrypoint_url === "string" ? manifest.entrypoint_url : null;
  const iframeUrl = entrypoint ? themedPluginEntrypoint(entrypoint, theme) : null;

  if (pluginQuery.isLoading) return <section className="plugin-renderer-state" role="status"><LoaderCircle size={19} className="plugin-spinner"/>Carregando plugin…</section>;
  if (pluginQuery.isError || !plugin) return <section className="plugin-renderer-state" role="alert"><h2>Não foi possível abrir este plugin</h2><p>{pluginQuery.error?.message ?? "O plugin não está disponível para esta conta."}</p><div><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button><button type="button" className="button-quiet" onClick={() => void pluginQuery.refetch()}>Tentar novamente</button></div></section>;
  if (!entrypoint) return <PluginPlaceholderPage pluginId={plugin.id} pluginName={plugin.name} onBack={onBack}/>;
  if (!iframeUrl) return <section className="plugin-renderer-state" role="alert"><h2>URL do plugin inválida</h2><p>O entrypoint precisa ser uma URL HTTPS válida.</p><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button></section>;

  return <section className="plugin-renderer" aria-label={`Plugin ${plugin.name}`}>
    <header className="plugin-renderer-header"><div><span className="eyebrow">PLUGIN INSTALADO</span><h2>{plugin.name}</h2></div><div><a className="button-quiet" href={iframeUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14}/>Abrir em nova aba</a><button type="button" className="button-quiet" onClick={onBack}><ArrowLeft size={14}/>Voltar à loja</button></div></header>
    <iframe className="plugin-renderer-frame" src={iframeUrl} title={plugin.name} sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="strict-origin-when-cross-origin" loading="eager"/>
  </section>;
}
