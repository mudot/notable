import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import { useEffect, useMemo } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { themedPluginEntrypoint } from "@/lib/pluginEntrypoint";
import { useTheme } from "@/contexts/ThemeContext";
import { useAuth } from "@/_core/hooks/useAuth";
import PluginPlaceholderPage from "@/components/PluginPlaceholderPage";

type PluginDetail = inferRouterOutputs<AppRouter>["plugin"]["get"];

export default function PluginRenderer({ pluginId, onBack }: { pluginId: string; onBack: () => void }) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const createTask = trpc.task.create.useMutation();
  const pluginQuery = trpc.plugin.get.useQuery({ pluginId }, { retry: false });
  const plugin = pluginQuery.data as PluginDetail | undefined;
  const entrypoint = typeof plugin?.entrypointUrl === "string" ? plugin.entrypointUrl : null;
  const iframeUrl = entrypoint ? themedPluginEntrypoint(entrypoint, theme) : null;
  const pluginOrigin = useMemo(() => { try { return entrypoint ? new URL(entrypoint).origin : null; } catch { return null; } }, [entrypoint]);
  const permissions = useMemo(() => {
    const manifest = plugin?.manifest && typeof plugin.manifest === "object" ? plugin.manifest as Record<string, unknown> : {};
    return new Set(Array.isArray(manifest.permissions) ? manifest.permissions.filter((value): value is string => typeof value === "string") : []);
  }, [plugin?.manifest]);

  useEffect(() => {
    const frame = document.querySelector<HTMLIFrameElement>(".plugin-renderer-frame");
    const hasPermission = (scope: "read:tasks" | "write:tasks") => permissions.has(scope) || permissions.has(scope === "read:tasks" ? "tasks:read" : "tasks:write");
    const onMessage = async (event: MessageEvent) => {
      if (!pluginOrigin || event.origin !== pluginOrigin || !frame?.contentWindow || event.source !== frame.contentWindow) return;
      const request = event.data;
      if (!request || typeof request !== "object" || request.channel !== "notable-tasks-sdk" || request.type !== "REQUEST" || typeof request.id !== "string") return;
      const respond = (result: unknown, error?: string) => frame.contentWindow?.postMessage({ channel: "notable-tasks-sdk", type: "RESPONSE", id: request.id, result, error }, pluginOrigin);
      try {
        switch (request.action) {
          case "GET_TASKS":
            if (!hasPermission("read:tasks")) throw new Error("Permissão negada: read:tasks");
            respond(await utils.task.list.fetch());
            break;
          case "CREATE_TASK":
            if (!hasPermission("write:tasks")) throw new Error("Permissão negada: write:tasks");
            if (!request.payload || typeof request.payload !== "object" || Array.isArray(request.payload)) throw new Error("Payload de tarefa inválido.");
            respond(await createTask.mutateAsync(request.payload as Parameters<typeof createTask.mutateAsync>[0]));
            break;
          case "GET_USER":
            respond(user ? { id: user.id, name: user.name } : null);
            break;
          default: throw new Error("Ação de plugin desconhecida.");
        }
      } catch (error) { respond(null, error instanceof Error ? error.message : "Falha ao processar a solicitação do plugin."); }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pluginOrigin, permissions, user, utils.task.list, createTask]);

  if (pluginQuery.isLoading) return <section className="plugin-renderer-state" role="status"><LoaderCircle size={19} className="plugin-spinner"/>Carregando plugin…</section>;
  if (pluginQuery.isError || !plugin) return <section className="plugin-renderer-state" role="alert"><h2>Não foi possível abrir este plugin</h2><p>{pluginQuery.error?.message ?? "O plugin não está disponível para esta conta."}</p><div><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button><button type="button" className="button-quiet" onClick={() => void pluginQuery.refetch()}>Tentar novamente</button></div></section>;
  if (!entrypoint) return <PluginPlaceholderPage pluginId={plugin.id} pluginName={plugin.name} onBack={onBack}/>;
  if (!iframeUrl) return <section className="plugin-renderer-state" role="alert"><h2>URL do plugin inválida</h2><p>O entrypoint precisa ser uma URL HTTPS válida.</p><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button></section>;

  return <section className="plugin-renderer" aria-label={`Plugin ${plugin.name}`}>
    <header className="plugin-renderer-header"><div><span className="eyebrow">PLUGIN INSTALADO</span><h2>{plugin.name}</h2></div><div><a className="button-quiet" href={iframeUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14}/>Abrir em nova aba</a><button type="button" className="button-quiet" onClick={onBack}><ArrowLeft size={14}/>Voltar à loja</button></div></header>
    <iframe className="plugin-renderer-frame" src={iframeUrl} title={plugin.name} sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="strict-origin-when-cross-origin" loading="eager"/>
  </section>;
}
