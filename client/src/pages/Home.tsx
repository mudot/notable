import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownUp, ArrowLeft, ArrowRight, ArrowUpRight, Bell, BellRing, CalendarDays, Check, CheckCheck, ChevronDown, CircleHelp, Clock3, Command, Columns3, ListTodo, LogOut, Menu, Moon, Plus, Search, Settings2, Sparkles, Sun, Tag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "../_core/hooks/useAuth";
import { startLogin } from "@/const";
import { useTheme } from "@/contexts/ThemeContext";
import TaskDialog, { type TaskDraft } from "@/components/TaskDialog";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type Task = Outputs["task"]["list"][number];
type Category = Outputs["category"]["list"][number];
type View = "today" | "tasks" | "categories" | "settings" | "overdue" | "week" | "priority" | "kanban" | "calendar";
const priorityLabel = { low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" };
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
  const auth = useAuth();
  const { theme, toggleTheme } = useTheme();
  const utils = trpc.useUtils();
  const tasksQuery = trpc.task.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false });
  const categoriesQuery = trpc.category.list.useQuery(undefined, { enabled: auth.isAuthenticated, retry: false });
  const tasks = tasksQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];
  const [view, setView] = useState<View>("today");
  const [filterGroup, setFilterGroup] = useState("Hoje");
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortMode, setSortMode] = useState<"date" | "priority" | "status">("date");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [notificationEnabled, setNotificationEnabled] = useState(() => localStorage.getItem("task-notifications") === "on");
  const [categoryDraft, setCategoryDraft] = useState({ name: "", color: "#8B7CE8" });
  const [categoryEditing, setCategoryEditing] = useState<number | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkTitles, setBulkTitles] = useState("");
  const [batchAdded, setBatchAdded] = useState(0);

  const refresh = () => { void utils.task.list.invalidate(); void utils.category.list.invalidate(); };
  const createTask = trpc.task.create.useMutation({ onError: error => toast.error(error.message) });
  const createInitialSubtasks = trpc.subtask.createMany.useMutation({ onError: error => toast.error(error.message) });
  const createMany = trpc.task.createMany.useMutation({ onSuccess: result => { refresh(); setBulkOpen(false); setBatchAdded(result.count); setView("today"); setFilterGroup("Tudo"); toast.success(`${result.count} tarefas adicionadas.`); }, onError: error => toast.error(error.message) });
  const updateTask = trpc.task.update.useMutation({ onSuccess: () => { refresh(); setEditing(undefined); toast.success("Alterações salvas."); }, onError: error => toast.error(error.message) });
  const deleteTask = trpc.task.delete.useMutation({ onSuccess: () => { refresh(); setEditing(undefined); toast.success("Tarefa excluída."); }, onError: error => toast.error(error.message) });
  const setStatus = trpc.task.setStatus.useMutation({ onSuccess: () => { void utils.task.list.invalidate(); }, onError: error => toast.error(error.message) });
  const createCategory = trpc.category.create.useMutation({ onSuccess: () => { refresh(); setCategoryDraft({ name: "", color: "#8B7CE8" }); toast.success("Categoria criada."); }, onError: error => toast.error(error.message) });
  const updateCategory = trpc.category.update.useMutation({ onSuccess: () => { refresh(); setCategoryEditing(null); toast.success("Categoria atualizada."); }, onError: error => toast.error(error.message) });
  const deleteCategory = trpc.category.delete.useMutation({ onSuccess: () => { refresh(); toast.success("Categoria removida."); }, onError: error => toast.error(error.message) });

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
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".search-box input")?.focus();
      }
      if (event.key === "Escape") {
        setAssistantOpen(false); setBulkOpen(false); setEditing(undefined); setMobileNav(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (auth.loading || (auth.isAuthenticated && (tasksQuery.isLoading || categoriesQuery.isLoading))) return <div className="loading-screen"><div className="brand-mark"><Check size={19}/></div><span>Preparando seu dia…</span></div>;
  if (!auth.isAuthenticated) return <main className="login-screen"><div className="login-card"><div className="brand-lockup"><div className="brand-mark"><Check size={19}/></div><span>assistente<span className="brand-light"> de tarefas</span></span></div><div className="login-art"><div className="login-orbit orbit-one"/><div className="login-orbit orbit-two"/><div className="login-check"><CheckCheck size={39}/></div><span className="floating-note note-one"><Check size={13}/> Projeto em ordem</span><span className="floating-note note-two"><Clock3 size={13}/> No seu tempo</span></div><span className="eyebrow">MENOS CORRERIA, MAIS CLAREZA</span><h1>Seu dia,<br/><em>em ordem.</em></h1><p>Um espaço tranquilo para organizar as tarefas, lembrar do que importa e seguir no seu ritmo.</p><button className="button-primary login-button" onClick={() => startLogin()}>Entrar ou criar conta <ArrowUpRight size={17}/></button><small>Entre com sua conta Manus com segurança. Seu espaço é só seu.</small></div></main>;

  const saveTask = async (draft: TaskDraft, id?: number) => {
    const { checklist, ...fields } = draft;
    const payload = { ...fields, description: fields.description || null, dueAt: fields.dueAt };
    if (id) updateTask.mutate({ ...payload, id });
    else {
      try {
        const result = await createTask.mutateAsync(payload);
        if (checklist.length) await createInitialSubtasks.mutateAsync({ taskId: result.id, titles: checklist });
        refresh(); setEditing(undefined); toast.success("Tarefa criada. Um passo de cada vez.");
      } catch { /* os erros das mutações já são apresentados */ }
    }
  };
  const complete = (task: Task) => setStatus.mutate({ id: task.id, status: task.status === "done" ? "todo" : "done" });
  const doAsk = (raw = question) => {
    const q = raw.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, ""); if (!q) return;
    let result: Task[] = [];
    let heading = "O melhor próximo passo";
    if (q.includes("atrasad")) { result = overdueTasks; heading = "Tarefas atrasadas"; }
    else if (q.includes("urgente")) { result = openTasks.filter(task => task.priority === "urgent"); heading = "Tarefas urgentes"; }
    else if (q.includes("prioridade") || q.includes("importante")) { result = [...openTasks].sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]); heading = "Maior prioridade primeiro"; }
    else if (q.includes("amanha")) { result = openTasks.filter(task => bucket(task) === "Amanhã"); heading = "Para amanhã"; }
    else if (q.includes("semana")) { result = openTasks.filter(task => bucket(task) === "Esta semana"); heading = "Para esta semana"; }
    else if (q.includes("conclu")) { result = tasks.filter(task => task.status === "done"); heading = "Tarefas concluídas"; }
    else if (q.includes("categoria")) {
      const category = categories.find(item => q.includes(item.name.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
      result = category ? openTasks.filter(task => task.categoryId === category.id) : [];
      heading = category ? `Tarefas de ${category.name}` : "Não encontrei essa categoria";
    }
    else if (q.includes("hoje") || q.includes("fazer") || q.includes("dia")) { result = todayTasks; heading = "O que você tem para hoje"; }
    else { result = nextFocus ? [nextFocus, ...openTasks.filter(task => task.id !== nextFocus.id)] : []; heading = "Seu plano sugerido"; }
    if (q.includes("quantas") || q.includes("quantos") || q.includes("resumo")) {
      setAnswer(`Resumo da sua lista:\n• ${openTasks.length} tarefas em aberto\n• ${todayTasks.length} para hoje\n• ${overdueTasks.length} atrasadas\n• ${doneToday} concluídas hoje.`);
    } else if (result.length) {
      const reason = result[0].priority === "urgent" ? " · urgente" : result[0].priority === "high" ? " · alta prioridade" : "";
      setAnswer(`${heading}:\n${result.slice(0, 5).map((task, index) => `${index + 1}. ${task.title}${task.dueAt ? ` — ${formatDue(new Date(task.dueAt))}` : ""}${index === 0 ? reason : ""}`).join("\n")}${result.length > 5 ? `\n…e mais ${result.length - 5}.` : ""}`);
    } else setAnswer(`${heading}: nada por aqui por enquanto. Aproveite esse respiro.`);
    setQuestion(raw); setAssistantOpen(true);
  };
  const requestNotifications = async () => {
    if (!("Notification" in window)) { toast.error("Este navegador não oferece notificações."); return; }
    const permission = await Notification.requestPermission();
    if (permission === "granted") { localStorage.setItem("task-notifications", "on"); setNotificationEnabled(true); toast.success("Lembretes ativados neste navegador."); }
    else toast.error("Permissão não concedida. Você ainda verá os lembretes no app.");
  };
  const navTo = (next: View) => { setView(next); setFilterGroup(next === "today" ? "Hoje" : "Tudo"); setSortMode(next === "priority" ? "priority" : "date"); setMobileNav(false); };
  const groups = view === "today" ? ["Hoje", "Atrasadas", "Amanhã", "Esta semana", "Depois", "Tudo"] : ["Tudo", "Hoje", "Amanhã", "Esta semana", "Atrasadas", "Depois", "Concluídas"];
  const title = view === "today" ? "Visão do dia" : view === "tasks" ? "Todas as tarefas" : view === "overdue" ? "Tarefas atrasadas" : view === "week" ? "Esta semana" : view === "priority" ? "Por prioridade" : view === "kanban" ? "Quadro Kanban" : view === "calendar" ? "Calendário" : view === "categories" ? "Suas categorias" : "Configurações";
  const showTaskViews = ["today", "tasks", "overdue", "week", "priority", "kanban", "calendar"].includes(view);
  const firstOfMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const monthGridStart = new Date(firstOfMonth); monthGridStart.setDate(1 - ((firstOfMonth.getDay() + 6) % 7));
  const calendarDays = Array.from({ length: 42 }, (_, index) => { const date = new Date(monthGridStart); date.setDate(date.getDate() + index); return date; });

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="brand-lockup"><div className="brand-mark"><Check size={18}/></div><span>assistente<span className="brand-light"> de tarefas</span></span></div>
      <div className="workspace-label">SEU ESPAÇO</div>
      <nav className="side-nav">
        <button className={view === "today" ? "nav-item active" : "nav-item"} onClick={() => navTo("today")}><Sun size={17}/> <span>Meu dia</span><span className="nav-count">{todayTasks.length}</span></button>
        <button className={view === "tasks" ? "nav-item active" : "nav-item"} onClick={() => navTo("tasks")}><ListTodo size={17}/> <span>Tarefas</span><span className="nav-count">{tasks.filter(t => t.status !== "done").length}</span></button>
        <button className={view === "overdue" ? "nav-item active" : "nav-item"} onClick={() => navTo("overdue")}><Clock3 size={17}/> <span>Atrasadas</span><span className="nav-count">{overdueTasks.length}</span></button>
        <button className={view === "week" ? "nav-item active" : "nav-item"} onClick={() => navTo("week")}><CalendarDays size={17}/> <span>Esta semana</span></button>
        <button className={view === "priority" ? "nav-item active" : "nav-item"} onClick={() => navTo("priority")}><ArrowDownUp size={17}/> <span>Por prioridade</span></button>
        <button className={view === "kanban" ? "nav-item active" : "nav-item"} onClick={() => navTo("kanban")}><Columns3 size={17}/> <span>Kanban</span></button>
        <button className={view === "calendar" ? "nav-item active" : "nav-item"} onClick={() => navTo("calendar")}><CalendarDays size={17}/> <span>Calendário</span></button>
      </nav>
      <div className="workspace-label category-label">CATEGORIAS <button aria-label="Gerenciar categorias" onClick={() => navTo("categories")}><Plus size={14}/></button></div>
      <nav className="side-nav categories-nav">{categories.slice(0, 6).map(category => <button key={category.id} className="nav-item" onClick={() => { setCategoryFilter(String(category.id)); navTo("tasks"); }}><span className="category-dot" style={{ backgroundColor: category.color }}/><span>{category.name}</span></button>)}</nav>
      <button className={`nav-item assistant-nav ${assistantOpen ? "active" : ""}`} onClick={() => { setAssistantOpen(true); setAnswer(""); }}><Sparkles size={17}/><span>Assistente</span><span className="new-dot"/></button>
      <div className="sidebar-spacer"/>
      {overdueTasks.length > 0 && <button className="sidebar-reminder" onClick={() => { navTo("tasks"); setFilterGroup("Atrasadas"); }}><span className="reminder-icon"><Clock3 size={16}/></span><span><b>{overdueTasks.length} atrasadas</b><small>Vamos resolver uma por vez.</small></span><ArrowUpRight size={15}/></button>}
      <button className="nav-item settings-nav" onClick={() => navTo("settings")}><Settings2 size={17}/><span>Configurações</span></button>
      <div className="profile-row"><div className="avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div><div className="profile-info"><b>{auth.user?.name || "Meu espaço"}</b><small>{auth.user?.email || "Conta conectada"}</small></div><button className="icon-button tiny" title="Sair" onClick={async () => { await auth.logout(); }}><LogOut size={15}/></button></div>
    </aside>
    {mobileNav && <button className="mobile-scrim" aria-label="Fechar menu" onClick={() => setMobileNav(false)}/>}
    <main className="main-panel">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Abrir menu" onClick={() => setMobileNav(true)}><Menu size={19}/></button><div className="breadcrumbs"><span>Meu espaço</span><span className="crumb-slash">/</span><b>{title}</b></div><div className="topbar-actions"><label className="search-box"><Search size={16}/><input placeholder="Buscar tarefas" value={query} onChange={event => setQuery(event.target.value)}/><kbd><Command size={11}/> K</kbd></label><button className="icon-button theme-switch" aria-label={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} title={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} aria-pressed={theme === "dark"} onClick={toggleTheme}>{theme === "light" ? <Moon size={17}/> : <Sun size={17}/>}</button><button className="icon-button notification-top" aria-label="Notificações" onClick={requestNotifications}>{notificationEnabled ? <BellRing size={17}/> : <Bell size={17}/>}</button><div className="avatar top-avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div></div></header>
      <div className="content-wrap">
        <div className="page-heading"><div><div className="eyebrow">{view === "today" ? new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).toUpperCase() : view === "categories" ? "CADA COISA NO SEU LUGAR" : view === "settings" ? "DO JEITO QUE FUNCIONA PRA VOCÊ" : "ORGANIZE NO SEU RITMO"}</div><h1>{view === "today" ? <>{getGreeting()}, {auth.user?.name?.split(" ")[0] || "Ricardo"}<span className="heading-period">.</span></> : title}</h1><p className="page-subtitle">{view === "today" ? "Um passo de cada vez. Veja o que merece sua atenção." : view === "categories" ? "Agrupe suas tarefas por assunto e dê cor à rotina." : view === "settings" ? "Pequenos ajustes para deixar seu espaço com a sua cara." : view === "calendar" ? "Seus compromissos distribuídos ao longo do mês." : view === "kanban" ? "Mova cada tarefa entre as etapas do seu fluxo." : "Um panorama organizado do que está na sua lista."}</p></div><button className="button-primary heading-add" onClick={() => setEditing(null)}><Plus size={17}/> Nova tarefa</button></div>
        {view === "today" && <>
          <section className="summary-strip"><div className="summary-main"><div className="summary-icon purple-icon"><Sun size={17}/></div><div><span>RESUMO DO DIA</span><strong>{todayTasks.length === 0 ? "Tudo em dia" : `${todayTasks.length} ${todayTasks.length === 1 ? "tarefa" : "tarefas"} para hoje`}</strong><small>{doneToday > 0 ? `${doneToday} concluída${doneToday > 1 ? "s" : ""} hoje — muito bem.` : "Organize uma coisa por vez, sem pressa."}</small></div></div><div className="summary-divider"/><div className="summary-metric"><span className="metric-number">{overdueTasks.length.toString().padStart(2, "0")}</span><span className="metric-label">Atrasadas</span></div><div className="summary-divider metric-divider"/><div className="summary-metric"><span className="metric-number">{highPriorityTasks.length.toString().padStart(2, "0")}</span><span className="metric-label">Alta prioridade</span></div><div className="summary-flower">✳</div></section>
          <section className="suggestion-card"><div className="suggestion-spark"><Sparkles size={17}/></div><div><b>{overdueTasks.length ? "Vamos com calma" : dueNext24.length ? "Um olhar para as próximas horas" : nextFocus ? "Seu próximo passo" : "Dia mais leve"}</b><p>{suggestion}</p></div><button className="suggestion-action" onClick={() => { navTo("tasks"); setPriorityFilter("all"); setCategoryFilter("all"); setFilterGroup("Tudo"); setSortMode("priority"); setBatchAdded(0); }}>Ver plano <ArrowUpRight size={15}/></button></section>
          <div className="insights-heading"><span><Sparkles size={14}/> Insights do seu dia</span><small>Atualizados com sua lista</small></div>
          <section className="insight-grid" aria-label="Insights do dia">
            <button className="insight-card insight-focus" onClick={() => nextFocus ? setEditing(nextFocus) : setEditing(null)}><span className="insight-icon"><Sparkles size={17}/></span><span className="insight-copy"><small>FOCO RECOMENDADO</small><b>{nextFocus?.title ?? "Tudo em dia por aqui"}</b><span>{nextFocus ? `${priorityLabel[nextFocus.priority]}${nextFocus.dueAt ? ` · ${bucket(nextFocus) === "Atrasadas" ? "Prazo vencido" : formatDue(new Date(nextFocus.dueAt))}` : " · Sem prazo"}` : "Adicione uma tarefa quando quiser."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
            <button className="insight-card" onClick={() => { navTo("tasks"); setFilterGroup("Tudo"); setSortMode("priority"); }}><span className="insight-icon insight-icon-warm"><Clock3 size={17}/></span><span className="insight-copy"><small>PRÓXIMAS 24 HORAS</small><b>{dueNext24.length} {dueNext24.length === 1 ? "prazo" : "prazos"}</b><span>{overdueTasks.length ? `+ ${overdueTasks.length} em atraso` : dueNext24.length ? "Vale conferir antes de começar." : "Sua agenda está sem pressão."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
            <button className="insight-card" onClick={() => { navTo("tasks"); setFilterGroup("Concluídas"); }}><span className="insight-icon insight-icon-green"><CheckCheck size={17}/></span><span className="insight-copy"><small>RITMO DE HOJE</small><b>{doneToday} {doneToday === 1 ? "concluída" : "concluídas"}</b><span>{openTasks.length ? `${openTasks.length} ainda em aberto — um passo por vez.` : "Você chegou ao fim da lista."}</span></span><ArrowUpRight className="insight-arrow" size={16}/></button>
          </section>
        </>}
        {view === "settings" && <section className="settings-stack"><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Sun size={18}/></div><div><h3>Aparência</h3><p>Escolha o clima do seu espaço.</p></div></div><div className="setting-row"><div><b>Tema</b><small>Alterne entre claro e escuro</small></div><button className="theme-toggle" onClick={toggleTheme}><span className={theme === "light" ? "toggle-choice selected" : "toggle-choice"}><Sun size={14}/> Claro</span><span className={theme === "dark" ? "toggle-choice selected" : "toggle-choice"}><Moon size={14}/> Escuro</span></button></div></div><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Bell size={18}/></div><div><h3>Lembretes</h3><p>Receba avisos neste navegador quando uma tarefa estiver próxima do vencimento.</p></div></div><div className="setting-row"><div><b>Notificações do navegador</b><small>{notificationEnabled ? "Ativas neste dispositivo" : "Os avisos visuais no app continuam disponíveis"}</small></div><button className={notificationEnabled ? "button-secondary" : "button-primary"} onClick={notificationEnabled ? () => { localStorage.setItem("task-notifications", "off"); setNotificationEnabled(false); } : requestNotifications}>{notificationEnabled ? "Desativar" : "Ativar notificações"}</button></div></div><div className="settings-card"><div className="settings-title"><div className="settings-icon"><Activity size={18}/></div><div><h3>Seu perfil</h3><p>Informações da conta conectada.</p></div></div><div className="profile-settings"><div className="avatar big-avatar">{(auth.user?.name || auth.user?.email || "R").slice(0,1).toUpperCase()}</div><div><b>{auth.user?.name || "Usuário"}</b><small>{auth.user?.email || "Conta Manus"}</small></div><button className="button-quiet logout-button" onClick={async () => { await auth.logout(); }}>Sair da conta <LogOut size={15}/></button></div></div><div className="privacy-note"><CircleHelp size={16}/><span>Os lembretes são locais e dependem de permissão do navegador e do app estar aberto. As notificações não são enviadas em segundo plano.</span></div></section>}
        {view === "categories" && <section className="categories-page"><div className="category-create-card"><div className="settings-title"><div className="settings-icon"><Tag size={18}/></div><div><h3>{categoryEditing ? "Editar categoria" : "Criar uma categoria"}</h3><p>Use cores para reconhecer seus assuntos de relance.</p></div></div><form className="category-form" onSubmit={event => { event.preventDefault(); if (!categoryDraft.name.trim()) return; if (categoryEditing) updateCategory.mutate({ ...categoryDraft, id: categoryEditing }); else createCategory.mutate(categoryDraft); }}><input required maxLength={80} placeholder="Ex.: Casa, Projetos, Saúde" value={categoryDraft.name} onChange={event => setCategoryDraft({ ...categoryDraft, name: event.target.value })}/><input className="color-input" type="color" aria-label="Cor da categoria" value={categoryDraft.color} onChange={event => setCategoryDraft({ ...categoryDraft, color: event.target.value })}/><button className="button-primary" disabled={createCategory.isPending || updateCategory.isPending}><Plus size={16}/>{categoryEditing ? "Salvar" : "Adicionar"}</button>{categoryEditing && <button type="button" className="button-quiet" onClick={() => { setCategoryEditing(null); setCategoryDraft({ name: "", color: "#8B7CE8" }); }}>Cancelar</button>}</form></div><div className="category-list">{categories.map(category => <div className="category-manage-row" key={category.id}><span className="category-dot large-dot" style={{ backgroundColor: category.color }}/><div className="category-name"><b>{category.name}</b><small>{tasks.filter(task => task.categoryId === category.id && task.status !== "done").length} tarefas abertas</small></div><button className="button-quiet" onClick={() => { setCategoryDraft({ name: category.name, color: category.color }); setCategoryEditing(category.id); }}><span className="desktop-only">Editar</span><Settings2 size={15}/></button><button className="icon-button danger-icon" aria-label={`Excluir ${category.name}`} onClick={() => { if (window.confirm(`Excluir a categoria “${category.name}”? As tarefas vinculadas ficarão sem categoria.`)) deleteCategory.mutate({ id: category.id }); }}><Trash2 size={15}/></button></div>)}</div></section>}
        {showTaskViews && <section className={`tasks-section view-${view}`}>
          <div className="section-toolbar">
            <div className="section-title-wrap"><h2>{view === "today" ? "Sua lista" : view === "tasks" ? "Tarefas" : title}</h2><span className="task-count">{filteredTasks.length}</span></div>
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
            return <section className="kanban-column" key={status}><header><span className={`kanban-status-dot ${status}`}/><b>{columnTitle}</b><small>{columnTasks.length}</small></header><div className="kanban-cards">{columnTasks.map(task => <article className="kanban-card" key={task.id}><div className="kanban-card-top"><span className={`priority-marker ${task.priority}`}><span/>{priorityLabel[task.priority]}</span><button className="icon-button tiny" aria-label={`Editar ${task.title}`} onClick={() => setEditing(task)}><ArrowUpRight size={14}/></button></div><button className="kanban-card-title" onClick={() => setEditing(task)}>{task.title}</button>{task.dueAt && <span className={`kanban-date ${bucket(task) === "Atrasadas" ? "overdue" : ""}`}><CalendarDays size={12}/>{formatDue(new Date(task.dueAt))}</span>}{task.categoryId && <span className="category-chip"><i style={{ backgroundColor: categories.find(category => category.id === task.categoryId)?.color }}/>{categories.find(category => category.id === task.categoryId)?.name}</span>}<label className="kanban-move">Mover para<select value={task.status} onChange={event => setStatus.mutate({ id: task.id, status: event.target.value as Task["status"] })}><option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluída</option></select></label></article>)}</div></section>;
          })}</div>
          : view === "calendar" ? <div className="calendar-wrap"><div className="calendar-header"><b>{calendarMonth.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</b><div><button className="icon-button" aria-label="Mês anterior" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}><ArrowLeft size={16}/></button><button className="button-quiet calendar-today" onClick={() => setCalendarMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Hoje</button><button className="icon-button" aria-label="Próximo mês" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}><ArrowRight size={16}/></button></div></div><div className="calendar-grid"><div className="calendar-weekdays">{["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(day => <span key={day}>{day}</span>)}</div>{calendarDays.map(date => { const dayTasks = filteredTasks.filter(task => task.dueAt && isSameDay(new Date(task.dueAt), date)); const today = isSameDay(date, new Date()); return <div key={date.toISOString()} className={`calendar-day ${!isSameMonth(date, calendarMonth) ? "outside-month" : ""} ${today ? "calendar-today" : ""}`}><span className="calendar-day-number">{date.getDate()}</span><div className="calendar-day-items">{dayTasks.slice(0, 3).map(task => <button key={task.id} className={`calendar-task ${task.priority}`} title={task.title} onClick={() => setEditing(task)}>{task.title}</button>)}{dayTasks.length > 3 && <small>+{dayTasks.length - 3} mais</small>}</div></div>; })}</div></div>
          : view === "priority" ? <div className="priority-groups">{(["urgent", "high", "medium", "low"] as const).map(priority => { const items = filteredTasks.filter(task => task.priority === priority); return <section className="priority-group" key={priority}><h3><span className={`priority-marker ${priority}`}><span/>{priorityLabel[priority]}</span><small>{items.length}</small></h3>{items.length ? <div className="task-list">{items.map((task, index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => complete(task)} index={index}/>)}</div> : <p>Nenhuma tarefa nesta prioridade.</p>}</section>; })}</div>
          : <div className="task-list">{filteredTasks.map((task, index) => <TaskRow key={task.id} task={task} category={categories.find(category => category.id === task.categoryId)} onEdit={() => setEditing(task)} onComplete={() => complete(task)} index={index}/>)}</div>}
          {(view === "today" || view === "tasks") && <div className="add-actions"><button className="add-inline" onClick={() => setEditing(null)}><Plus size={16}/> Adicionar tarefa</button><button className="add-inline add-multiple" onClick={() => setBulkOpen(true)}><ListTodo size={15}/> Colar várias tarefas</button></div>}
        </section>}
        <footer className="page-footer"><span>Feito para deixar o dia mais leve.</span><span><span className="footer-dot"/> Seus dados salvos com segurança</span></footer>
      </div>
    </main>
    <nav className="mobile-tabs" aria-label="Navegação principal"><button className={view === "today" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("today")}><Sun size={18}/><span>Dashboard</span></button><button className={view === "tasks" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("tasks")}><ListTodo size={18}/><span>Tarefas</span></button><button className={view === "calendar" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("calendar")}><CalendarDays size={18}/><span>Calendário</span></button><button className={view === "settings" ? "mobile-tab active" : "mobile-tab"} onClick={() => navTo("settings")}><Settings2 size={18}/><span>Configurações</span></button></nav>
    <button className="fab" aria-label="Adicionar tarefa" onClick={() => setEditing(null)}><Plus size={23}/></button>
    {editing !== undefined && <TaskDialog task={editing ?? null} categories={categories} onClose={() => setEditing(undefined)} onSave={saveTask} onDelete={id => deleteTask.mutate({ id })} saving={createTask.isPending || createInitialSubtasks.isPending || updateTask.isPending}/>}
    {bulkOpen && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setBulkOpen(false); }}><section className="task-dialog bulk-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-title"><header className="dialog-header"><div><span className="eyebrow">COMECE COM UMA LISTA</span><h2 id="bulk-title">Adicionar várias tarefas</h2></div><button className="icon-button" aria-label="Fechar" onClick={() => setBulkOpen(false)}><X size={19}/></button></header><p className="bulk-help">Cole ou digite uma tarefa por linha. Depois, você poderá organizar a lista por prioridade.</p><form onSubmit={event => { event.preventDefault(); const titles = bulkTitles.split("\n").map(item => item.trim()).filter(Boolean).slice(0, 30); if (titles.length < 2) return; createMany.mutate(titles.map(title => ({ title, description: null, dueAt: null, priority: "medium" as const, status: "todo" as const, categoryId: categories[0]?.id ?? null }))); }}><textarea className="bulk-textarea" autoFocus rows={7} maxLength={6000} placeholder={"Preparar apresentação\nMarcar consulta\nComprar ingredientes"} value={bulkTitles} onChange={event => setBulkTitles(event.target.value)}/><div className="bulk-hint-row"><span>{bulkTitles.split("\n").filter(line => line.trim()).length}/30 tarefas</span><span>Uma tarefa por linha</span></div><footer className="dialog-footer"><span className="bulk-limit">Máximo de 30 por vez</span><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setBulkOpen(false)}>Cancelar</button><button className="button-primary" disabled={createMany.isPending || bulkTitles.split("\n").filter(line => line.trim()).length < 2}>{createMany.isPending ? "Adicionando…" : "Adicionar tarefas"}</button></div></footer></form></section></div>}
    {assistantOpen && <div className="assistant-panel"><div className="assistant-head"><div className="assistant-brand"><div className="assistant-spark"><Sparkles size={17}/></div><div><b>Seu assistente</b><small>Organização sem complicação</small></div></div><button className="icon-button" aria-label="Fechar assistente" onClick={() => setAssistantOpen(false)}><X size={18}/></button></div><div className="assistant-body"><div className="assistant-welcome"><div className="assistant-large-spark"><Sparkles size={22}/></div><h3>Vamos clarear as ideias?</h3><p>Seu plano é calculado por prazo, prioridade e atraso.</p></div><div className="suggested-questions"><button onClick={() => doAsk("O que eu tenho para fazer hoje?")}>O que tenho para hoje? <ArrowUpRight size={13}/></button><button onClick={() => doAsk("O que devo fazer primeiro?")}>O que devo fazer primeiro? <ArrowUpRight size={13}/></button><button onClick={() => doAsk("Mostre minhas tarefas urgentes")}>Minhas tarefas urgentes <ArrowUpRight size={13}/></button><button onClick={() => doAsk("Quais tarefas estão atrasadas?")}>O que está atrasado? <ArrowUpRight size={13}/></button><button onClick={() => doAsk("Me dê um resumo do dia")}>Me dê um resumo do dia <ArrowUpRight size={13}/></button></div>{answer && <div className="assistant-answer"><span className="answer-label"><Sparkles size={13}/> SEU RESUMO</span><p>{answer}</p></div>}</div><form className="assistant-input" onSubmit={event => { event.preventDefault(); doAsk(); }}><input placeholder="Pergunte sobre suas tarefas…" value={question} onChange={event => setQuestion(event.target.value)}/><button className="send-question" aria-label="Enviar pergunta"><ArrowUpRight size={17}/></button></form></div>}
  </div>;
}

function getGreeting() { const hour = new Date().getHours(); return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite"; }
function TaskRow({ task, category, onEdit, onComplete, index }: { task: Task; category?: Category; onEdit: () => void; onComplete: () => void; index: number }) {
  const late = bucket(task) === "Atrasadas";
  return <article className={`task-row ${task.status === "done" ? "task-complete" : ""}`} style={{ animationDelay: `${Math.min(index * 35, 245)}ms` }}><button className={`task-check ${task.status === "done" ? "checked" : ""}`} aria-label={task.status === "done" ? "Reabrir tarefa" : "Concluir tarefa"} onClick={event => { event.stopPropagation(); onComplete(); }}>{task.status === "done" && <Check size={14}/>}</button><button className="task-main" onClick={onEdit}><span className="task-title">{task.title}</span>{task.description && <span className="task-description">{task.description}</span>}<span className="task-meta">{task.dueAt && <span className={late ? "due-meta overdue" : "due-meta"}><CalendarDays size={12}/>{formatDue(new Date(task.dueAt))}</span>}{late && <span className="late-badge">Atrasada</span>}{category && <span className="category-chip"><i style={{ backgroundColor: category.color }}/>{category.name}</span>}{task.status === "in_progress" && <span className="status-chip"><Activity size={11}/> Em andamento</span>}</span></button><div className={`priority-marker ${task.priority}`} title={`Prioridade ${priorityLabel[task.priority]}`}><span/>{priorityLabel[task.priority]}</div><button className="task-arrow" aria-label="Editar tarefa" onClick={onEdit}><ArrowUpRight size={16}/></button></article>;
}
