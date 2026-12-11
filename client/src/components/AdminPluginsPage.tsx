import { useEffect } from "react";
import { Check, LoaderCircle, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

export default function AdminPluginsPage() {
  const utils = trpc.useUtils();
  const pending = trpc.plugin.admin.pending.useQuery(undefined, { retry: false });
  const refresh = () => void utils.plugin.admin.pending.invalidate();
  const approve = trpc.plugin.admin.approve.useMutation({ onSuccess: async () => { await refresh(); await utils.plugin.list.invalidate(); toast.success("Plugin aprovado e publicado na loja."); }, onError: e => toast.error(e.message) });
  const remove = trpc.plugin.delete.useMutation({ onSuccess: async () => { await Promise.all([refresh(), utils.plugin.list.invalidate()]); toast.success("Plugin excluído permanentemente."); }, onError: e => toast.error(e.message) });
  const reject = trpc.plugin.admin.reject.useMutation({ onSuccess: refresh, onError: e => toast.error(e.message) });
  useEffect(() => { if (pending.error) toast.error(pending.error.message); }, [pending.error]);
  return <section className="admin-plugins-page"><div className="admin-plugins-heading"><span className="admin-shield"><ShieldCheck size={22}/></span><div><span className="eyebrow">CENTRAL DE MODERAÇÃO</span><h2>Revisão de plugins</h2><p>Avalie as propostas antes de publicá-las para a comunidade.</p></div></div>{pending.isLoading ? <div className="plugin-store-state"><LoaderCircle className="plugin-spinner"/>Carregando propostas…</div> : pending.isError ? <div className="plugin-store-state" role="alert">Acesso restrito a administradores ou erro ao carregar.</div> : pending.data?.length ? <div className="admin-plugin-list">{pending.data.map(plugin => {
    const manifest = plugin.manifest && typeof plugin.manifest === "object" ? plugin.manifest as Record<string, unknown> : {};
    const entrypoint = typeof manifest.entrypoint_url === "string" ? manifest.entrypoint_url : null;
    const permissions = Array.isArray(manifest.permissions) ? manifest.permissions.filter((value): value is string => typeof value === "string").join(", ") : null;
    return <article className="admin-plugin-card" key={plugin.id}><div className="admin-plugin-info"><span className="admin-plugin-category">{plugin.category}</span><h3>{plugin.name}</h3><p>{plugin.description}</p><a href={plugin.repoUrl} target="_blank" rel="noreferrer">{plugin.repoUrl}</a>{entrypoint && <p><b>Entry point:</b> <a href={entrypoint} target="_blank" rel="noreferrer">{entrypoint}</a></p>}{permissions && <small>Permissões: {permissions}</small>}<small>Enviado em {new Date(plugin.createdAt).toLocaleDateString("pt-BR")}</small></div><div className="admin-plugin-actions"><button type="button" className="button-primary" onClick={() => approve.mutate({ pluginId: plugin.id })} disabled={approve.isPending || reject.isPending}><Check size={16}/> Aprovar</button><button type="button" className="button-secondary" onClick={() => reject.mutate({ pluginId: plugin.id })} disabled={approve.isPending || reject.isPending}><X size={16}/> Rejeitar</button><button type="button" className="button-quiet" onClick={() => { if (window.confirm("Tem certeza que deseja excluir o plugin permanentemente?")) remove.mutate({ pluginId: plugin.id }); }} disabled={remove.isPending}><Trash2 size={16}/> Excluir</button></div></article>;
  })}</div> : <div className="marketplace-empty">Nenhuma submissão pendente. A loja está em dia.</div>}</section>;
}
