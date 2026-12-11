import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Activity, ArrowDownUp, ArrowLeft, ArrowRight, ArrowUpRight, Bell, BellRing, Blocks, CalendarDays, ScanLine, Check, CheckCheck, ChevronDown, CircleHelp, Clock3, Command, Columns3, Download, Link2, ListTodo, LogOut, Menu, Moon, MoreHorizontal, Plus, RefreshCw, Repeat2, Search, Settings2, Share2, ShieldCheck, Sparkles, Store, Sun, Table, Tag, Trash2, Unlink, UsersRound, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "../_core/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { useTheme } from "@/contexts/ThemeContext";
import "@/styles/plugins.css";
import TaskDialog, { type TaskDraft } from "@/components/TaskDialog";
import PluginStorePage from "@/components/PluginStorePage";
import PluginPlaceholderPage from "@/components/PluginPlaceholderPage";
import PluginRenderer from "@/components/PluginRenderer";
import AdminPluginsPage from "@/components/AdminPluginsPage";
import DeveloperPortalPage from "@/components/DeveloperPortalPage";
import FinancePage from "@/pages/FinancePage";
import { PersonalTaskBoard, TaskViewToggle, taskBelongsToColumn } from "@/components/TaskBoard";
import { taskContentToPlainText, type PendingTaskImage } from "@/components/TaskContentEditor";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { APP_NAME } from "../../../shared/const";
import { selectionActionIds, toggleSelectedId, toggleVisibleIds } from "@/lib/taskSelection";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Outputs = inferRouterOutputs<AppRouter>;
type Task = Outputs["task"]["list"][number];
type Category = Outputs["category"]["list"][number];
type View = "today" | "tasks" | "categories" | "settings" | "overdue" | "week" | "priority" | "kanban" | "calendar" | "scanner" | "plugins" | "developer" | "finance" | "spreadsheet" | "admin" | "app";
const ScannerPage = lazy(() => import("@/pages/ScannerPage"));
const GroupsPage = lazy(() => import("@/pages/GroupsPage"));
const SpreadsheetPage = lazy(() => import("@/pages/SpreadsheetPage"));
const routeViews: View[] = ["today", "tasks", "categories", "settings", "overdue", "week", "priority", "kanban", "calendar", "scanner", "plugins", "developer", "finance", "spreadsheet", "admin", "app"];
const pathViews: Record<string, View> = { "/": "today", "/today": "today", "/tasks": "tasks", "/categories": "categories", "/settings": "settings", "/overdue": "overdue", "/week": "week", "/priority": "priority", "/kanban": "kanban", "/calendar": "calendar", "/scanner": "scanner", "/plugins": "plugins", "/developer": "developer", "/apps/finance": "finance", "/apps/spreadsheet": "spreadsheet", "/admin/plugins": "admin" };
function getRouteView(): View {
  if (/^\/groups(?:\/\d+)?\/?$/.test(window.location.pathname)) return "today";
  if (/^\/apps\/finance\/?$/.test(window.location.pathname)) return "finance";
  if (/^\/apps\/[^/]+\/?$/.test(window.location.pathname)) return "app";
  const requested = new URLSearchParams(window.location.search).get("view");
  if (requested && routeViews.includes(requested as View)) return requested as View;
  return pathViews[window.location.pathname] ?? "today";
}
const priorityLabel = { low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" };
let nextOptimisticTaskId = -1;
const dayStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const isSameDay = (a: Date, b: Date) => dayStart(a) === dayStart(b);
const formatDue = (date: Date) => `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "")} · ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
function bucket(task: Task) {
  if (task.status === "done") return "Concluídas";
  if (!task.dueAt) return "Depois";
  const date = new Date(task.dueAt);
  if (date.getTime() < Date.now()) return "Atrasadas";
  if (isSameDay(date, new Date())) return "Hoje";
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameDay(date, tomorrow)) return "Amanhã";
  const endOfWeek = new Date(); endOfWeek.setDate(endOfWeek.getDate() + ((7 - endOfWeek.getDay()) % 7)); endOfWeek.setHours(23, 59, 59, 999);
  if (date.getTime() <= endOfWeek.getTime()) return "Esta semana";
  return "Depois";
}
const startOfWeek = (date = new Date()) => { const result = new Date(date.getFullYear(), date.getMonth(), date.getDate()); result.setDate(result.getDate() - ((result.getDay() + 6) % 7)); return result; };
const isSameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
const weekRange = (date = new Date()) => { const start = startOfWeek(date); const end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(23, 59, 59, 999); return { start, end }; };

export default function Home() {
  const [location, setLocation] = useLocation();
  const groupMatch = location.match(/^\/groups\/(\d+)$/);
  const dynamicPluginId = location.match(/^\/apps\/([^/]+)/)?.[1];
  const isGroupsRoute = location === "/groups" || Boolean(groupMatch);
  const auth = useAuth();
  const { theme, toggleTheme } = useTheme();
  const utils = trpc.useUtils();
  const currentUserQuery = trpc.auth.me.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false, staleTime: 60_000 });
  const [view, setView] = useState<View>(getRouteView);
  const [taskView, setTaskView] = useState<"list" | "kanban">("list");
  const pluginQuery = trpc.plugin.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false, staleTime: 60_000, refetchOnWindowFocus: true });
  const installPlugin = trpc.plugin.install.useMutation({ onSuccess: async () => { await pluginQuery.refetch(); toast.success("Plugin instalado. Ele já está disponível no menu lateral."); }, onError: error => toast.error(error.message) });
  const uninstallPlugin = trpc.plugin.uninstall.useMutation({ onSuccess: async () => { await pluginQuery.refetch(); toast.success("Plugin desinstalado."); }, onError: error => toast.error(error.message) });
  const tasksQuery = trpc.task.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false, staleTime: 60_000, refetchOnWindowFocus: "always" });
  const boardQuery = trpc.taskBoard.list.useQuery(undefined, { enabled: auth.isAuthenticated && (view === "tasks" || view === "kanban"), retry: false });
  const categoriesQuery = trpc.category.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false });
  const notificationsQuery = trpc.notifications.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false, refetchInterval: 60_000, refetchOnWindowFocus: true });
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const markNotificationRead = trpc.notifications.markRead.useMutation({ onSuccess: () => void notificationsQuery.refetch() });
  const markAllNotificationsRead = trpc.notifications.markAllRead.useMutation({ onSuccess: () => void notificationsQuery.refetch() });
  const calendarConnection = trpc.calendar.connectionStatus.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false });
  const calendarMappingsQuery = trpc.calendar.mappings.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false });
  const externalEventsQuery = trpc.calendar.listExternalEvents.useQuery(undefined, { enabled: auth.isAuthenticated && view === "calendar" && (calendarConnection.data?.connected ?? false), retry: false, refetchInterval: 60_000, refetchOnWindowFocus: true });
  const tasks = tasksQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];
  const calendarMappings = calendarMappingsQuery.data ?? [];
  const calendarConnected = calendarConnection.data?.connected ?? false;
  useEffect(() => { if (view === "calendar" && externalEventsQuery.dataUpdatedAt) void utils.task.list.invalidate(); }, [externalEventsQuery.dataUpdatedAt, utils.task.list, view]);
  const [filterGroup, setFilterGroup] = useState(() => getRouteView() === "today" ? "Hoje" : "Tudo");
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortMode, setSortMode] = useState<"date" | "priority" | "status">("date");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [assistantMessages, setAssistantMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [notificationEnabled, setNotificationEnabled] = useState(() => localStorage.getItem("task-notifications") === "on");
  const [categoryDraft, setCategoryDraft] = useState({ name: "", color: "#8B7CE8" });
  const [categoryEditing, setCategoryEditing] = useState<number | null>(null);
  const [categoryQuickOpen, setCategoryQuickOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkTitles, setBulkTitles] = useState("");
  const [batchAdded, setBatchAdded] = useState(0);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<number>>(() => new Set());
  const previousAuthUserId = useRef<string | null>(auth.user?.id ?? null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [shareTaskId, setShareTaskId] = useState<number | null>(null);
  const [shareTeamId, setShareTeamId] = useState("");
  const shareGroupsQuery = trpc.team.list.useQuery(undefined, { enabled: auth.isAuthenticated && shareTaskId !== null, retry: false });
  useEffect(() => {
    const nextUserId = auth.user?.id ?? null;
    if (previousAuthUserId.current === nextUserId) return;
    previousAuthUserId.current = nextUserId;
    setEditing(undefined); setSelectedTaskIds(new Set()); setShareTaskId(null); setShareTeamId("");
    setBulkOpen(false); setBulkTitles(""); setAssistantMessages([]); setQuestion("");
    sessionStorage.removeItem("task-reminders-sent");
  }, [auth.user?.id]);
  useEffect(() => { setView(getRouteView()); }, [location]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const requestedTaskId = Number(url.searchParams.get("taskId"));
    if (!Number.isSafeInteger(requestedTaskId) || requestedTaskId < 1) return;
    const mentionedTask = tasks.find(task => task.id === requestedTaskId);
    if (!mentionedTask) return;
    setEditing(mentionedTask);
    url.searchParams.delete("taskId");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [tasks, location]);
  const submitAuth = async (event: React.FormEvent) => {
    event.preventDefault(); setAuthBusy(true); setAuthMessage("");
    try {
      if (authMode === "login") { const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword }); if (error) throw error; }
      else { const { data, error } = await supabase.auth.signUp({ email: authEmail, password: authPassword }); if (error) throw error; if (!data.session) setAuthMessage("Conta criada. Confira seu e-mail para confirmar o cadastro."); }
    } catch (error) { setAuthMessage(error instanceof Error ? error.message : "Não foi possível autenticar."); }
    finally { setAuthBusy(false); }
  };

  const refresh = async () => {
    await boardQuery.refetch();
    await utils.task.invalidate();
    await utils.category.list.invalidate();
  };
  const createTask = trpc.task.create.useMutation({
    onMutate: async variables => {
      await utils.task.list.cancel();
      const now = new Date();
      const board = utils.taskBoard.list.getData();
      const status = variables.status ?? "todo";
      const priority = variables.priority ?? "medium";
      const dueAt = variables.dueAt == null ? null : variables.dueAt instanceof Date ? variables.dueAt : new Date(String(variables.dueAt));
      const column = board?.columns.find(item => item.status === status);
      const optimisticTask: Task = {
        id: nextOptimisticTaskId--,
        userId: 0,
        sharedByName: null,
        categoryId: variables.categoryId ?? null,
        columnId: column?.id ?? null,
        financeTransactionId: variables.financeTransactionId ?? null,
        title: variables.title,
        description: variables.description ?? null,
        contentJson: variables.contentJson as Task["contentJson"],
        dueAt,
        reminderMinutes: variables.reminderMinutes ?? 15,
        priority,
        status,
        recurrenceRule: variables.recurrenceRule ?? null,
        parentTaskId: null,
        createdAt: now,
        updatedAt: now,
      };
      utils.task.list.setData(undefined, current => [...(current ?? []), optimisticTask]);
      return { tempId: optimisticTask.id, optimisticTask };
    },
    onSuccess: async (result, _variables, context) => {
      const confirmedTask = context ? { ...context.optimisticTask, id: result.id } : undefined;
      utils.task.list.setData(undefined, current => {
        if (!confirmedTask) return current;
        if (!current) return [confirmedTask];
        if (current.some(task => task.id === result.id)) return current.filter(task => task.id !== context.tempId);
        let replaced = false;
        const next = current.map(task => {
          if (task.id !== context.tempId) return task;
          replaced = true;
          return confirmedTask;
        });
        return replaced ? next : [...next, confirmedTask];
      });
      await refresh();
    },
    onError: (error, _variables, context) => {
      if (context) utils.task.list.setData(undefined, current => current?.filter(task => task.id !== context.tempId));
      toast.error(error.message);
    },
  });
  const createInitialSubtasks = trpc.subtask.createMany.useMutation({ onError: error => toast.error(error.message) });
  const createMany = trpc.task.createMany.useMutation({ onSuccess: async result => { await refresh(); setBulkOpen(false); setBatchAdded(result.count); setLocation("/"); setView("today"); setFilterGroup("Tudo"); toast.success(`${result.count} tarefas adicionadas.`); }, onError: error => toast.error(error.message) });
  const createImageUpload = trpc.attachment.createUploadUrl.useMutation();
  const confirmImageUpload = trpc.attachment.confirm.useMutation();
  const updateTask = trpc.task.update.useMutation({ onSuccess: async () => { await refresh(); setEditing(undefined); toast.success("Alterações salvas."); }, onError: error => toast.error(error.message) });
  const deleteTask = trpc.task.delete.useMutation({
    onMutate: async ({ id }) => {
      await utils.task.list.cancel();
      const previous = utils.task.list.getData();
      utils.task.list.setData(undefined, current => current?.filter(task => task.id !== id));
      return { previous };
    },
    onSuccess: async () => { await refresh(); setEditing(undefined); toast.success("Tarefa excluída."); },
    onError: (error, _variables, context) => {
      if (context?.previous) utils.task.list.setData(undefined, context.previous);
      else void utils.task.invalidate();
      toast.error(error.message);
    },
  });
  const setStatus = trpc.task.setStatus.useMutation({ onSuccess: result => { void utils.task.invalidate(); if (result.nextCreated) toast.success("Tarefa concluída. A próxima ocorrência já está na sua lista."); }, onError: error => toast.error(error.message) });
  const moveBoardTask = trpc.taskBoard.moveTask.useMutation({
    onMutate: async ({ taskId, columnId }) => {
      await utils.task.list.cancel();
      const previous = utils.task.list.getData();
      const targetStatus = utils.taskBoard.list.getData()?.columns.find(column => column.id === columnId)?.status;
      utils.task.list.setData(undefined, current => current?.map(task => task.id === taskId
        ? { ...task, columnId, ...(targetStatus ? { status: targetStatus } : {}) }
        : task));
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) utils.task.list.setData(undefined, context.previous);
      toast.error(error.message);
    },
  });
  const reorderBoardColumns = trpc.taskBoard.reorderColumns.useMutation({ onSuccess: () => void boardQuery.refetch(), onError: error => toast.error(error.message) });
  const addBoardColumn = trpc.taskBoard.createColumn.useMutation({ onSuccess: () => void boardQuery.refetch(), onError: error => toast.error(error.message) });
  const createCategory = trpc.category.create.useMutation({ onSuccess: () => { void refresh(); setCategoryDraft({ name: "", color: "#8B7CE8" }); setCategoryQuickOpen(false); toast.success("Categoria criada."); }, onError: error => toast.error(error.message) });
  const updateCategory = trpc.category.update.useMutation({ onSuccess: () => { void refresh(); setCategoryEditing(null); setCategoryQuickOpen(false); setCategoryDraft({ name: "", color: "#8B7CE8" }); toast.success("Categoria atualizada."); }, onError: error => toast.error(error.message) });
  const deleteCategory = trpc.category.delete.useMutation({ onSuccess: () => { refresh(); toast.success("Categoria removida."); }, onError: error => toast.error(error.message) });
  const assistantChat = trpc.assistant.chat.useMutation({ onSuccess: result => { setAssistantMessages(previous => [...previous, { role: "assistant", content: result.reply }]); if (result.actions.length) refresh(); }, onError: error => { setAssistantMessages(previous => [...previous, { role: "assistant", content: error.message }]); } });
  const startCalendarConnect = trpc.calendar.authorizationUrl.useMutation({ onSuccess: result => { window.location.assign(result.url); }, onError: error => toast.error(error.message) });
  const syncCalendarEvent = trpc.calendar.syncTask.useMutation({ onSuccess: result => { void calendarMappingsQuery.refetch(); toast.success(result.updated ? "Evento atualizado no Google Calendar." : "Tarefa enviada ao Google Calendar."); }, onError: error => toast.error(error.message) });
  const removeCalendarEvent = trpc.calendar.removeTaskEvent.useMutation({ onSuccess: () => { void calendarMappingsQuery.refetch(); toast.success("Evento removido do Google Calendar."); }, onError: error => toast.error(error.message) });
  const disconnectCalendar = trpc.calendar.disconnect.useMutation({ onSuccess: () => { void calendarConnection.refetch(); toast.success("Google Calendar desconectado."); }, onError: error => toast.error(error.message) });
  const importCalendarEvent = trpc.calendar.importEventAsTask.useMutation({ onSuccess: result => { void refresh(); void externalEventsQuery.refetch(); toast.success(result.created ? `“${result.title}” importado como tarefa.` : `“${result.title}” já estava importado.`); }, onError: error => toast.error(error.message) });
  const sharePersonalTask = trpc.team.tasks.sharePersonal.useMutation({ onSuccess: async result => { if (shareTeamId) await utils.team.tasks.list.invalidate({ teamId: Number(shareTeamId) }); setShareTaskId(null); setShareTeamId(""); toast.success(`“${result.title}” compartilhada com o grupo.`); }, onError: error => toast.error(error.message) });

  const mappingForTask = (taskId: number) => calendarMappings.find(mapping => mapping.taskId === taskId);
  const mappingNeedsUpdate = (task: Task) => {
    const mapping = mappingForTask(task.id);
    return Boolean(mapping && task.dueAt && (mapping.syncedTitle !== task.title || mapping.syncedDescription !== (task.description ?? null) || mapping.syncedStartAt.getTime() !== new Date(task.dueAt).getTime()));
  };
  const exportTaskIcs = async (taskId: number) => {
    try {
      const file = await utils.calendar.exportIcs.fetch({ taskId });
      const url = URL.createObjectURL(new Blob([file.content], { type: "text/calendar;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.filename; anchor.click(); URL.revokeObjectURL(url);
      toast.success("Arquivo .ics exportado.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível exportar o arquivo .ics."); }
  };
  const calendarActionsFor = (task: Task) => ({
    calendarConnected,
    calendarSynced: Boolean(mappingForTask(task.id)),
    calendarNeedsUpdate: mappingNeedsUpdate(task),
    onConnectCalendar: () => startCalendarConnect.mutate(),
    onSyncCalendar: () => syncCalendarEvent.mutate({ taskId: task.id }),
    onRemoveCalendar: () => {
      if (window.confirm(`Remover o evento de “${task.title}” do Google Calendar?`)) removeCalendarEvent.mutate({ taskId: task.id });
    },
    onExportCalendar: () => { void exportTaskIcs(task.id); },
  });

  const todayTasks = tasks.filter(task => task.status !== "done" && bucket(task) === "Hoje");
  const overdueTasks = tasks.filter(task => bucket(task) === "Atrasadas");
  const highPriorityTasks = tasks.filter(task => task.status !== "done" && (task.priority === "high" || task.priority === "urgent"));
  const openTasks = tasks.filter(task => task.status !== "done");
  const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 };
  const nextFocus = [...openTasks].sort((a, b) => {
    const dateA = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const dateB = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const urgencyA = dateA < Date.now() ? 0 : dateA <= Date.now() + 24 * 60 * 60_000 ? 1 : 2;
    const urgencyB = dateB < Date.now() ? 0 : dateB <= Date.now() + 24 * 60 * 60_000 ? 1 : 2;
    return urgencyA - urgencyB || priorityRank[a.priority] - priorityRank[b.priority] || dateA - dateB;
  })[0];
  const dueNext24 = openTasks.filter(task => task.dueAt && new Date(task.dueAt).getTime() > Date.now() && new Date(task.dueAt).getTime() <= Date.now() + 24 * 60 * 60_000);
  const doneToday = tasks.filter(task => task.status === "done" && isSameDay(new Date(task.updatedAt), new Date())).length;
  const suggestion = batchAdded > 1 ? `${batchAdded} tarefas entraram na sua lista. Posso ordená-las por prazo e prioridade.` : overdueTasks.length ? `${overdueTasks.length} ${overdueTasks.length === 1 ? "tarefa está atrasada" : "tarefas estão atrasadas"}. Quer reorganizar por prioridade? Posso ordenar o plano para você.` : dueNext24.length ? `${dueNext24.length} ${dueNext24.length === 1 ? "tarefa vence" : "tarefas vencem"} nas próximas 24 horas. Veja o que cabe primeiro.` : nextFocus ? `Sua próxima melhor escolha é “${nextFocus.title}”: ela combina prioridade e prazo mais próximo.` : "Sua lista está em dia. Você pode aproveitar esse espaço ou planejar o próximo passo.";

  const filteredTasks = useMemo(() => tasks.filter(task => {
    const text = `${task.title} ${task.description ?? ""}`.toLocaleLowerCase("pt-BR");
    const due = task.dueAt ? new Date(task.dueAt) : null;
    const { start: weekStart, end: weekEnd } = weekRange();
    const inSelectedView = view === "overdue" ? (task.status !== "done" && bucket(task) === "Atrasadas") : view === "week" ? (task.status !== "done" && Boolean(due && due >= weekStart && due <= weekEnd)) : view === "calendar" ? Boolean(due && isSameMonth(due, calendarMonth)) : true;
    return inSelectedView && (!query || text.includes(query.toLocaleLowerCase("pt-BR"))) && (priorityFilter === "all" || task.priority === priorityFilter) && (categoryFilter === "all" || String(task.categoryId ?? "") === categoryFilter) && (statusFilter === "all" || task.status === statusFilter) && (filterGroup === "Tudo" || filterGroup === "Concluídas" && task.status === "done" || filterGroup !== "Concluídas" && bucket(task) === filterGroup);
  }).sort((a, b) => {
    const order = { urgent: 0, high: 1, medium: 2, low: 3 };
    if (sortMode === "priority") return order[a.priority] - order[b.priority];
    if (sortMode === "status") return ["todo", "in_progress", "done"].indexOf(a.status) - ["todo", "in_progress", "done"].indexOf(b.status);
    const da = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    return da - db;
  }), [tasks, query, priorityFilter, categoryFilter, statusFilter, filterGroup, view, calendarMonth, sortMode]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("calendar");
    if (!result) return;
    if (result === "connected") toast.success("Google Calendar conectado.");
    else if (result === "denied") toast.error("A autorização do Google Calendar foi cancelada ou não incluiu acesso aos eventos.");
    else toast.error("Não foi possível conectar o Google Calendar. Confira as credenciais e tente novamente.");
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!notificationEnabled || !auth.isAuthenticated || !("Notification" in window) || Notification.permission !== "granted") return;
    const sendReminders = () => {
      const sent: string[] = JSON.parse(sessionStorage.getItem("task-reminders-sent") ?? "[]");
      const now = Date.now();
      for (const task of tasks) {
        if (!task.dueAt || task.status === "done") continue;
        const due = new Date(task.dueAt).getTime();
        const reminderKey = `${task.id}-reminder-${due}`;
        const overdueKey = `${task.id}-overdue-${new Date().toISOString().slice(0, 10)}`;
        const reminderMinutes = task.reminderMinutes;
        if (due > now && reminderMinutes !== null && reminderMinutes !== undefined && due - now <= reminderMinutes * 60_000 && !sent.includes(reminderKey)) {
          const lead = reminderMinutes >= 1440 ? `${Math.round(reminderMinutes / 1440)} dia(s)` : reminderMinutes >= 60 ? `${Math.round(reminderMinutes / 60)} hora(s)` : `${reminderMinutes} minuto(s)`;
          new Notification("Lembrete de tarefa", { body: `“${task.title}” vence em breve. Lembrete configurado para ${lead} antes.`, icon: "/icons/icon-192.png", tag: reminderKey }); sent.push(reminderKey);
        } else if (due <= now && !sent.includes(overdueKey)) {
          new Notification("Tarefa atrasada", { body: `${task.title} ainda está na sua lista. Você pode reorganizar quando quiser.`, icon: "/icons/icon-192.png", tag: overdueKey }); sent.push(overdueKey);
        }
      }
      sessionStorage.setItem("task-reminders-sent", JSON.stringify(sent.slice(-80)));
    };
    sendReminders(); const timer = window.setInterval(sendReminders, 60_000); return () => window.clearInterval(timer);
  }, [tasks, notificationEnabled, auth.isAuthenticated]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".search-box input")?.focus();
      }
      if (event.key === "Escape") {
        setAssistantOpen(false); setBulkOpen(false); setEditing(undefined); setMobileNav(false);
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() === "n") {
        event.preventDefault(); setEditing(null);
      } else if (event.key === "/") {
        event.preventDefault(); document.querySelector<HTMLInputElement>(".search-box input")?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (auth.loading || (!isGroupsRoute && auth.isAuthenticated && (tasksQuery.isLoading || categoriesQuery.isLoading))) return <div className="loading-screen"><div className="brand-mark"><Check size={19}/></div><span>Preparando seu dia…</span></div>;
  if (!auth.isAuthenticated) return <main className="login-screen"><div className="login-card"><div className="brand-lockup"><div className="brand-mark"><Check size={19}/></div><span>{APP_NAME}</span></div><div className="login-art"><div className="login-orbit orbit-one"/><div className="login-orbit orbit-two"/><div className="login-check"><CheckCheck size={39}/></div><span className="floating-note note-one"><Check size={13}/> Projeto em ordem</span><span className="floating-note note-two"><Clock3 size={13}/> No seu tempo</span></div><span className="eyebrow">MENOS CORRERIA, MAIS CLAREZA</span><h1>Seu dia,<br/><em>em ordem.</em></h1><p>Um espaço tranquilo para organizar as tarefas, lembrar do que importa e seguir no seu ritmo.</p><form className="login-form" onSubmit={submitAuth}><label>E-mail<input type="email" autoComplete="email" required value={authEmail} onChange={event => setAuthEmail(event.target.value)} placeholder="voce@exemplo.com"/></label><label>Senha<input type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={6} required value={authPassword} onChange={event => setAuthPassword(event.target.value)} placeholder="Mínimo de 6 caracteres"/></label><button className="button-primary login-button" disabled={authBusy}>{authBusy ? "Aguarde…" : authMode === "login" ? "Entrar" : "Criar conta"} <ArrowUpRight size={17}/></button><button type="button" className="auth-mode-toggle" onClick={() => { setAuthMode(authMode === "login" ? "signup" : "login"); setAuthMessage(""); }}>{authMode === "login" ? "Ainda não tem conta? Criar conta" : "Já tem uma conta? Entrar"}</button>{authMessage && <small role="status">{authMessage}</small>}</form><small>Entre com seu e-mail e senha. Seu espaço é só seu.</small></div></main>;

  const saveTask = async (draft: TaskDraft, id?: number, pendingImages: PendingTaskImage[] = []) => {
    const { checklist, ...fields } = draft;
    const baseContent = structuredClone(fields.contentJson);
    const payload = { ...fields, description: fields.description || null, contentJson: baseContent, dueAt: fields.dueAt };
    if (!id) setEditing(undefined);
    try {
      let taskId = id;
      if (id) await updateTask.mutateAsync({ ...payload, id });
      else taskId = (await createTask.mutateAsync(payload)).id;
      if (pendingImages.length && taskId) {
        const uploaded = new Map<string, string>();
        for (const pending of pendingImages) {
          const signed = await createImageUpload.mutateAsync({ taskId, originalName: pending.file.name, mimeType: pending.file.type, sizeBytes: pending.file.size });
          try {
            const response = await fetch(signed.signedUrl, { method: "PUT", headers: { "Content-Type": signed.mimeType }, body: pending.file });
            if (!response.ok) throw new Error(`O armazenamento recusou o envio (HTTP ${response.status}).`);
            await confirmImageUpload.mutateAsync({ attachmentId: signed.attachmentId });
            uploaded.set(pending.uploadId, signed.attachmentId);
          } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível enviar a imagem."); throw error; }
        }
        const attachIds = (node: any): any => {
          if (node.type === "image" && node.attrs?.uploadId && uploaded.has(node.attrs.uploadId)) {
            const { uploadId: _uploadId, src: _src, ...attrs } = node.attrs;
            return { ...node, attrs: { ...attrs, src: "", attachmentId: uploaded.get(node.attrs.uploadId) } };
          }
          return node.content ? { ...node, content: node.content.map(attachIds) } : node;
        };
        const contentJson = attachIds(baseContent);
        const description = taskContentToPlainText(contentJson);
        await updateTask.mutateAsync({ ...payload, description: description || null, contentJson, id: taskId! });
      }
      if (!id && checklist.length && taskId) await createInitialSubtasks.mutateAsync({ taskId, titles: checklist });
      refresh(); setEditing(undefined); toast.success(id ? "Alterações salvas." : "Tarefa criada. Um passo de cada vez.");
    } catch { /* mutações reportam os erros; upload também mostra detalhe */ }
  };
  const complete = async (task: Task) => {
    const completing = task.status !== "done";
    const mapping = mappingForTask(task.id);
    if (completing && mapping && calendarConnected && window.confirm(`“${task.title}” tem um evento sincronizado. Remover o evento do Google Calendar também? Se cancelar, a tarefa será concluída e o evento será mantido.`)) {
      try { await removeCalendarEvent.mutateAsync({ taskId: task.id }); } catch { return; }
    }
    setStatus.mutate({ id: task.id, status: completing ? "done" : "todo" });
  };
  const toggleSelection = (id: number) => setSelectedTaskIds(current => toggleSelectedId(current, id));
  const toggleVisibleSelection = () => setSelectedTaskIds(current => toggleVisibleIds(current, filteredTasks.map(task => task.id)));
  const completeSelected = async () => {
    const ids = selectionActionIds(selectedTaskIds);
    try {
      for (const id of ids) await setStatus.mutateAsync({ id, status: "done" });
      setSelectedTaskIds(new Set()); refresh(); toast.success(`${ids.length} tarefa(s) concluída(s).`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível concluir todas as tarefas."); }
  };
  const deleteSelected = async () => {
    const ids = selectionActionIds(selectedTaskIds);
    const withCalendar = ids.filter(id => mappingForTask(id));
    const warning = withCalendar.length && !calendarConnected ? " Alguns eventos remotos permanecerão no Google Calendar porque a conta está desconectada." : "";
    if (!window.confirm(`Excluir permanentemente ${ids.length} tarefa(s) selecionada(s), incluindo anexos?${warning}`)) return;
    try {
      if (calendarConnected) for (const id of withCalendar) await removeCalendarEvent.mutateAsync({ taskId: id });
      for (const id of ids) await deleteTask.mutateAsync({ id });
      setSelectedTaskIds(new Set()); refresh(); toast.success(`${ids.length} tarefa(s) excluída(s).`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Parte das tarefas pode ter sido excluída; atualize a lista para conferir."); refresh(); }
  };
  const sendAssistantMessage = (raw = question) => {
    const content = raw.trim();
    if (!content || assistantChat.isPending) return;
    const history = assistantMessages.slice(-10);
    setAssistantMessages(previous => [...previous, { role: "user", content }]);
    setQuestion("");
    setAssistantOpen(true);
    assistantChat.mutate({ message: content, history, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo" });
  };
  const requestNotifications = async () => {
    if (!("Notification" in window)) { toast.error("Este navegador não oferece notificações."); return; }
    const permission = await Notification.requestPermission();
    if (permission === "granted") { localStorage.setItem("task-notifications", "on"); setNotificationEnabled(true); toast.success("Lembretes ativados neste navegador."); }
    else toast.error("Permissão não concedida. Você ainda verá os lembretes no app.");
  };
  const navTo = (next: View) => {
    const paths: Partial<Record<View, string>> = { today: "/", tasks: "/tasks", categories: "/categories", settings: "/settings", overdue: "/overdue", week: "/week", priority: "/priority", kanban: "/kanban", calendar: "/calendar", scanner: "/scanner", plugins: "/plugins", developer: "/developer", finance: "/apps/finance", spreadsheet: "/apps/spreadsheet", admin: "/admin/plugins", app: dynamicPluginId ? `/apps/${dynamicPluginId}` : "/plugins" };
    setLocation(paths[next] ?? "/");
    setView(next); setFilterGroup(next === "today" ? "Hoje" : "Tudo"); setSortMode(next === "priority" ? "priority" : "date"); setMobileNav(false);
  };
  const groups = view === "today" ? ["Hoje", "Atrasadas", "Amanhã", "Esta semana", "Depois", "Tudo"] : ["Tudo", "Hoje", "Amanhã", "Esta semana", "Atrasadas", "Depois", "Concluídas"];
  const title = isGroupsRoute ? (groupMatch ? "Detalhes do Grupo" : "Grupos") : view === "today" ? "Visão do dia" : view === "tasks" ? "Todas as tarefas" : view === "overdue" ? "Tarefas atrasadas" : view === "week" ? "Esta semana" : view === "priority" ? "Por prioridade" : view === "kanban" ? "Quadro Kanban" : view === "calendar" ? "Calendário" : view === "categories" ? "Suas categorias" : view === "scanner" ? "Scanner" : view === "plugins" ? "Loja de Plugins" : view === "developer" ? "Portal do Desenvolvedor" : view === "finance" ? "Finanças" : view === "spreadsheet" ? "Planilhas" : view === "admin" ? "Administração de Plugins" : view === "app" ? (pluginQuery.data?.find(plugin => plugin.id === dynamicPluginId)?.name ?? "Aplicativo") : "Configurações";
  const showTaskViews = ["today", "tasks", "overdue", "week", "priority", "kanban", "calendar"].includes(view);
  const firstOfMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const monthGridStart = new Date(firstOfMonth); monthGridStart.setDate(1 - ((firstOfMonth.getDay() + 6) % 7));
  const calendarDays = Array.from({ length: 42 }, (_, index) => { const date = new Date(monthGridStart); date.setDate(date.getDate() + index); return date; });

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="brand-lockup"><div className="brand-mark"><Check size={18}/></div><span>{APP_NAME}</span></div>
      <div className="workspace-label">SEU ESPAÇO</div>
      <nav className="side-nav">
        <button className={!isGroupsRoute && view === "today" ? "nav-item active" : "nav-item"} onClick={() => navTo("today")}><Sun size={17}/> <span>Meu dia</span><span className="nav-count">{todayTasks.length}</span></button>
        <button className={view === "tasks" ? "nav-item active" : "nav-item"} onClick={() => navTo("tasks")}><ListTodo size={17}/> <span>Tarefas</span><span className="nav-count">{tasks.filter(t => t.status !== "done").length}</span></button>
        <button className={view === "overdue" ? "nav-item active" : "nav-item"} onClick={() => navTo("overdue")}><Clock3 size={17}/> <span>Atrasadas</span><span className="nav-count">{overdueTasks.length}</span></button>
        <button className={view === "week" ? "nav-item active" : "nav-item"} onClick={() => navTo("week")}><CalendarDays size={17}/> <span>Esta semana</span></button>
        <button className={view === "priority" ? "nav-item active" : "nav-item"} onClick={() => navTo("priority")}><ArrowDownUp size={17}/> <span>Por prioridade</span></button>
        <button className={view === "kanban" ? "nav-item active" : "nav-item"} onClick={() => navTo("kanban")}><Columns3 size={17}/> <span>Kanban</span></button>
        <button className={view === "calendar" ? "nav-item active" : "nav-item"} onClick={() => navTo("calendar")}><CalendarDays size={17}/> <span>Calendário</span></button>
        <button className={view === "scanner" ? "nav-item active" : "nav-item"} onClick={() => navTo("scanner")}><ScanLine size={17}/> <span>Scanner</span></button>
        <button className={isGroupsRoute ? "nav-item active" : "nav-item"} onClick={() => setLocation("/groups")}><UsersRound size={17}/> <span>Grupos</span></button>
        <button className={view === "plugins" ? "nav-item active" : "nav-item"} onClick={() => navTo("plugins")}><Store size={17}/> <span>Loja de Plugins</span></button>
        {currentUserQuery.data?.role === "admin" && <button className={view === "admin" ? "nav-item active" : "nav-item"} onClick={() => setLocation("/admin/plugins")}><ShieldCheck size={17}/> <span>Admin</span></button>}
      </nav>
      {(pluginQuery.data ?? []).some(plugin => plugin.isInstalled && plugin.isEnabled) && <><div className="workspace-label plugin-nav-label">SEUS PLUGINS</div><nav className="side-nav plugin-nav">{pluginQuery.data?.filter(plugin => plugin.isInstalled && plugin.isEnabled).map(plugin => <button key={plugin.id} className={location === plugin.route ? "nav-item active" : "nav-item"} onClick={() => { setLocation(plugin.route); setView(plugin.id === "finance" ? "finance" : plugin.id === "spreadsheet" ? "spreadsheet" : "app"); setMobileNav(false); }}>{plugin.id === "finance" ? <Wallet size={17}/> : plugin.id === "spreadsheet" ? <Table size={17}/> : <Blocks size={17}/>}<span>{plugin.name}</span></button>)}</nav></>}
      <div className="workspace-label category-label"><span>CATEGORIAS</span><span className="category-header-actions"><button type="button" aria-label="Adicionar categoria" title="Adicionar categoria" onClick={() => { setCategoryDraft({ name: "", color: "#8B7CE8" }); setCategoryEditing(null); setCategoryQuickOpen(true); }}><Plus size={14}/></button><button type="button" aria-label="Gerenciar categorias" title="Gerenciar categorias" onClick={() => navTo("categories")}><Settings2 size={13}/></button></span></div>
      <nav className="side-nav categories-nav">{categories.map(category => <div className="sidebar-category-row" key={category.id}><button type="button" className={`nav-item category-nav-item ${view === "tasks" && categoryFilter === String(category.id) ? "active" : ""}`} onClick={() => { setCategoryFilter(String(category.id)); navTo("tasks"); }}><span className="category-dot" style={{ backgroundColor: category.color }}/><span className="sidebar-category-name">{category.name}</span></button><div className="sidebar-category-actions"><button type="button" aria-label={`Editar ${category.name}`} title={`Editar ${category.name}`} onClick={() => { setCategoryDraft({ name: category.name, color: category.color }); setCategoryEditing(category.id); setCategoryQuickOpen(true); }}><Settings2 size={13}/></button><button type="button" className="sidebar-category-delete" aria-label={`Excluir ${category.name}`} title={`Excluir ${category.name}`} onClick={() => { if (window.confirm(`Excluir a categoria “${category.name}”? As tarefas vinculadas ficarão sem categoria.`)) deleteCategory.mutate({ id: category.id }); }}><Trash2 size={13}/></button></div></div>)}</nav>
      <button className={`nav-item assistant-nav ${assistantOpen ? "active" : ""}`} onClick={() => setAssistantOpen(true)}><Sparkles size={17}/><span>Assistente</span><span className="new-dot"/></button>
      <div className="sidebar-spacer"/>
      {overdueTasks.length > 0 && <button className="sidebar-reminder" onClick={() => { navTo("tasks"); setFilterGroup("Atrasadas"); }}><span className="reminder-icon"><Clock3 size={16}/></span><span><b>{overdueTasks.length} atrasadas</b><small>Vamos resolver uma por vez.</small></span><ArrowUpRight size={15}/></button>}
      <button className="nav-item settings-nav" onClick={() => navTo("settings")}><Settings2 size={17}/><span>Configurações</span></button>
      <div className="profile-row"><div className="avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div><div className="profile-info"><b>{auth.user?.name || "Meu espaço"}</b><small>{auth.user?.email || "Conta conectada"}</small></div><DropdownMenu><DropdownMenuTrigger asChild><button className="icon-button tiny" title="Menu do usuário" aria-label="Menu do usuário"><MoreHorizontal size={16}/></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => calendarConnected ? navTo("settings") : startCalendarConnect.mutate()}><CalendarDays size={15}/>{calendarConnected ? "Google Calendar conectado" : "Conectar Google Calendar"}</DropdownMenuItem><DropdownMenuItem onSelect={() => navTo("settings")}><Settings2 size={15}/>Configurações</DropdownMenuItem><DropdownMenuItem onSelect={() => { void auth.logout(); }}><LogOut size={15}/>Sair</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
    </aside>
    {mobileNav && <button className="mobile-scrim" aria-label="Fechar menu" onClick={() => setMobileNav(false)}/>}
    <main className="main-panel">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Abrir menu" onClick={() => setMobileNav(true)}><Menu size={19}/></button><div className="breadcrumbs"><span>Meu espaço</span><span className="crumb-slash">/</span><b>{title}</b></div><div className="topbar-actions">{view !== "scanner" && <label className="search-box"><Search size={16}/><input placeholder="Buscar tarefas" value={query} onChange={event => setQuery(event.target.value)}/><kbd><Command size={11}/> K</kbd></label>}<button className="icon-button assistant-top" aria-label="Abrir assistente de IA" title="Assistente de IA" onClick={() => setAssistantOpen(true)}><Sparkles size={17}/></button><button className="icon-button theme-switch" aria-label={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} title={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} aria-pressed={theme === "dark"} onClick={toggleTheme}>{theme === "light" ? <Moon size={17}/> : <Sun size={17}/>}</button><div className="notification-menu-anchor"><button className="icon-button notification-top" aria-label={`Notificações${(notificationsQuery.data ?? []).some(item => !item.isRead) ? ", não lidas" : ""}`} aria-expanded={notificationPanelOpen} onClick={() => { setNotificationPanelOpen(open => !open); void notificationsQuery.refetch(); }}><Bell size={17}/>{(notificationsQuery.data ?? []).some(item => !item.isRead) && <span className="notification-badge">{(notificationsQuery.data ?? []).filter(item => !item.isRead).length}</span>}</button>{notificationPanelOpen && <section className="notification-popover" aria-label="Notificações"><header><div><b>Notificações</b><small>{(notificationsQuery.data ?? []).filter(item => !item.isRead).length} não lidas</small></div><button type="button" className="button-quiet" onClick={() => markAllNotificationsRead.mutate()} disabled={markAllNotificationsRead.isPending || !(notificationsQuery.data ?? []).some(item => !item.isRead)}>Marcar todas como lidas</button></header><div className="notification-items">{notificationsQuery.isLoading ? <p className="notification-empty">Carregando…</p> : notificationsQuery.data?.length ? notificationsQuery.data.map(item => <button type="button" key={item.id} className={`notification-item ${item.isRead ? "read" : "unread"}`} onClick={() => { if (!item.isRead) markNotificationRead.mutate({ id: item.id }); setNotificationPanelOpen(false); if (item.link) setLocation(item.link); }}><span className="notification-item-dot"/><span><b>{item.title}</b><small>{item.message}</small><time>{new Date(item.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "")}</time></span></button>) : <p className="notification-empty">Você está em dia. Novidades dos seus grupos aparecerão aqui.</p>}</div></section>}</div><div className="avatar top-avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div></div></header>
      <div className={`content-wrap ${isGroupsRoute ? "groups-route" : ""}`}>
        {isGroupsRoute ? <Suspense fallback={<div className="loading-screen">Abrindo Grupos…</div>}><GroupsPage teamId={groupMatch ? Number(groupMatch[1]) : null} onOpenTeam={id => setLocation(`/groups/${id}`)} onBack={() => setLocation("/groups")} /></Suspense> : null}
        {!isGroupsRoute && view !== "scanner" && <div className="page-heading"><div><div className="eyebrow">{view === "today" ? new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).toUpperCase() : view === "categories" ? "CADA COISA NO SEU LUGAR" : view === "settings" ? "DO JEITO QUE FUNCIONA PRA VOCÊ" : view === "plugins" ? "APLICATIVOS PARA O SEU ESPAÇO" : view === "finance" || view === "spreadsheet" ? "SEU ESPAÇO DE TRABALHO" : "ORGANIZE NO SEU RITMO"}</div><h1>{view === "today" ? <>{getGreeting()}, {auth.user?.name?.split(" ")[0] || "Ricardo"}<span className="heading-period">.</span></> : title}</h1><p className="page-subtitle">{view === "today" ? "Um passo de cada vez. Veja o que merece sua atenção." : view === "categories" ? "Agrupe suas tarefas por assunto e dê cor à rotina." : view === "settings" ? "Pequenos ajustes para deixar seu espaço com a sua cara." : view === "calendar" ? "Seus compromissos distribuídos ao longo do mês." : view === "kanban" ? "Mova cada tarefa entre as etapas do seu fluxo." : view === "plugins" ? "Módulos curados para ampliar o que você pode fazer." : view === "finance" ? "Acompanhe receitas, despesas e saldo num só lugar." : view === "spreadsheet" ? "Este módulo está em construção." : "Um panorama organizado do que está na sua lista."}</p></div>{!(["plugins", "finance", "spreadsheet"] as View[]).includes(view) && <button className="button-primary heading-add" onClick={() => setEditing(null)}><Plus size={17}/> Nova tarefa</button>}</div>}
        {!isGroupsRoute && view === "plugins" && <PluginStorePage plugins={pluginQuery.data ?? []} isLoading={pluginQuery.isLoading} isError={pluginQuery.isError} isPending={installPlugin.isPending || uninstallPlugin.isPending} onInstall={pluginId => installPlugin.mutate({ pluginId })} onUninstall={pluginId => uninstallPlugin.mutate({ pluginId })} onOpen={plugin => setLocation(plugin.route)} onRetry={() => { void pluginQuery.refetch(); }} onDeveloperPortal={() => navTo("developer")} />}
        {!isGroupsRoute && view === "developer" && <DeveloperPortalPage onBack={() => navTo("plugins")} />}
        {!isGroupsRoute && view === "admin" && currentUserQuery.data?.role === "admin" && <AdminPluginsPage />}
        {!isGroupsRoute && view === "admin" && currentUserQuery.data && currentUserQuery.data.role !== "admin" && <div className="marketplace-empty" role="alert">Você não tem permissão para acessar esta área.</div>}
        {!isGroupsRoute && view === "finance" && <FinancePage />}
        {!isGroupsRoute && view === "spreadsheet" && <Suspense fallback={<div className="loading-screen">Abrindo Planilhas…</div>}><SpreadsheetPage onExit={() => navTo("plugins")} /></Suspense>}
        {!isGroupsRoute && view === "app" && dynamicPluginId === "finance" && <FinancePage />}
        {!isGroupsRoute && view === "app" && dynamicPluginId && dynamicPluginId !== "finance" && <PluginRenderer pluginId={dynamicPluginId} onBack={() => navTo("plugins")} />}
        {!isGroupsRoute && view === "scanner" && <Suspense fallback={<div className="loading-screen">Abrindo Scanner…</div>}><ScannerPage /></Suspense>}
        {!isGroupsRoute && view === "today" && <>
          <section className="summary-strip"><div className="summary-main"><div className="summary-icon purple-icon"><Sun size={17}/></div><div><span>RESUMO DO DIA</span><strong>{todayTasks.length === 0 ? "Tudo em dia" : `${todayTasks.length} ${todayTasks.length === 1 ? "tarefa" : "tarefas"} para hoje`}</strong><small>{doneToday > 0 ? `${doneToday} concluída${doneToday > 1 ? "s" : ""} hoje — muito bem.` : "Organize uma coisa por vez, sem pressa."}</small></div></div><div className="summary-divider"/><div className="summary-metric"><span className="metric-number">{overdueTasks.length.toString().padStart(2, "0")}</span><span className="metric-label">Atrasadas</span></div><div className="summary-divider metric-divider"/><div className="summary-metric"><span className="metric-number">{highPriorityTasks.length.toString().padStart(2, "0")}</span><span className="metric-label">Alta prioridade</span></div><div className="summary-flower">✳</div></section>
          <section className="suggestion-card"><div className="suggestion-spark"><Sparkles size={17}/></div><div><b>{overdueTasks.length ? "Vamos com calma" : dueNext24.length ? "Um olhar para as próximas horas" : nextFocus ? "Seu próximo passo" : "Dia mais leve"}</b><p>{suggestion}</p></div><button className="suggestion-action" onClick={() => { navTo("tasks"); setPriorityFilter("all"); setCategoryFilter("all"); setFilterGroup("Tudo"); setSortMode("priority"); setBatchAdded(0); }}>Ver plano <ArrowUpRight size={15}/></button></section>
          <div className="insights-heading"><span><Sparkles size={14}/> Insights do seu dia</span><small>Atualizados com sua lista</small></div>
          <section className="insight-grid" aria-label="Insights do dia">
            <button className="insight-card insight-focus" onClick={() => nextFocus ? setEditing(nextFocus) : setEditing(null)}><span className="insight-icon"><Sparkles size={17}/></span><span className="insight-copy"><small>FOCO RECOMENDADO</small><b>{nextFocus?.title ?? "Tudo em dia por aqui"}</b><span>{nextFocus ? `${priorityLabel[nextFocus.priority]}${nextFocus.dueAt ? ` · ${bucket(nextFocus) === "Atrasadas" ? "Prazo vencido" : formatDue(new Date(nextFocus.dueAt))}` : " · Sem prazo"}` : "Adicione uma tarefa quando quiser."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
            <button className="insight-card" onClick={() => { navTo("tasks"); setFilterGroup("Tudo"); setSortMode("priority"); }}><span className="insight-icon insight-icon-warm"><Clock3 size={17}/></span><span className="insight-copy"><small>PRÓXIMAS 24 HORAS</small><b>{dueNext24.length} {dueNext24.length === 1 ? "prazo" : "prazos"}</b><span>{overdueTasks.length ? `+ ${overdueTasks.length} em atraso` : dueNext24.length ? "Vale conferir antes de começar." : "Sua agenda está sem pressão."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
            <button className="insight-card" onClick={() => { navTo("tasks"); setFilterGroup("Concluídas"); }}><span className="insight-icon insight-icon-green"><CheckCheck size={17}/></span><span className="insight-copy"><small>RITMO DE HOJE</small><b>{doneToday} {doneToday === 1 ? "concluída" : "concluídas"}</b><span>{openTasks.length ? `${openTasks.length} ainda em aberto — um passo por vez.` : "Você chegou ao fim da lista."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
          </section>
        </>}
        {!isGroupsRoute && view === "settings" && <section className="settings-stack"><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Sun size={18}/></div><div><h3>Aparência</h3><p>Escolha o clima do seu espaço.</p></div></div><div className="setting-row"><div><b>Tema</b><small>Alterne entre claro e escuro</small></div><button className="theme-toggle" onClick={toggleTheme}><span className={theme === "light" ? "toggle-choice selected" : "toggle-choice"}><Sun size={14}/> Claro</span><span className={theme === "dark" ? "toggle-choice selected" : "toggle-choice"}><Moon size={14}/> Escuro</span></button></div></div><div className="settings-card calendar-settings"><div className="settings-title"><div className="settings-icon"><CalendarDays size={18}/></div><div><h3>Google Calendar</h3><p>Envie tarefas com data e hora, importe eventos e mantenha os compromissos vinculados em sincronia.</p></div></div><div className="setting-row"><div><b>Estado da conexão</b><small>{calendarConnected ? "Conectado à sua conta Google." : "Desconectado — o arquivo .ics continua disponível."}</small></div>{calendarConnected && <button className="button-primary" onClick={() => startCalendarConnect.mutate()} disabled={startCalendarConnect.isPending}><RefreshCw size={14}/>{startCalendarConnect.isPending ? "Reconectando…" : "Reconectar"}</button>}{calendarConnected ? <button className="button-secondary" onClick={() => { if (window.confirm("Revogar o acesso ao Google Calendar? Os eventos já criados permanecem no seu calendário.")) disconnectCalendar.mutate(); }} disabled={disconnectCalendar.isPending}><Unlink size={14}/>{disconnectCalendar.isPending ? "Revogando…" : "Revogar acesso"}</button> : <button className="button-primary" onClick={() => startCalendarConnect.mutate()} disabled={startCalendarConnect.isPending}><Link2 size={14}/>{startCalendarConnect.isPending ? "Conectando…" : "Conectar Google Calendar"}</button>}</div></div><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Bell size={18}/></div><div><h3>Lembretes</h3><p>Receba avisos neste navegador quando uma tarefa estiver próxima do vencimento.</p></div></div><div className="setting-row"><div><b>Notificações do navegador</b><small>{notificationEnabled ? "Ativas neste dispositivo" : "Os avisos visuais no app continuam disponíveis"}</small></div><button className={notificationEnabled ? "button-secondary" : "button-primary"} onClick={notificationEnabled ? () => { localStorage.setItem("task-notifications", "off"); setNotificationEnabled(false); } : requestNotifications}>{notificationEnabled ? "Desativar" : "Ativar notificações"}</button></div></div><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Activity size={18}/></div><div><h3>Seu perfil</h3><p>Informações da conta conectada.</p></div></div><div className="profile-settings"><div className="avatar big-avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div><div><b>{auth.user?.name || "Usuário"}</b><small>{auth.user?.email || "Conta conectada"}</small></div><button className="button-quiet logout-button" onClick={async () => { await auth.logout(); }}>Sair da conta <LogOut size={15}/></button></div></div><div className="privacy-note"><CircleHelp size={16}/><span>Os lembretes são locais e dependem de permissão do navegador e do app estar aberto. As notificações não são enviadas em segundo plano.</span></div></section>}
        {!isGroupsRoute && view === "categories" && <section className="categories-page"><div className="category-create-card"><div className="settings-title"><div className="settings-icon"><Tag size={18}/></div><div><h3>{categoryEditing ? "Editar categoria" : "Criar uma categoria"}</h3><p>Use cores para reconhecer seus assuntos de relance.</p></div></div><form className="category-form" onSubmit={event => { event.preventDefault(); if (!categoryDraft.name.trim()) return; if (categoryEditing) updateCategory.mutate({ ...categoryDraft, id: categoryEditing }); else createCategory.mutate(categoryDraft); }}><input required maxLength={80} placeholder="Ex.: Casa, Projetos, Saúde" value={categoryDraft.name} onChange={event => setCategoryDraft({ ...categoryDraft, name: event.target.value })}/><input className="color-input" type="color" aria-label="Cor da categoria" value={categoryDraft.color} onChange={event => setCategoryDraft({ ...categoryDraft, color: event.target.value })}/><button className="button-primary" disabled={createCategory.isPending || updateCategory.isPending}><Plus size={16}/>{categoryEditing ? "Salvar" : "Adicionar"}</button>{categoryEditing && <button type="button" className="button-quiet" onClick={() => { setCategoryEditing(null); setCategoryDraft({ name: "", color: "#8B7CE8" }); }}>Cancelar</button>}</form></div><div className="category-list">{categories.map(category => <div className="category-manage-row" key={category.id}><span className="category-dot large-dot" style={{ backgroundColor: category.color }}/><div className="category-name"><b>{category.name}</b><small>{tasks.filter(task => task.categoryId === category.id && task.status !== "done").length} tarefas abertas</small></div><button className="button-quiet" onClick={() => { setCategoryDraft({ name: category.name, color: category.color }); setCategoryEditing(category.id); }}><span className="desktop-only">Editar</span><Settings2 size={15}/></button><button className="icon-button danger-icon" aria-label={`Excluir ${category.name}`} onClick={() => { if (window.confirm(`Excluir a categoria “${category.name}”? As tarefas vinculadas ficarão sem categoria.`)) deleteCategory.mutate({ id: category.id }); }}><Trash2 size={15}/></button></div>)}</div></section>}
        {!isGroupsRoute && showTaskViews && <section className={`tasks-section view-${view}`}>
          {selectedTaskIds.size > 0 && <div className="bulk-action-bar" role="toolbar" aria-label="Ações para tarefas selecionadas"><button type="button" className="bulk-select-all" onClick={toggleVisibleSelection} aria-label="Alternar seleção das tarefas visíveis"><Check size={15}/></button><b>{selectedTaskIds.size} selecionada(s)</b><span className="bulk-action-spacer"/><button type="button" className="button-secondary" onClick={() => void completeSelected()} disabled={setStatus.isPending}><CheckCheck size={15}/>Concluir</button><button type="button" className="bulk-delete-button" onClick={() => void deleteSelected()} disabled={deleteTask.isPending}><Trash2 size={15}/>Excluir</button><button type="button" className="icon-button" onClick={() => setSelectedTaskIds(new Set())} aria-label="Limpar seleção"><X size={16}/></button></div>}
          <div className="section-toolbar">
            <div className="section-title-wrap"><h2>{view === "today" ? "Sua lista" : view === "tasks" ? "Tarefas" : title}</h2><span className="task-count">{filteredTasks.length}</span>{view === "tasks" && <TaskViewToggle value={taskView} onChange={setTaskView}/>}</div>
            <div className="filters">
              <label className="filter-select"><select aria-label="Filtrar por status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">Status</option><option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluída</option></select><ChevronDown size={13}/></label>
              <label className="filter-select"><select aria-label="Filtrar por prioridade" value={priorityFilter} onChange={event => setPriorityFilter(event.target.value)}><option value="all">Prioridade</option><option value="urgent">Urgente</option><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></select><ChevronDown size={13}/></label>
              <label className="filter-select"><select aria-label="Filtrar por categoria" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="all">Categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select><ChevronDown size={13}/></label>
              <label className="filter-select sort-select"><ArrowDownUp size={12}/><select aria-label="Ordenar tarefas" value={sortMode} onChange={event => setSortMode(event.target.value as typeof sortMode)}><option value="date">Data</option><option value="priority">Prioridade</option><option value="status">Status</option></select><ChevronDown size={13}/></label>
            </div>
          </div>
          {(view === "today" || view === "tasks") && <div className="group-tabs">{groups.map(group => <button key={group} className={filterGroup === group ? "group-tab selected" : "group-tab"} onClick={() => setFilterGroup(group)}>{group}{group === "Atrasadas" && overdueTasks.length > 0 && <span className="tab-alert">{overdueTasks.length}</span>}</button>)}</div>}
          {filteredTasks.length === 0 && view !== "calendar" ? <div className="empty-state"><div className="empty-art"><div className="empty-sun"><Sun size={23}/></div><span className="empty-spark spark-a">✳</span><span className="empty-spark spark-b">✦</span><span className="empty-line"/></div><h3>{query ? "Nada encontrado por aqui" : view === "overdue" ? "Nenhuma tarefa atrasada" : filterGroup === "Concluídas" ? "Suas próximas conquistas" : "Um espaço em branco"}</h3><p>{query ? "Tente outra palavra ou ajuste os filtros." : "As tarefas vão aparecer aqui. Que tal começar com uma coisa pequena?"}</p><button className="button-secondary" onClick={() => setEditing(null)}><Plus size={15}/> Criar primeira tarefa</button></div>
          : view === "kanban" ? <div className="kanban-board">{(["todo", "in_progress", "done"] as const).map(status => {
            const columnTasks = filteredTasks.filter(task => task.status === status);
            const columnTitle = status === "todo" ? "A fazer" : status === "in_progress" ? "Em andamento" : "Concluída";
            return <section className="kanban-column" key={status}><header><span className={`kanban-status-dot ${status}`}/><b>{columnTitle}</b><small>{columnTasks.length}</small></header><div className="kanban-cards">{columnTasks.map(task => <article className="kanban-card" key={task.id}><div className="kanban-card-top"><span className={`priority-marker ${task.priority}`}><span/>{priorityLabel[task.priority]}</span>{!task.sharedByName && <button className="icon-button tiny" aria-label={`Editar ${task.title}`} onClick={() => setEditing(task)}><ArrowUpRight size={14}/></button>}</div><button className="kanban-card-title" onClick={() => setEditing(task)}>{task.title}</button>{task.sharedByName && <small className="shared-task-indicator">Compartilhada por {task.sharedByName} · somente leitura</small>}{task.dueAt && <span className={`kanban-date ${bucket(task) === "Atrasadas" ? "overdue" : ""}`}><CalendarDays size={12}/>{formatDue(new Date(task.dueAt))}</span>}{task.categoryId && <span className="category-chip"><i style={{ backgroundColor: categories.find(category => category.id === task.categoryId)?.color }}/>{categories.find(category => category.id === task.categoryId)?.name}</span>}{!task.sharedByName && <label className="kanban-move">Mover para<select value={task.status} onChange={event => setStatus.mutate({ id: task.id, status: event.target.value as Task["status"] })}><option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluída</option></select></label>}</article>)}</div></section>;
          })}</div>
          : view === "calendar" ? <><div className="calendar-wrap"><div className="calendar-header"><b>{calendarMonth.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</b><div><button className="icon-button" aria-label="Mês anterior" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}><ArrowLeft size={16}/></button><button className="button-quiet calendar-today" onClick={() => setCalendarMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Hoje</button><button className="icon-button" aria-label="Próximo mês" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}><ArrowRight size={16}/></button></div></div><div className="calendar-grid"><div className="calendar-weekdays">{["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(day => <span key={day}>{day}</span>)}</div>{calendarDays.map(date => { const dayTasks = filteredTasks.filter(task => task.dueAt && isSameDay(new Date(task.dueAt), date)); const today = isSameDay(date, new Date()); return <div key={date.toISOString()} className={`calendar-day ${!isSameMonth(date, calendarMonth) ? "outside-month" : ""} ${today ? "calendar-today" : ""}`}><span className="calendar-day-number">{date.getDate()}</span><div className="calendar-day-items">{dayTasks.slice(0, 3).map(task => <button key={task.id} className={`calendar-task ${task.priority}`} title={task.title} onClick={() => setEditing(task)}>{task.title}</button>)}{dayTasks.length > 3 && <small>+{dayTasks.length - 3} mais</small>}</div></div>; })}</div></div><section className="settings-card" aria-labelledby="external-events-title" style={{ marginTop: 24 }}><div className="settings-title"><div className="settings-icon"><CalendarDays size={18}/></div><div><h3 id="external-events-title">Eventos do Google</h3><p>Importe eventos da sua agenda como tarefas.</p></div><button type="button" className="button-secondary" style={{ marginLeft: "auto" }} onClick={() => void externalEventsQuery.refetch()} disabled={!calendarConnected || externalEventsQuery.isFetching} aria-label="Recarregar eventos do Google"><RefreshCw size={14}/>{externalEventsQuery.isFetching ? "Atualizando…" : "Recarregar"}</button></div>{!calendarConnected ? <p className="empty-state">Conecte o Google Calendar nas configurações para ver seus eventos.</p> : externalEventsQuery.isLoading ? <p role="status">Carregando eventos…</p> : externalEventsQuery.isError ? <div role="alert"><p>{externalEventsQuery.error?.message ?? "Não foi possível carregar os eventos do Google."}</p><button type="button" className="button-secondary" onClick={() => void externalEventsQuery.refetch()}>Tentar novamente</button></div> : !externalEventsQuery.data?.events.length ? <p className="empty-state">Nenhum evento do Google encontrado.</p> : <div className="task-list">{externalEventsQuery.data.events.map(event => { const formatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }); const dateLabel = `${formatter.format(new Date(event.startAt))}${event.endAt ? ` – ${formatter.format(new Date(event.endAt))}` : ""}`; return <article className="task-row" key={event.id}><div className="task-main" style={{ cursor: "default" }}><span className="task-title">{event.summary}</span><span className="task-meta"><span className="due-meta"><CalendarDays size={12}/>{dateLabel}</span></span>{event.description && <span className="task-description">{event.description}</span>}{event.htmlLink && <a href={event.htmlLink} target="_blank" rel="noreferrer" className="button-quiet">Abrir no Google <ArrowUpRight size={13}/></a>}</div><button type="button" className={event.alreadyImported ? "button-secondary" : "button-primary"} disabled={event.alreadyImported || importCalendarEvent.isPending} onClick={() => importCalendarEvent.mutate({ eventId: event.id })}>{event.alreadyImported ? "Já importado" : importCalendarEvent.isPending ? "Importando…" : "Importar como tarefa"}</button></article>; })}</div>}</section></>
          : view === "priority" ? <div className="priority-groups">{(["urgent", "high", "medium", "low"] as const).map(priority => { const items = filteredTasks.filter(task => task.priority === priority); return <section className="priority-group" key={priority}><h3><span className={`priority-marker ${priority}`}><span/>{priorityLabel[priority]}</span><small>{items.length}</small></h3>{items.length ? <div className="task-list">{items.map((task, index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => { void complete(task); }} onSharePersonal={() => { setShareTaskId(task.id); setShareTeamId(""); }} selected={selectedTaskIds.has(task.id)} onToggleSelect={() => toggleSelection(task.id)} {...calendarActionsFor(task)} index={index}/>)}</div> : <p>Nenhuma tarefa nesta prioridade.</p>}</section>; })}</div>
          : view === "tasks" && taskView === "kanban" && boardQuery.data ? <PersonalTaskBoard board={boardQuery.data} tasks={filteredTasks} onMove={(taskId, columnId) => moveBoardTask.mutate({ taskId, columnId })} onReorder={columnIds => reorderBoardColumns.mutate({ columnIds })} onCreateColumn={name => addBoardColumn.mutate({ name })} onOpen={setEditing}/> : view === "tasks" && boardQuery.data ? <div className="personal-task-list-groups">{boardQuery.data.columns.map(column => { const items = filteredTasks.filter(task => task.columnId === column.id); return <section key={column.id}><header><span style={{ background: column.color }}/><b>{column.name}</b><small>{items.length}</small></header><div className="task-list">{items.map((task, index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => { void complete(task); }} onSharePersonal={() => { setShareTaskId(task.id); setShareTeamId(""); }} selected={selectedTaskIds.has(task.id)} onToggleSelect={() => toggleSelection(task.id)} {...calendarActionsFor(task)} index={index}/>)}</div></section>; })}{filteredTasks.filter(task => !task.columnId).map((task,index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => { void complete(task); }} onSharePersonal={() => setShareTaskId(task.id)} selected={selectedTaskIds.has(task.id)} onToggleSelect={() => toggleSelection(task.id)} {...calendarActionsFor(task)} index={index}/>)}</div> : <div className="task-list">{filteredTasks.map((task, index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => { void complete(task); }} onSharePersonal={() => { setShareTaskId(task.id); setShareTeamId(""); }} selected={selectedTaskIds.has(task.id)} onToggleSelect={() => toggleSelection(task.id)} {...calendarActionsFor(task)} index={index}/>)}</div>}
          {(view === "today" || view === "tasks") && <div className="add-actions"><button className="add-inline" onClick={() => setEditing(null)}><Plus size={16}/> Adicionar tarefa</button><button className="add-inline add-multiple" onClick={() => setBulkOpen(true)}><ListTodo size={15}/> Colar várias tarefas</button></div>}
        </section>}
        <footer className="page-footer"><span>Feito para deixar o dia mais leve.</span><span><span className="footer-dot"/> Seus dados salvos com segurança</span></footer>
      </div>
    </main>
    <nav className="mobile-tabs" aria-label="Navegação principal"><button className={!isGroupsRoute && view === "today" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("today")}><Sun size={18}/><span>Dashboard</span></button><button className={!isGroupsRoute && view === "tasks" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("tasks")}><ListTodo size={18}/><span>Tarefas</span></button><button className={!isGroupsRoute && view === "calendar" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("calendar")}><CalendarDays size={18}/><span>Calendário</span></button><button className={!isGroupsRoute && view === "settings" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("settings")}><Settings2 size={18}/><span>Configurações</span></button></nav>
    {view !== "scanner" && <button className="fab" aria-label="Adicionar tarefa" onClick={() => setEditing(null)}><Plus size={23}/></button>}
    {editing !== undefined && <TaskDialog task={editing ?? null} categories={categories} onClose={() => setEditing(undefined)} onSave={saveTask} onDelete={async id => { const mapping = mappingForTask(id); if (mapping && calendarConnected) { if (!window.confirm("Esta tarefa tem um evento no Google Calendar. Remover o evento e excluir a tarefa?")) return; try { await removeCalendarEvent.mutateAsync({ taskId: id }); } catch { return; } } else if (mapping && !window.confirm("O Google Calendar está desconectado. A exclusão da tarefa deixará o evento remoto no seu calendário. Continuar?")) return; deleteTask.mutate({ id }); }} saving={createTask.isPending || createInitialSubtasks.isPending || updateTask.isPending} calendarConnected={calendarConnected} calendarSynced={Boolean(editing && mappingForTask(editing.id))} calendarBusy={syncCalendarEvent.isPending || removeCalendarEvent.isPending} onConnectCalendar={() => startCalendarConnect.mutate()} onSyncCalendar={() => editing && syncCalendarEvent.mutate({ taskId: editing.id })} onRemoveCalendar={() => editing && mappingForTask(editing.id) && window.confirm("Remover este evento do Google Calendar?") && removeCalendarEvent.mutate({ taskId: editing.id })} onExportCalendar={() => editing && void exportTaskIcs(editing.id)}/> }
    {categoryQuickOpen && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) { setCategoryQuickOpen(false); setCategoryEditing(null); } }}><section className="task-dialog category-quick-dialog" role="dialog" aria-modal="true" aria-labelledby="category-quick-title"><header className="dialog-header"><div><span className="eyebrow">ORGANIZE SEU ESPAÇO</span><h2 id="category-quick-title">{categoryEditing ? "Editar categoria" : "Nova categoria"}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => { setCategoryQuickOpen(false); setCategoryEditing(null); }}><X size={18}/></button></header><p className="category-quick-copy">Escolha um nome e uma cor para identificar este grupo de tarefas.</p><form onSubmit={event => { event.preventDefault(); const name = categoryDraft.name.trim(); if (!name) return; if (categoryEditing) updateCategory.mutate({ ...categoryDraft, name, id: categoryEditing }); else createCategory.mutate({ ...categoryDraft, name }); }}><label className="field-label">Nome<input autoFocus required maxLength={80} placeholder="Ex.: Casa, Projetos, Saúde" value={categoryDraft.name} onChange={event => setCategoryDraft(current => ({ ...current, name: event.target.value }))}/></label><label className="field-label category-quick-color">Cor<input className="color-input" type="color" aria-label="Cor da categoria" value={categoryDraft.color} onChange={event => setCategoryDraft(current => ({ ...current, color: event.target.value }))}/></label><footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => { setCategoryQuickOpen(false); setCategoryEditing(null); }}>Cancelar</button><button className="button-primary" disabled={!categoryDraft.name.trim() || createCategory.isPending || updateCategory.isPending}>{createCategory.isPending || updateCategory.isPending ? "Salvando…" : categoryEditing ? "Salvar alterações" : "Criar categoria"}</button></div></footer></form></section></div>}
    {shareTaskId !== null && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setShareTaskId(null); }}><section className="task-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="share-task-title"><header className="dialog-header"><div><span className="eyebrow">TAREFA PESSOAL</span><h2 id="share-task-title">Compartilhar com Grupo</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setShareTaskId(null)}><X size={18}/></button></header><p className="group-dialog-copy">Uma cópia será criada no grupo. Sua tarefa pessoal continuará intacta.</p>{shareGroupsQuery.isLoading ? <div className="groups-loading" role="status">Carregando seus grupos…</div> : shareGroupsQuery.isError ? <div className="group-inline-error" role="alert">{shareGroupsQuery.error.message}</div> : (shareGroupsQuery.data?.length ?? 0) === 0 ? <div className="group-tasks-empty"><UsersRound size={22}/><p>Você ainda não participa de nenhum grupo.</p></div> : <form onSubmit={event => { event.preventDefault(); if (shareTeamId && shareTaskId !== null) sharePersonalTask.mutate({ teamId: Number(shareTeamId), taskId: shareTaskId }); }}><label className="field-label">Escolha o grupo<select autoFocus required value={shareTeamId} onChange={event => setShareTeamId(event.target.value)}><option value="">Selecione…</option>{shareGroupsQuery.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setShareTaskId(null)}>Cancelar</button><button className="button-primary" disabled={!shareTeamId || sharePersonalTask.isPending}>{sharePersonalTask.isPending ? "Compartilhando…" : "Compartilhar cópia"}</button></div></footer></form>}</section></div>}
    {bulkOpen && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setBulkOpen(false); }}><section className="task-dialog bulk-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-title"><header className="dialog-header"><div><span className="eyebrow">COMECE COM UMA LISTA</span><h2 id="bulk-title">Adicionar várias tarefas</h2></div><button className="icon-button" aria-label="Fechar" onClick={() => setBulkOpen(false)}><X size={19}/></button></header><p className="bulk-help">Cole ou digite uma tarefa por linha. Depois, você poderá organizar a lista por prioridade.</p><form onSubmit={event => { event.preventDefault(); const titles = bulkTitles.split("\n").map(item => item.trim()).filter(Boolean).slice(0, 30); if (titles.length < 2) return; createMany.mutate(titles.map(title => ({ title, description: null, dueAt: null, priority: "medium" as const, status: "todo" as const, categoryId: categories[0]?.id ?? null }))); }}><textarea className="bulk-textarea" autoFocus rows={7} maxLength={6000} placeholder={"Preparar apresentação\nMarcar consulta\nComprar ingredientes"} value={bulkTitles} onChange={event => setBulkTitles(event.target.value)}/><div className="bulk-hint-row"><span>{bulkTitles.split("\n").filter(line => line.trim()).length}/30 tarefas</span><span>Uma tarefa por linha</span></div><footer className="dialog-footer"><span className="bulk-limit">Máximo de 30 por vez</span><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setBulkOpen(false)}>Cancelar</button><button className="button-primary" disabled={createMany.isPending || bulkTitles.split("\n").filter(line => line.trim()).length < 2}>{createMany.isPending ? "Adicionando…" : "Adicionar tarefas"}</button></div></footer></form></section></div>}
    {assistantOpen && <div className="assistant-panel"><div className="assistant-head"><div className="assistant-brand"><div className="assistant-spark"><Sparkles size={17}/></div><div><b>Seu assistente</b><small>IA conectada · seus dados protegidos</small></div></div><button className="icon-button" aria-label="Fechar assistente" onClick={() => setAssistantOpen(false)}><X size={18}/></button></div><div className="assistant-body"><div className="assistant-welcome"><div className="assistant-large-spark"><Sparkles size={22}/></div><h3>Vamos clarear as ideias?</h3><p>Posso organizar seu dia, responder sobre tarefas ou criar uma nova por você.</p></div>{assistantMessages.length === 0 && <div className="suggested-questions"><button onClick={() => sendAssistantMessage("O que eu tenho para fazer hoje?")}>O que tenho para hoje? <ArrowUpRight size={13}/></button><button onClick={() => sendAssistantMessage("O que devo fazer primeiro?")}>O que devo fazer primeiro? <ArrowUpRight size={13}/></button><button onClick={() => sendAssistantMessage("Mostre minhas tarefas urgentes")}>Minhas tarefas urgentes <ArrowUpRight size={13}/></button><button onClick={() => sendAssistantMessage("Quais tarefas estão atrasadas?")}>O que está atrasado? <ArrowUpRight size={13}/></button><button onClick={() => sendAssistantMessage("Me dê um resumo do dia")}>Me dê um resumo do dia <ArrowUpRight size={13}/></button></div>}{assistantMessages.map((message,index) => <div className={`assistant-chat-message ${message.role}`} key={`${index}-${message.role}`}><span>{message.role === "assistant" ? <Sparkles size={12}/> : null}</span><p>{message.content}</p></div>)}{assistantChat.isPending && <div className="assistant-chat-message assistant"><span><Sparkles size={12}/></span><p className="assistant-thinking">Pensando…</p></div>}</div><form className="assistant-input" onSubmit={event => { event.preventDefault(); sendAssistantMessage(); }}><input placeholder="Pergunte ou peça para criar uma tarefa…" value={question} onChange={event => setQuestion(event.target.value)} disabled={assistantChat.isPending}/><button className="send-question" aria-label="Enviar mensagem" disabled={assistantChat.isPending || !question.trim()}><ArrowUpRight size={17}/></button></form></div>}
  </div>;
}

function getGreeting() { const hour = new Date().getHours(); return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite"; }
function TaskRow({ task, category, onEdit, onComplete, onSharePersonal, index, selected = false, onToggleSelect, calendarConnected = false, calendarSynced = false, calendarNeedsUpdate = false, onConnectCalendar, onSyncCalendar, onRemoveCalendar, onExportCalendar }: {
  task: Task; category?: Category; onEdit: () => void; onComplete: () => void; index: number;
  onSharePersonal?: () => void;
  selected?: boolean; onToggleSelect?: () => void;
  calendarConnected?: boolean; calendarSynced?: boolean; calendarNeedsUpdate?: boolean;
  onConnectCalendar?: () => void; onSyncCalendar?: () => void; onRemoveCalendar?: () => void; onExportCalendar?: () => void;
}) {
  const late = bucket(task) === "Atrasadas";
  const shared = Boolean(task.sharedByName);
  return <article className={`task-row ${task.status === "done" ? "task-complete" : ""} ${selected ? "task-selected" : ""} ${shared ? "task-shared-readonly" : ""}`} style={{ animationDelay: `${Math.min(index * 35, 245)}ms` }}>{!shared && <><button type="button" className={`task-select ${selected ? "selected" : ""}`} aria-label={`${selected ? "Desmarcar" : "Selecionar"} ${task.title}`} aria-pressed={selected} onClick={event => { event.stopPropagation(); onToggleSelect?.(); }}>{selected && <Check size={13}/>}</button><button className={`task-check ${task.status === "done" ? "checked" : ""}`} aria-label={task.status === "done" ? "Reabrir tarefa" : "Concluir tarefa"} onClick={event => { event.stopPropagation(); onComplete(); }}>{task.status === "done" && <Check size={14}/>}</button></>}<button className="task-main" onClick={onEdit}><span className="task-title">{task.title}</span>{shared && <small className="shared-task-indicator">Compartilhada por {task.sharedByName} · somente leitura</small>}{task.description && <span className="task-description">{task.description}</span>}<span className="task-meta">{task.dueAt && <span className={late ? "due-meta overdue" : "due-meta"}><CalendarDays size={12}/>{formatDue(new Date(task.dueAt))}</span>}{late && <span className="late-badge">Atrasada</span>}{category && <span className="category-chip"><i style={{ backgroundColor: category.color }}/>{category.name}</span>}{task.status === "in_progress" && <span className="status-chip"><Activity size={11}/> Em andamento</span>}</span></button><div className={`priority-marker ${task.priority}`} title={`Prioridade ${priorityLabel[task.priority]}`}><span/>{priorityLabel[task.priority]}</div>{!shared && <><DropdownMenu><DropdownMenuTrigger asChild><button className="task-arrow task-menu-trigger" aria-label={`Ações para ${task.title}`}><MoreHorizontal size={16}/></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={onSharePersonal}><Share2 size={15}/>Compartilhar com Grupo</DropdownMenuItem><DropdownMenuItem disabled={!task.dueAt} onSelect={() => task.dueAt && (calendarConnected ? onSyncCalendar?.() : onConnectCalendar?.())}><CalendarDays size={15}/>{!task.dueAt ? "Defina data e hora" : !calendarConnected ? "Conectar Google Calendar" : calendarSynced ? calendarNeedsUpdate ? "Atualizar evento" : "Enviar novamente" : "Enviar para o calendário"}</DropdownMenuItem>{task.dueAt && <DropdownMenuItem onSelect={onExportCalendar}><Download size={15}/>Exportar .ics</DropdownMenuItem>}{calendarSynced && calendarConnected && <DropdownMenuItem onSelect={onRemoveCalendar}><Unlink size={15}/>Remover do calendário</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu><button className="task-arrow task-edit-trigger" aria-label="Editar tarefa" onClick={onEdit}><ArrowUpRight size={16}/></button></>}</article>;
}
