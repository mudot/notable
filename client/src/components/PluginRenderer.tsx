import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import { useEffect, useMemo } from "react";
import { lazy, Suspense } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { themedPluginEntrypoint } from "@/lib/pluginEntrypoint";
import { useTheme } from "@/contexts/ThemeContext";
import { useAuth } from "@/_core/hooks/useAuth";
import PluginPlaceholderPage from "@/components/PluginPlaceholderPage";
import FinancePage from "@/pages/FinancePage";
import { supabase } from "@/lib/supabase";
import { fetchWithSupabaseAuthRetry } from "@/lib/supabaseUploadAuth";

const SpreadsheetPage = lazy(() => import("@/pages/SpreadsheetPage"));

type PluginDetail = inferRouterOutputs<AppRouter>["plugin"]["get"];
const SANDBOX_ORIGINS = new Set(["https://cdpn.io", "https://codepen.io", "https://cdpn.dev"]);

export default function PluginRenderer({ pluginId, onBack }: { pluginId: string; onBack: () => void }) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const createTask = trpc.task.create.useMutation();
  const renameOciosityReport = trpc.ociosity.renameReport.useMutation();
  const deleteOciosityReport = trpc.ociosity.deleteReport.useMutation();
  const isNativeSpreadsheet = pluginId === "spreadsheet" || pluginId === "planilhas";
  const pluginQuery = trpc.plugin.get.useQuery({ pluginId }, { retry: false, enabled: pluginId !== "finance" && !isNativeSpreadsheet });
  const plugin = pluginQuery.data as PluginDetail | undefined;
  const entrypoint = typeof plugin?.entrypointUrl === "string" ? plugin.entrypointUrl : null;
  const pluginToken = useMemo(() => crypto.randomUUID(), [pluginId]);
  const iframeUrl = useMemo(() => {
    if (!entrypoint) return null;
    const themedUrl = themedPluginEntrypoint(entrypoint, theme);
    if (!themedUrl) return null;
    const url = new URL(themedUrl);
    url.searchParams.set("pluginToken", pluginToken);
    return url.toString();
  }, [entrypoint, theme, pluginToken]);
  const pluginOrigin = useMemo(() => { try { return entrypoint ? new URL(entrypoint).origin : null; } catch { return null; } }, [entrypoint]);
  const permissions = useMemo(() => new Set(plugin?.permissions ?? []), [plugin?.permissions]);

  useEffect(() => {
    const frame = document.querySelector<HTMLIFrameElement>(".plugin-renderer-frame");
    const isAllowedOrigin = (origin: string) => origin === pluginOrigin || SANDBOX_ORIGINS.has(origin);
    const hasPermission = (scope: "read:tasks" | "write:tasks") => permissions.has(scope) || permissions.has(scope === "read:tasks" ? "tasks:read" : "tasks:write");
    const onMessage = async (event: MessageEvent) => {
      if (!pluginOrigin || !frame?.contentWindow || event.source !== frame.contentWindow) return;
      if (!isAllowedOrigin(event.origin)) { console.warn("[PluginRenderer] Ignored message from untrusted origin."); return; }
      const request = event.data;
      if (!request || typeof request !== "object" || request.channel !== "notable-tasks-sdk" || request.type !== "REQUEST" || typeof request.id !== "string") return;
      if (request.pluginToken !== pluginToken) { console.warn("[PluginRenderer] Ignored message with invalid plugin token."); return; }
      const sender = event.source as Window;
      const respond = (result: unknown, error?: string) => sender.postMessage({ channel: "notable-tasks-sdk", type: "RESPONSE", id: request.id, result, error, pluginToken }, event.origin);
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
            if (!permissions.has("read:profile")) throw new Error("Permissão negada: read:profile");
            respond(user ? { id: user.id, name: user.name } : null);
            break;
          case "PROCESS_OCIOSITY_REPORT": {
            if (plugin?.id !== "ociosity") throw new Error("Esta operação só está disponível para o plugin Ociosidade.");
            const payload = request.payload;
            if (!payload || typeof payload !== "object" || !(payload.buffer instanceof ArrayBuffer) || payload.buffer.byteLength < 1 || payload.buffer.byteLength > 20 * 1024 * 1024) throw new Error("Ficheiro inválido ou superior a 20 MB.");
            const form = new FormData();
            form.append("file", new Blob([payload.buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), typeof payload.fileName === "string" ? payload.fileName : "report.xlsx");
            const response = await fetchWithSupabaseAuthRetry(supabase, "/api/ociosity/process", { method: "POST", body: form });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Falha ao processar o relatório.");
            respond(result);
            break;
          }
          case "GET_OCIOSITY_REPORTS":
            if (plugin?.id !== "ociosity") throw new Error("Esta operação só está disponível para o plugin Ociosidade.");
            respond(await utils.ociosity.history.fetch());
            break;
          case "DOWNLOAD_OCIOSITY_REPORT": {
            if (plugin?.id !== "ociosity") throw new Error("Esta operação só está disponível para o plugin Ociosidade.");
            const reportId = request.payload && typeof request.payload === "object" ? request.payload.reportId : null;
            if (typeof reportId !== "string") throw new Error("Relatório inválido.");
            respond(await utils.ociosity.download.fetch({ reportId }));
            break;
          }
          case "RENAME_OCIOSITY_REPORT": {
            if (plugin?.id !== "ociosity") throw new Error("Esta operação só está disponível para o plugin Ociosidade.");
            const payload = request.payload as { reportId?: unknown; newFilename?: unknown } | null;
            if (!payload || typeof payload !== "object" || typeof payload.reportId !== "string" || typeof payload.newFilename !== "string") throw new Error("Dados de renomeação inválidos.");
            respond(await renameOciosityReport.mutateAsync({ reportId: payload.reportId, newFilename: payload.newFilename }));
            break;
          }
          case "DELETE_OCIOSITY_REPORT": {
            if (plugin?.id !== "ociosity") throw new Error("Esta operação só está disponível para o plugin Ociosidade.");
            const reportId = request.payload && typeof request.payload === "object" ? request.payload.reportId : null;
            if (typeof reportId !== "string") throw new Error("Relatório inválido.");
            respond(await deleteOciosityReport.mutateAsync({ reportId }));
            break;
          }
          default: throw new Error("Ação de plugin desconhecida.");
        }
      } catch (error) { respond(null, error instanceof Error ? error.message : "Falha ao processar a solicitação do plugin."); }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pluginOrigin, pluginToken, permissions, user, utils.task.list, createTask, renameOciosityReport, deleteOciosityReport, plugin]);

  if (pluginId === "finance") return <FinancePage />;
  if (isNativeSpreadsheet) return <Suspense fallback={<section className="plugin-renderer-state" role="status"><LoaderCircle size={19} className="plugin-spinner"/>A carregar Planilhas…</section>}><SpreadsheetPage onExit={onBack}/></Suspense>;
  if (pluginQuery.isLoading) return <section className="plugin-renderer-state" role="status"><LoaderCircle size={19} className="plugin-spinner"/>Carregando plugin…</section>;
  if (pluginQuery.isError || !plugin) return <section className="plugin-renderer-state" role="alert"><h2>Não foi possível abrir este plugin</h2><p>{pluginQuery.error?.message ?? "O plugin não está disponível para esta conta."}</p><div><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button><button type="button" className="button-quiet" onClick={() => void pluginQuery.refetch()}>Tentar novamente</button></div></section>;
  if (!entrypoint) return <PluginPlaceholderPage pluginId={plugin.id} pluginName={plugin.name} onBack={onBack}/>;
  if (!iframeUrl) return <section className="plugin-renderer-state" role="alert"><h2>URL do plugin inválida</h2><p>O entrypoint precisa ser uma URL HTTPS válida.</p><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/>Voltar à loja</button></section>;

  return <section className="plugin-renderer" aria-label={`Plugin ${plugin.name}`}>
    <header className="plugin-renderer-header"><div><span className="eyebrow">PLUGIN INSTALADO</span><h2>{plugin.name}</h2></div><div><a className="button-quiet" href={iframeUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14}/>Abrir em nova aba</a><button type="button" className="button-quiet" onClick={onBack}><ArrowLeft size={14}/>Voltar à loja</button></div></header>
    <iframe className="plugin-renderer-frame" src={iframeUrl} title={plugin.name} sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerPolicy="strict-origin-when-cross-origin" loading="eager"/>
  </section>;
}
