import { useState } from "react";
import { ArrowLeft, Check, Clipboard, Code2, KeyRound, LoaderCircle, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type DeveloperKeyRow = Outputs["plugin"]["developerKeys"]["list"][number];
type SubmittedPlugin = Outputs["plugin"]["developerPlugins"]["list"][number];
type GeneratedKey = Outputs["plugin"]["developerKeys"]["create"];

function formatDate(value?: Date | string) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

function statusLabel(value?: string) {
  const status = (value ?? "pending").toLowerCase();
  if (["approved", "published", "active"].includes(status)) return "Aprovado";
  if (["rejected", "declined"].includes(status)) return "Rejeitado";
  if (["private", "draft"].includes(status)) return "Privado";
  if (["in_review", "reviewing", "under_review"].includes(status)) return "Em análise";
  return "Aguardando revisão";
}

export default function DeveloperPortalPage({ onBack }: { onBack: () => void }) {
  const [generatedKey, setGeneratedKey] = useState<GeneratedKey | null>(null);
  const [keyName, setKeyName] = useState("");
  const keys = trpc.plugin.developerKeys.list.useQuery(undefined, { retry: false });
  const plugins = trpc.plugin.developerPlugins.list.useQuery(undefined, { retry: false });
  const removePlugin = trpc.plugin.delete.useMutation({ onSuccess: async () => { await Promise.all([plugins.refetch(), utils.plugin.list.invalidate()]); toast.success("Plugin excluído e desinstalado para todos os usuários."); }, onError: error => toast.error(error.message) });
  const utils = trpc.useUtils();
  const createKey = trpc.plugin.developerKeys.create.useMutation({
    onSuccess: (result) => {
      setGeneratedKey(result);
      setKeyName("");
      void keys.refetch();
      toast.success("Chave criada. Copie-a agora e guarde em um local seguro.");
    },
    onError: (error) => toast.error(error.message ?? "Não foi possível criar a chave."),
  });
  const submitted: SubmittedPlugin[] = plugins.data ?? [];
  const existingKeys: DeveloperKeyRow[] = keys.data ?? [];
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); toast.success("Copiado para a área de transferência."); }
    catch { toast.error("Não foi possível copiar. Selecione e copie manualmente."); }
  };

  return <section className="developer-portal" aria-labelledby="developer-portal-title">
    <button type="button" className="button-quiet developer-back" onClick={onBack}><ArrowLeft size={15}/> Voltar para a loja</button>
    <header className="developer-hero">
      <div className="developer-hero-icon"><Code2 size={25}/></div>
      <div><span className="eyebrow">PORTAL DO DESENVOLVEDOR</span><h2 id="developer-portal-title">Crie integrações para o Notable</h2><p>Gerencie suas credenciais, envie plugins e acompanhe a revisão.</p></div>
    </header>

    <section className="developer-panel" aria-labelledby="api-key-title">
      <div className="developer-panel-heading"><span className="developer-panel-icon"><KeyRound size={19}/></span><div><h3 id="api-key-title">Chaves de API</h3><p>Use uma chave para autenticar solicitações da sua integração.</p></div></div>
      {generatedKey && <div className="developer-generated-key" role="status"><div><strong>Copie sua chave agora</strong><p>Por segurança, a chave completa só é exibida nesta tela após a criação. Não a compartilhe nem a inclua em código público.</p><code>{generatedKey.apiKey}</code></div><button type="button" className="button-secondary" onClick={() => void copy(generatedKey.apiKey)}><Clipboard size={15}/> Copiar chave</button></div>}
      <div className="developer-key-actions"><label className="developer-key-name">Nome da chave<input required maxLength={120} value={keyName} onChange={event => setKeyName(event.target.value)} placeholder="Ex.: Integração de teste"/></label><button type="button" className="button-primary" disabled={createKey.isPending || !keyName.trim()} onClick={() => createKey.mutate({ name: keyName.trim() })}>{createKey.isPending ? <LoaderCircle size={16} className="plugin-spinner"/> : <KeyRound size={16}/>} Gerar nova chave</button><button type="button" className="button-secondary" onClick={() => void keys.refetch()} disabled={keys.isFetching}><RefreshCw size={15}/> Atualizar</button></div>
      {keys.isLoading ? <p className="developer-muted" role="status">Carregando chaves…</p> : keys.isError ? <div className="developer-inline-error" role="alert">Não foi possível carregar suas chaves. As rotas do portal podem ainda não estar habilitadas no servidor.</div> : existingKeys.length ? <ul className="developer-key-list">{existingKeys.map((key, index) => <li key={String(key.id)}><span><ShieldCheck size={15}/><b>{key.name || `Chave ${index + 1}`}</b><small>ID {key.id} · criada em {formatDate(key.createdAt)}</small></span><span className="developer-key-masked">••••••••••••</span></li>)}</ul> : <p className="developer-muted">Você ainda não tem chaves de API.</p>}
    </section>

    <section className="developer-panel" aria-labelledby="developer-docs-title">
      <div className="developer-panel-heading"><span className="developer-panel-icon"><Code2 size={19}/></span><div><h3 id="developer-docs-title">Documentação da API</h3><p>Contrato inicial para envio e consulta de plugins.</p></div></div>
      <div className="developer-docs"><article><h4>Enviar um plugin</h4><p>Envie os dados e o link do repositório como JSON. Esta rota requer uma chave de desenvolvedor.</p><pre><code>{`POST /api/v1/plugins\nAuthorization: Bearer SUA_API_KEY\nContent-Type: application/json\n\n{\n  "name": "Meu plugin",\n  "description": "Descrição clara com pelo menos 20 caracteres",\n  "repo_url": "https://github.com/voce/plugin",\n  "entrypoint_url": "https://plugins.example.com/app",\n  "category": "Produtividade",\n  "permissions": ["storage"],\n  "visibility": "public"\n}`}</code></pre></article><article><h4>Consultar status</h4><p>Consulte o estado dos plugins enviados com a mesma credencial.</p><pre><code>{`GET /api/v1/plugins/status\nAuthorization: Bearer SUA_API_KEY\n\n// Resposta ilustrativa\n{\n  "plugins": [\n    { "id": "plugin-id", "status": "pending", "visibility": "public" }\n  ]\n}`}</code></pre></article><aside><strong>Segurança e publicação</strong><span>Repositório e entrypoint devem usar HTTPS. Plugins públicos aguardam aprovação; os privados são aprovados automaticamente e ficam visíveis apenas para o autor.</span></aside></div>
    </section>

    <section className="developer-panel" aria-labelledby="developer-submissions-title">
      <div className="developer-panel-heading"><span className="developer-panel-icon"><Check size={19}/></span><div><h3 id="developer-submissions-title">Seus plugins enviados</h3><p>Acompanhe a situação das suas submissões.</p></div></div>
      {plugins.isLoading ? <p className="developer-muted" role="status">Carregando submissões…</p> : plugins.isError ? <div className="developer-inline-error" role="alert">Não foi possível carregar suas submissões.</div> : submitted.length ? <div className="developer-submissions">{submitted.map(plugin => <article key={String(plugin.id)}><div><h4>{plugin.name}</h4><small>Enviado em {formatDate(plugin.createdAt)}</small></div><span className={`developer-status status-${plugin.status.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>{statusLabel(plugin.status)}</span><button type="button" className="icon-button" aria-label={`Excluir ${plugin.name}`} onClick={() => { if (window.confirm("Tem certeza que deseja excluir o plugin? Esta ação não pode ser desfeita e ele será desinstalado de todos os usuários.")) removePlugin.mutate({ pluginId: String(plugin.id) }); }} disabled={removePlugin.isPending}><Trash2 size={15}/></button></article>)}</div> : <div className="developer-empty"><p>Você ainda não enviou nenhum plugin.</p><button type="button" className="button-secondary" onClick={onBack}>Abrir a Loja de Plugins</button></div>}
    </section>
  </section>;
}
