import { useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, BarChart3, CalendarDays, Check, ChevronRight, Clock3, Crown, Download, FileText, LoaderCircle, MessageCircle, MessageSquareText, Paperclip, Pause, Play, Plus, Puzzle, Send, Shield, Timer, Trash2, UserPlus, UsersRound, Vote, X, LayoutDashboard, List, Link2, Unlink, FileDown, Webhook } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import { trpc } from "@/lib/trpc";
import { createRemoteBrowserTextBatcher } from "@/lib/remoteBrowserTextBatch";
import type { AppRouter } from "../../../server/routers";
import { TEAM_EXTENSION_CATALOG, isTeamExtensionId, type TeamExtensionId } from "../../../shared/teamExtensions";

type Outputs = inferRouterOutputs<AppRouter>;
type Group = Outputs["team"]["list"][number];
type Member = Outputs["team"]["members"][number];
type TeamTask = Outputs["team"]["tasks"]["list"][number];
type TeamPoll = Outputs["team"]["polls"]["list"][number];
type FeedPost = Outputs["team"]["feed"]["list"][number];
type TeamSubtask = Outputs["team"]["subtasks"]["list"][number];
type GroupTab = "members" | "tasks" | "polls" | "wall" | "activities" | "extensions" | TeamExtensionId;

const roleLabel: Record<Group["role"], string> = { owner: "Dono", admin: "Admin", member: "Membro" };
const REMOTE_SCREEN_REFRESH_MS = 900;
const tabItems: { id: GroupTab; label: string; icon: typeof UsersRound }[] = [
  { id: "tasks", label: "Tarefas", icon: Check },
  { id: "polls", label: "Enquetes", icon: Vote },
  { id: "wall", label: "Mural", icon: MessageSquareText },
  { id: "activities", label: "Atividades", icon: Activity },
  { id: "members", label: "Membros", icon: UsersRound },
];

export default function GroupsPage({ teamId, onOpenTeam, onBack }: {
  teamId: number | null;
  onOpenTeam: (id: number) => void;
  onBack: () => void;
}) {
  const utils = trpc.useUtils();
  const groupsQuery = trpc.team.list.useQuery(undefined, { retry: false });
  const membersQuery = trpc.team.members.useQuery({ teamId: teamId ?? 0 }, { enabled: teamId !== null, retry: false });
  const extensionsQuery = trpc.team.extensions.list.useQuery({ teamId: teamId ?? 0 }, { enabled: teamId !== null, retry: false });
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [activeTab, setActiveTab] = useState<GroupTab>("tasks");
  const installExtension = trpc.team.extensions.install.useMutation({ onSuccess: async () => { if (teamId !== null) await extensionsQuery.refetch(); toast.success("Extensão ativada para este grupo."); }, onError: error => toast.error(error.message) });
  const uninstallExtension = trpc.team.extensions.uninstall.useMutation({ onSuccess: async () => { if (teamId !== null) await extensionsQuery.refetch(); setActiveTab("tasks"); toast.success("Extensão removida do grupo."); }, onError: error => toast.error(error.message) });

  const createGroup = trpc.team.create.useMutation({
    onSuccess: async group => {
      await utils.team.list.invalidate();
      setDraftName("");
      setCreateOpen(false);
      toast.success("Grupo criado. Que bom ter vocês por aqui!");
      onOpenTeam(group.id);
    },
    onError: error => toast.error(error.message),
  });
  const inviteMember = trpc.team.invite.useMutation({
    onSuccess: async () => {
      if (teamId !== null) await utils.team.members.invalidate({ teamId });
      setInviteEmail("");
      setInviteOpen(false);
      toast.success("Membro adicionado ao grupo.");
    },
    onError: error => toast.error(error.message),
  });
  const removeMember = trpc.team.removeMember.useMutation({
    onSuccess: async result => {
      await utils.team.list.invalidate();
      if (result.left) {
        toast.success("Você saiu do grupo.");
        onBack();
      } else if (teamId !== null) {
        await utils.team.members.invalidate({ teamId });
        toast.success("Membro removido do grupo.");
      }
    },
    onError: error => toast.error(error.message),
  });

  const group = groupsQuery.data?.find(item => item.id === teamId) ?? null;
  const members = membersQuery.data ?? [];
  const canManage = group?.role === "owner" || group?.role === "admin";
  const canRemoveOthers = group?.role === "owner";
  const enabledExtensionIds = (extensionsQuery.data ?? []).map(item => item.extensionId).filter(isTeamExtensionId);
  const extensionTabs = enabledExtensionIds.flatMap(id => { const label = TEAM_EXTENSION_CATALOG[id].tabLabel; return label ? [{ id, label, icon: id === "productivity-dashboard" ? BarChart3 : id === "time-tracking" ? Timer : id === "team-calendar" ? CalendarDays : id === "urgent-webhooks" ? Webhook : Link2 }] : []; });
  const tabs = [...tabItems, ...extensionTabs, { id: "extensions" as const, label: "Extensões", icon: Puzzle }];
  const currentTab = (activeTab !== "extensions" && ![...tabItems.map(item => item.id), ...enabledExtensionIds].includes(activeTab)) ? "tasks" : activeTab;

  if (teamId === null) {
    return <>
      <div className="groups-page-heading">
        <div>
          <span className="eyebrow">UM ESPAÇO PARA COMPARTILHAR</span>
          <h1>Grupos</h1>
          <p className="page-subtitle">Crie um grupo para sua equipe, família ou amigos.</p>
        </div>
        <button className="button-primary group-action-lg" onClick={() => setCreateOpen(true)}><Plus size={17}/> Criar Grupo</button>
      </div>

      {groupsQuery.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={18}/>Carregando seus grupos…</div>
        : groupsQuery.isError ? <div className="groups-empty" role="alert"><UsersRound size={25}/><h2>Não foi possível carregar seus grupos</h2><p>{groupsQuery.error.message}</p><button className="button-secondary" onClick={() => void groupsQuery.refetch()}>Tentar novamente</button></div>
          : groupsQuery.data?.length ? <section className="groups-grid" aria-label="Grupos dos quais você participa">{groupsQuery.data.map(item => <button key={item.id} className="group-card" onClick={() => onOpenTeam(item.id)}><span className="group-card-icon"><UsersRound size={19}/></span><span className="group-card-copy"><b>{item.name}</b><small>Você participa deste grupo</small></span><span className={`group-role-tag group-role-${item.role}`}>{roleLabel[item.role]}</span><ChevronRight className="group-card-arrow" size={17}/></button>)}</section>
            : <section className="groups-empty"><div className="groups-empty-icon"><UsersRound size={26}/></div><h2>Um espaço para fazer planos juntos</h2><p>Reúna pessoas importantes para organizar e acompanhar as coisas do dia a dia. Pode ser para sua equipe, família ou amigos.</p><button className="button-primary" onClick={() => setCreateOpen(true)}><Plus size={16}/> Criar primeiro grupo</button></section>}

      {createOpen && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setCreateOpen(false); }}><section className="task-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="create-group-title"><header className="dialog-header"><div><span className="eyebrow">UM NOVO ESPAÇO COMPARTILHADO</span><h2 id="create-group-title">Criar Grupo</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setCreateOpen(false)}><X size={18}/></button></header><p className="group-dialog-copy">Crie um grupo para sua equipe, família ou amigos e convide as pessoas para participar.</p><form onSubmit={event => { event.preventDefault(); if (draftName.trim()) createGroup.mutate({ name: draftName.trim() }); }}><label className="field-label" htmlFor="group-name">Nome do grupo<input id="group-name" autoFocus required maxLength={120} placeholder="Ex.: Família, Projeto Aurora…" value={draftName} onChange={event => setDraftName(event.target.value)}/></label><footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setCreateOpen(false)}>Cancelar</button><button className="button-primary" disabled={!draftName.trim() || createGroup.isPending}>{createGroup.isPending ? "Criando…" : "Criar grupo"}</button></div></footer></form></section></div>}
    </>;
  }

  if (groupsQuery.isLoading) return <div className="groups-loading" role="status"><LoaderCircle size={18}/>Abrindo grupo…</div>;
  if (!group) return <section className="groups-empty" role="status"><div className="groups-empty-icon"><UsersRound size={26}/></div><h2>Grupo não encontrado</h2><p>Ele pode ter sido removido ou você não faz mais parte dele.</p><button className="button-secondary" onClick={onBack}><ArrowLeft size={15}/> Voltar para Grupos</button></section>;

  return <>
    <div className="groups-page-heading group-detail-heading">
      <div>
        <button className="group-back-link" onClick={onBack}><ArrowLeft size={14}/> Todos os grupos</button>
        <span className="eyebrow">ESPAÇO COMPARTILHADO</span>
        <h1>{group.name}</h1>
        <p className="page-subtitle">Organizem juntos o que importa para vocês.</p>
      </div>
      <div className="group-header-actions">
        {group.role !== "owner" && <button className="button-quiet group-leave-button" onClick={() => { if (window.confirm("Sair deste grupo? Você precisará ser convidado novamente para voltar.")) removeMember.mutate({ teamId: group.id }); }} disabled={removeMember.isPending}>Sair do grupo</button>}
        {canManage && <button className="button-primary group-action-lg" onClick={() => setInviteOpen(true)}><UserPlus size={17}/> Convidar Membro</button>}
      </div>
    </div>

    <div className="group-tabs" role="tablist" aria-label="Seções do grupo">{tabs.map(tab => { const Icon = tab.icon; return <button key={tab.id} type="button" role="tab" aria-selected={currentTab === tab.id} className={`group-tab ${currentTab === tab.id ? "selected" : ""}`} onClick={() => setActiveTab(tab.id)}><Icon size={20} aria-hidden="true"/>{tab.label}</button>; })}</div>

    {currentTab === "tasks" ? <GroupTasksPanel teamId={group.id} groupName={group.name} members={members} enableTimeTracking={enabledExtensionIds.includes("time-tracking")} enableKanban={enabledExtensionIds.includes("custom-kanban")} enablePdf={enabledExtensionIds.includes("pdf-reports")}/>
      : currentTab === "wall" ? <GroupFeedPanel teamId={group.id}/>
      : currentTab === "polls" ? <GroupPollsPanel teamId={group.id}/>
      : currentTab === "activities" ? <GroupActivityPanel teamId={group.id}/>
      : currentTab === "productivity-dashboard" ? <GroupProductivityDashboard teamId={group.id}/>
      : currentTab === "time-tracking" ? <GroupTimeTrackingPanel teamId={group.id}/>
      : currentTab === "team-calendar" ? <GroupTeamCalendar teamId={group.id}/>
      : currentTab === "urgent-webhooks" ? <GroupWebhookPanel teamId={group.id} canManage={group.role === "owner"}/>
      : currentTab === "jira-integration" ? <GroupJiraPanel teamId={group.id} canManage={group.role === "owner" || group.role === "admin"}/>
      : currentTab === "extensions" ? <GroupExtensionsPanel canManage={Boolean(canManage)} installedIds={enabledExtensionIds} busy={installExtension.isPending || uninstallExtension.isPending} onInstall={(extensionId: TeamExtensionId) => installExtension.mutate({ teamId: group.id, extensionId })} onUninstall={(extensionId: TeamExtensionId) => uninstallExtension.mutate({ teamId: group.id, extensionId })}/>
      : <section className="group-members-panel" aria-labelledby="group-members-title">
      <div className="group-section-heading"><div><h2 id="group-members-title">Membros</h2><p>As pessoas que fazem parte deste grupo.</p></div><span className="group-member-count">{members.length}</span></div>
      {membersQuery.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando membros…</div>
        : membersQuery.isError ? <div className="group-inline-error" role="alert">{membersQuery.error.message} <button className="button-quiet" onClick={() => void membersQuery.refetch()}>Tentar novamente</button></div>
          : <div className="group-member-list">{members.map(member => <MemberRow key={member.userId} member={member} canRemove={Boolean(canRemoveOthers && member.role !== "owner")} onRemove={() => { const label = member.name || member.email || "este membro"; if (window.confirm(`Remover ${label} deste grupo?`)) removeMember.mutate({ teamId: group.id, userId: member.userId }); }} removing={removeMember.isPending && removeMember.variables?.userId === member.userId}/>)}</div>}
      {group.role !== "owner" && <button className="group-self-leave" onClick={() => { if (window.confirm("Sair deste grupo? Você precisará ser convidado novamente para voltar.")) removeMember.mutate({ teamId: group.id }); }} disabled={removeMember.isPending}>Sair do grupo</button>}
    </section>}

    {inviteOpen && canManage && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setInviteOpen(false); }}><section className="task-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="invite-member-title"><header className="dialog-header"><div><span className="eyebrow">{group.role === "owner" ? "DONO DO GRUPO" : "ADMIN DO GRUPO"}</span><h2 id="invite-member-title">Convidar Membro</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setInviteOpen(false)}><X size={18}/></button></header><p className="group-dialog-copy">Adicione uma pessoa que já tem conta no Notable Tasks. Ela entrará como membro.</p><form onSubmit={event => { event.preventDefault(); inviteMember.mutate({ teamId: group.id, email: inviteEmail.trim() }); }}><label className="field-label" htmlFor="group-member-email">E-mail da pessoa<input id="group-member-email" autoFocus required type="email" maxLength={320} placeholder="pessoa@exemplo.com" value={inviteEmail} onChange={event => setInviteEmail(event.target.value)}/></label><footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setInviteOpen(false)}>Cancelar</button><button className="button-primary" disabled={!inviteEmail.trim() || inviteMember.isPending}>{inviteMember.isPending ? "Adicionando…" : "Adicionar membro"}</button></div></footer></form></section></div>}
  </>;
}

function GroupTasksPanel({ teamId, groupName, members, enableTimeTracking, enableKanban, enablePdf }: { teamId: number; groupName: string; members: Member[]; enableTimeTracking: boolean; enableKanban: boolean; enablePdf: boolean }) {
  const utils = trpc.useUtils();
  const query = trpc.team.tasks.list.useQuery({ teamId }, { retry: false });
  const timerState = trpc.team.timeTracking.state.useQuery({ teamId }, { enabled: enableTimeTracking, refetchInterval: enableTimeTracking ? 15_000 : false, retry: false });
  const [clockNow, setClockNow] = useState(Date.now());
  useEffect(() => {
    if (!timerState.data?.active) return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [timerState.data?.active?.id]);
  const refreshTimer = async () => { await utils.team.timeTracking.state.invalidate(); };
  const startTimer = trpc.team.timeTracking.start.useMutation({ onSuccess: refreshTimer, onError: error => toast.error(error.message) });
  const pauseTimer = trpc.team.timeTracking.pause.useMutation({ onSuccess: refreshTimer, onError: error => toast.error(error.message) });
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [commentsTask, setCommentsTask] = useState<TeamTask | null>(null);
  const [detailsTask, setDetailsTask] = useState<TeamTask | null>(null);
  const [kanban, setKanban] = useState(enableKanban);
  useEffect(() => { if (!enableKanban) setKanban(false); }, [enableKanban]);
  const refresh = () => utils.team.tasks.list.invalidate({ teamId });
  const create = trpc.team.tasks.create.useMutation({ onSuccess: async () => { await refresh(); setOpen(false); setTitle(""); setDescription(""); setPriority("medium"); setAssigneeId(""); setDueDate(""); toast.success("Tarefa adicionada ao grupo."); }, onError: error => toast.error(error.message) });
  const update = trpc.team.tasks.update.useMutation({ onSuccess: () => void refresh(), onError: error => toast.error(error.message) });
  const remove = trpc.team.tasks.delete.useMutation({ onSuccess: async () => { await refresh(); toast.success("Tarefa removida do grupo."); }, onError: error => toast.error(error.message) });
  const items = query.data ?? [];
  const statuses = { todo: "A fazer", in_progress: "Em andamento", done: "Concluída" };
  const priorities = { urgent: "Urgente", high: "Alta", medium: "Média", low: "Baixa" };
  const toLocalInput = (date: Date | null) => {
    if (!date) return "";
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
    return local.toISOString().slice(0, 16);
  };
  const exportPdf = async () => {
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF();
      pdf.setFontSize(18); pdf.text(`Relatório de tarefas — ${groupName}`, 14, 18);
      pdf.setFontSize(10); pdf.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 14, 26);
      let y = 38;
      for (const task of items) {
        if (y > 275) { pdf.addPage(); y = 18; }
        const status = statuses[task.status]; const priority = priorities[task.priority];
        const lines = pdf.splitTextToSize(`${task.title} · ${status} · ${priority}${task.dueDate ? ` · Vence ${new Date(task.dueDate).toLocaleDateString("pt-BR")}` : ""}`, 180);
        pdf.text(lines, 14, y); y += Math.max(8, lines.length * 5 + 2);
      }
      if (!items.length) pdf.text("Ainda não há tarefas neste grupo.", 14, y);
      pdf.save(`tarefas-grupo-${teamId}.pdf`);
    } catch { toast.error("Não foi possível gerar o relatório PDF."); }
  };
  return <section className="group-tasks-panel" role="tabpanel" aria-labelledby="group-tasks-title">
    <div className="group-section-heading"><div><h2 id="group-tasks-title">Tarefas do grupo</h2><p>Planejem juntos e acompanhem cada próximo passo.</p></div><div className="team-task-actions">{enablePdf && <button type="button" className="button-secondary" onClick={() => void exportPdf()}><FileDown size={15}/> Exportar PDF</button>}{enableKanban && <div className="team-view-toggle" role="group" aria-label="Vista das tarefas"><button type="button" aria-pressed={!kanban} onClick={() => setKanban(false)}><List size={14}/> Lista</button><button type="button" aria-pressed={kanban} onClick={() => setKanban(true)}><LayoutDashboard size={14}/> Kanban</button></div>}<button className="button-primary group-action-lg" onClick={() => setOpen(true)}><Plus size={17}/> Nova Tarefa</button></div></div>
    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando tarefas…</div>
      : query.isError ? <div className="group-inline-error" role="alert">{query.error.message} <button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
        : items.length === 0 ? <div className="group-tasks-empty"><div className="group-placeholder-icon"><Check size={21}/></div><h3>Nenhuma tarefa compartilhada ainda</h3><p>Adicione o primeiro próximo passo e organize-o com o grupo.</p><button className="button-secondary" onClick={() => setOpen(true)}><Plus size={15}/> Criar primeira tarefa</button></div>
          : kanban ? <div className="team-kanban-board">{(["todo", "in_progress", "done"] as const).map(status => <section className="team-kanban-column" key={status}><h3>{statuses[status]} <span>{items.filter(task => task.status === status).length}</span></h3>{items.filter(task => task.status === status).map(task => <article className="group-task-card" key={task.id}><div className="group-task-copy"><span className={`group-task-status-dot ${task.status}`}/><div><h3>{task.title}</h3>{task.description && <p>{task.description}</p>}<div className="group-task-meta">{task.assigneeName || task.assigneeEmail || "Sem responsável"}{task.dueDate && <span className="group-task-due"><CalendarDays size={13}/>{new Date(task.dueDate).toLocaleDateString("pt-BR")}</span>}</div></div></div><div className="group-task-controls"><span className={`group-priority-badge ${task.priority}`}>{priorities[task.priority]}</span><select aria-label={`Mover ${task.title}`} value={task.status} onChange={event => update.mutate({ teamId, id: task.id, status: event.target.value as TeamTask["status"] })}>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></article>)}</section>)}</div>
            : <div className="group-task-list">{items.map(task => <article className="group-task-card" key={task.id}>
            <div className="group-task-copy"><span className={`group-task-status-dot ${task.status}`}/><div><h3>{task.title}</h3>{task.description && <p>{task.description}</p>}<div className="group-task-meta">
              {task.assigneeId ? <span className="group-task-assignee"><span className="group-task-avatar">{(task.assigneeName?.trim() || task.assigneeEmail || "?").slice(0, 1).toLocaleUpperCase("pt-BR")}</span>{task.assigneeName?.trim() || task.assigneeEmail || "Membro"}</span> : <span className="group-task-assignee-unassigned">Sem responsável</span>}
              {task.dueDate && <span className="group-task-due"><CalendarDays size={13}/>{new Date(task.dueDate).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "")}</span>}
            </div></div></div>
            <div className="group-task-controls"><span className={`group-priority-badge ${task.priority}`}>{priorities[task.priority]}</span>
              <select aria-label={`Status de ${task.title}`} value={task.status} onChange={event => update.mutate({ teamId, id: task.id, status: event.target.value as TeamTask["status"] })}>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              <select aria-label={`Prioridade de ${task.title}`} value={task.priority} onChange={event => update.mutate({ teamId, id: task.id, priority: event.target.value as TeamTask["priority"] })}>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              <select aria-label={`Responsável por ${task.title}`} value={task.assigneeId ?? ""} onChange={event => update.mutate({ teamId, id: task.id, assigneeId: event.target.value ? Number(event.target.value) : null })}><option value="">Sem responsável</option>{members.map(member => <option key={member.userId} value={member.userId}>{member.name || member.email || "Membro"}</option>)}</select>
              {enableTimeTracking && <button type="button" className={`group-timer-button ${timerState.data?.active?.taskId === task.id ? "running" : ""}`} aria-label={`${timerState.data?.active?.taskId === task.id ? "Pausar" : "Iniciar cronômetro em"} ${task.title}`} disabled={startTimer.isPending || pauseTimer.isPending} onClick={() => timerState.data?.active?.taskId === task.id ? pauseTimer.mutate({ teamId }) : startTimer.mutate({ teamId, taskId: task.id })}>{timerState.data?.active?.taskId === task.id ? <Pause size={14}/> : <Play size={14}/>}<span>{timerState.data?.active?.taskId === task.id ? formatElapsed(timerState.data.active.startedAt, clockNow) : "Iniciar"}</span></button>}
              <button type="button" className="group-comment-trigger" aria-label={`Comentários de ${task.title}`} onClick={() => setCommentsTask(task)}><MessageCircle size={15}/><span>Comentários</span></button>
              <button type="button" className="group-comment-trigger" aria-label={`Subtarefas e anexos de ${task.title}`} onClick={() => setDetailsTask(detailsTask?.id === task.id ? null : task)}><Check size={15}/><span>Detalhes</span></button>
              <button className="icon-button danger-icon" aria-label={`Excluir ${task.title}`} disabled={remove.isPending} onClick={() => { if (window.confirm(`Excluir “${task.title}” do grupo?`)) remove.mutate({ teamId, id: task.id }); }}><Trash2 size={15}/></button>
            </div>
            {detailsTask?.id === task.id && <TeamTaskDetails teamId={teamId} task={task} members={members}/>}
          </article>)}</div>}
    {open && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}><section className="task-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="group-task-dialog-title"><header className="dialog-header"><div><span className="eyebrow">TAREFA COLABORATIVA</span><h2 id="group-task-dialog-title">Nova Tarefa</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setOpen(false)}><X size={18}/></button></header><form onSubmit={event => { event.preventDefault(); create.mutate({ teamId, title: title.trim(), description: description.trim() || null, status: "todo", priority, assigneeId: assigneeId ? Number(assigneeId) : null, dueDate: dueDate ? new Date(dueDate) : null }); }}>
      <label className="field-label">Título<input autoFocus required maxLength={240} placeholder="O que vocês precisam fazer?" value={title} onChange={event => setTitle(event.target.value)}/></label>
      <label className="field-label">Descrição <span className="optional">opcional</span><textarea rows={3} maxLength={10000} placeholder="Adicione contexto para o grupo…" value={description} onChange={event => setDescription(event.target.value)}/></label>
      <div className="form-row"><label className="field-label">Prioridade<select value={priority} onChange={event => setPriority(event.target.value as typeof priority)}><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label><label className="field-label">Responsável<select value={assigneeId} onChange={event => setAssigneeId(event.target.value)}><option value="">Sem responsável</option>{members.map(member => <option key={member.userId} value={member.userId}>{member.name || member.email || "Membro"}</option>)}</select></label></div>
      <label className="field-label"><span className="label-with-icon"><CalendarDays size={14}/> Data e hora de vencimento</span><input type="datetime-local" value={dueDate} onChange={event => setDueDate(event.target.value)}/></label>
      <footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setOpen(false)}>Cancelar</button><button className="button-primary" disabled={!title.trim() || create.isPending}>{create.isPending ? "Criando…" : "Criar tarefa"}</button></div></footer>
    </form></section></div>}
    {commentsTask && <TeamTaskCommentsPanel teamId={teamId} task={commentsTask} onClose={() => setCommentsTask(null)}/>}
  </section>;
}

function GroupFeedPanel({ teamId }: { teamId: number }) {
  const utils = trpc.useUtils();
  const query = trpc.team.feed.list.useQuery({ teamId }, { retry: false });
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const refresh = async () => {
    await Promise.all([utils.team.feed.list.invalidate({ teamId }), utils.team.polls.list.invalidate({ teamId })]);
  };
  const post = trpc.team.feed.post.useMutation({ onSuccess: async () => { await refresh(); }, onError: error => toast.error(error.message) });
  const createUpload = trpc.team.attachments.createUploadUrl.useMutation();
  const confirmUpload = trpc.team.attachments.confirm.useMutation();
  const publishMessage = async () => {
    const created = await post.mutateAsync({ teamId, content: message.trim() });
    if (file) {
      setUploading(true);
      try {
        const reservation = await createUpload.mutateAsync({ teamId, feedId: created.id, fileName: file.name, fileType: file.type || "application/octet-stream", sizeBytes: file.size });
        const response = await fetch(reservation.signedUrl, { method: "PUT", headers: { "Content-Type": reservation.mimeType, "x-upsert": "false" }, body: file });
        if (!response.ok) throw new Error("O armazenamento recusou o arquivo.");
        await confirmUpload.mutateAsync({ id: reservation.id });
      } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível anexar o arquivo."); }
      finally { setUploading(false); }
    }
    await refresh(); setMessage(""); setFile(null); toast.success("Recado publicado no mural.");
  };
  const createPoll = trpc.team.polls.create.useMutation({ onSuccess: async () => { await refresh(); setQuestion(""); setOptions(["", ""]); setPollOpen(false); toast.success("Enquete publicada no mural."); }, onError: error => toast.error(error.message) });

  return <section className="team-feed-panel" role="tabpanel" aria-label="Mural do grupo">
    <div className="group-section-heading"><div><h2>Mural do grupo</h2><p>Recados, ideias e decisões compartilhadas.</p></div><button type="button" className="button-secondary" onClick={() => setPollOpen(open => !open)}><Vote size={15}/>{pollOpen ? "Fechar enquete" : "Criar enquete"}</button></div>
    <form className="team-post-composer" onSubmit={event => { event.preventDefault(); void publishMessage(); }}>
      <label className="sr-only" htmlFor="team-feed-message">Escreva um recado</label>
      <textarea id="team-feed-message" rows={3} maxLength={5000} placeholder="Compartilhe um recado com o grupo…" value={message} onChange={event => setMessage(event.target.value)}/>
      <div className="team-composer-footer"><span>{message.length}/5000 {file && <small className="team-selected-file">{file.name}</small>}</span><div className="team-composer-actions"><label className="button-secondary team-file-picker" title="Anexar arquivo"><Paperclip size={15}/><span>Anexar</span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" onChange={event => setFile(event.currentTarget.files?.[0] ?? null)}/></label><button className="button-primary" disabled={!message.trim() || post.isPending || uploading}><Send size={14}/>{uploading ? "Enviando anexo…" : post.isPending ? "Publicando…" : "Publicar recado"}</button></div></div>
    </form>

    {pollOpen && <form className="team-poll-composer" onSubmit={event => { event.preventDefault(); createPoll.mutate({ teamId, question: question.trim(), options: options.map(value => value.trim()) }); }}>
      <div className="team-poll-composer-heading"><div><span className="eyebrow">DECIDAM JUNTOS</span><h3>Nova enquete</h3></div><span className="team-poll-composer-icon"><Vote size={17}/></span></div>
      <label className="field-label">Pergunta<textarea rows={2} maxLength={500} placeholder="O que vocês querem decidir?" value={question} onChange={event => setQuestion(event.target.value)}/></label>
      <div className="team-poll-option-editor">{options.map((option, index) => <div className="team-poll-option-input" key={index}><label className="sr-only" htmlFor={`poll-option-${index}`}>Opção {index + 1}</label><input id={`poll-option-${index}`} maxLength={200} placeholder={`Opção ${index + 1}`} value={option} onChange={event => setOptions(current => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))}/>{options.length > 2 && <button type="button" className="icon-button" aria-label={`Remover opção ${index + 1}`} onClick={() => setOptions(current => current.filter((_, itemIndex) => itemIndex !== index))}><X size={14}/></button>}</div>)}</div>
      {options.length < 10 && <button type="button" className="team-add-poll-option" onClick={() => setOptions(current => [...current, ""])}><Plus size={13}/> Adicionar opção</button>}
      <div className="team-composer-footer"><span>2 a 10 opções diferentes</span><button className="button-primary" disabled={!question.trim() || options.length < 2 || options.some(option => !option.trim()) || createPoll.isPending}>{createPoll.isPending ? "Criando…" : "Publicar enquete"}</button></div>
    </form>}

    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando mural…</div>
      : query.isError ? <div className="group-inline-error" role="alert">{query.error.message} <button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
        : query.data?.length ? <div className="team-feed-list">{query.data.map(postItem => <article className="team-feed-post" key={postItem.id}>
          <div className="team-feed-avatar">{(postItem.authorName?.trim() || postItem.authorEmail || "?").slice(0, 1).toLocaleUpperCase("pt-BR")}</div>
          <div className="team-feed-post-body"><header><div><b>{postItem.authorName?.trim() || postItem.authorEmail || "Membro do grupo"}</b><small>{postItem.type === "poll" ? "publicou uma enquete" : "compartilhou um recado"}</small></div><time dateTime={new Date(postItem.createdAt).toISOString()}>{new Date(postItem.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "")}</time></header>
            {postItem.type === "poll" && postItem.poll ? <PollCard teamId={teamId} poll={postItem.poll} compact/> : <><p className="team-feed-content">{postItem.content}</p><TeamPostAttachments teamId={teamId} feedId={postItem.id}/></>}
          </div>
        </article>)}</div>
          : <div className="team-feed-empty"><span className="group-placeholder-icon"><MessageSquareText size={20}/></span><h3>O mural começa com vocês</h3><p>Publique o primeiro recado ou abra uma enquete para decidir algo juntos.</p></div>}
  </section>;
}

function GroupPollsPanel({ teamId }: { teamId: number }) {
  const query = trpc.team.polls.list.useQuery({ teamId }, { retry: false });
  return <section className="team-polls-panel" role="tabpanel" aria-label="Enquetes do grupo">
    <div className="group-section-heading"><div><h2>Enquetes</h2><p>Veja as decisões em andamento e os resultados do grupo.</p></div><span className="group-member-count">{query.data?.length ?? 0}</span></div>
    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando enquetes…</div>
      : query.isError ? <div className="group-inline-error" role="alert">{query.error.message} <button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
        : query.data?.length ? <div className="team-polls-list">{query.data.map(poll => <PollCard key={poll.id} teamId={teamId} poll={poll}/>)}</div>
          : <div className="team-feed-empty"><span className="group-placeholder-icon"><Vote size={20}/></span><h3>Nenhuma enquete ainda</h3><p>Abra o Mural para criar a primeira enquete do grupo.</p></div>}
  </section>;
}

function GroupActivityPanel({ teamId }: { teamId: number }) {
  const query = trpc.team.activity.list.useQuery({ teamId }, { retry: false });
  const summaries: Record<string, string> = { task_created: "criou a tarefa", task_completed: "concluiu a tarefa", member_joined: "entrou no grupo", poll_created: "criou uma enquete", message_posted: "publicou um recado", task_assigned: "atribuiu uma tarefa", subtask_created: "adicionou uma subtarefa", subtask_completed: "concluiu uma subtarefa", subtask_assigned: "atribuiu uma subtarefa" };
  return <section className="team-activity-panel" role="tabpanel" aria-label="Atividades do grupo"><div className="group-section-heading"><div><h2>Atividades</h2><p>Um histórico compartilhado do que aconteceu no grupo.</p></div><Activity size={19}/></div>
    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando atividades…</div>
      : query.isError ? <div className="group-inline-error" role="alert">{query.error.message}<button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
        : query.data?.length ? <ol className="team-activity-list">{query.data.map(item => { const who = item.userName?.trim() || item.userEmail || "Um membro"; const subject = item.details.title ?? item.details.question ?? item.details.taskTitle ?? item.details.content ?? ""; return <li key={item.id}><span className="team-activity-icon"><Clock3 size={15}/></span><div><p><b>{who}</b> {summaries[item.action] ?? "atualizou o grupo"}{subject && <>: <strong>{String(subject)}</strong></>}</p><time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" })}</time></div></li>; })}</ol>
          : <div className="team-feed-empty"><Activity size={20}/><h3>Ainda não há atividades</h3><p>As ações do grupo aparecerão aqui.</p></div>}
  </section>;
}

function TeamPostAttachments({ teamId, feedId }: { teamId: number; feedId: number }) {
  const query = trpc.team.attachments.list.useQuery({ teamId, feedId }, { retry: false });
  if (!query.data?.length) return null;
  return <div className="team-post-attachments" aria-label="Arquivos anexados">{query.data.map(file => file.fileType.startsWith("image/")
    ? <a key={file.id} className="team-post-image" href={file.signedUrl} target="_blank" rel="noreferrer"><img src={file.signedUrl} alt={file.fileName}/><span>{file.fileName}</span></a>
    : <a key={file.id} className="team-post-file" href={file.signedUrl} target="_blank" rel="noreferrer" download><FileText size={15}/>{file.fileName}<Download size={13}/></a>)}</div>;
}

function PollCard({ teamId, poll, compact = false }: { teamId: number; poll: TeamPoll; compact?: boolean }) {
  const utils = trpc.useUtils();
  const vote = trpc.team.polls.vote.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.team.polls.list.invalidate({ teamId }), utils.team.feed.list.invalidate({ teamId })]);
      toast.success("Seu voto foi registrado.");
    },
    onError: error => toast.error(error.message),
  });
  const totalVotes = poll.options.reduce((sum, option) => sum + option.votesCount, 0);
  const hasVoted = poll.userVoteOptionId !== null;
  return <section className={`team-poll-card ${compact ? "compact" : ""}`} aria-label={`Enquete: ${poll.question}`}>
    <header className="team-poll-card-header"><div><span className="team-poll-kicker"><Vote size={12}/> ENQUETE</span><h3>{poll.question}</h3></div><span className="team-poll-total">{totalVotes} {totalVotes === 1 ? "voto" : "votos"}</span></header>
    <div className="team-poll-options">{poll.options.map(option => {
      const percentage = totalVotes ? Math.round(option.votesCount * 100 / totalVotes) : 0;
      const selected = poll.userVoteOptionId === option.id;
      return <button type="button" key={option.id} className={`team-poll-option-result ${selected ? "selected" : ""}`} disabled={hasVoted || vote.isPending} aria-label={hasVoted ? `${option.text}: ${option.votesCount} votos, ${percentage}%` : `Votar em ${option.text}`} onClick={() => vote.mutate({ teamId, pollId: poll.id, optionId: option.id })}>
        <span className="team-poll-option-label"><span>{option.text}{selected && <b> · Seu voto</b>}</span><strong>{option.votesCount} <small>({percentage}%)</small></strong></span>
        <span className="team-poll-progress" aria-hidden="true"><i style={{ width: `${percentage}%` }}/></span>
      </button>;
    })}</div>
    <footer className="team-poll-card-footer"><span>{poll.createdByName?.trim() || poll.createdByEmail || "Membro"}</span>{hasVoted ? <b>Você já votou</b> : <span>Escolha uma opção para votar</span>}</footer>
  </section>;
}

function TeamTaskDetails({ teamId, task, members }: { teamId: number; task: TeamTask; members: Member[] }) {
  const utils = trpc.useUtils();
  const query = trpc.team.subtasks.list.useQuery({ teamId, taskId: task.id }, { retry: false });
  const attachments = trpc.team.attachments.list.useQuery({ teamId, taskId: task.id }, { retry: false });
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = async () => { await Promise.all([utils.team.subtasks.list.invalidate({ teamId, taskId: task.id }), utils.team.attachments.list.invalidate({ teamId, taskId: task.id })]); };
  const createSubtask = trpc.team.subtasks.create.useMutation({ onSuccess: async () => { await utils.team.subtasks.list.invalidate({ teamId, taskId: task.id }); setTitle(""); setAssigneeId(""); }, onError: error => toast.error(error.message) });
  const updateSubtask = trpc.team.subtasks.update.useMutation({ onSuccess: () => void utils.team.subtasks.list.invalidate({ teamId, taskId: task.id }), onError: error => toast.error(error.message) });
  const deleteSubtask = trpc.team.subtasks.delete.useMutation({ onSuccess: () => void utils.team.subtasks.list.invalidate({ teamId, taskId: task.id }), onError: error => toast.error(error.message) });
  const createUpload = trpc.team.attachments.createUploadUrl.useMutation();
  const confirmUpload = trpc.team.attachments.confirm.useMutation();
  const removeAttachment = trpc.team.attachments.delete.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const uploadFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const reservation = await createUpload.mutateAsync({ teamId, taskId: task.id, fileName: file.name, fileType: file.type || "application/octet-stream", sizeBytes: file.size });
      const response = await fetch(reservation.signedUrl, { method: "PUT", headers: { "Content-Type": reservation.mimeType, "x-upsert": "false" }, body: file });
      if (!response.ok) throw new Error("O armazenamento recusou o arquivo.");
      await confirmUpload.mutateAsync({ id: reservation.id });
      await refresh(); toast.success("Anexo adicionado à tarefa.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível enviar o anexo."); }
    finally { setBusy(false); }
  };
  return <div className="team-task-details">
    <section aria-label="Subtarefas"><h4>Subtarefas</h4><form className="team-subtask-form" onSubmit={event => { event.preventDefault(); createSubtask.mutate({ teamId, taskId: task.id, title: title.trim(), assigneeId: assigneeId ? Number(assigneeId) : null }); }}>
      <input aria-label="Título da subtarefa" maxLength={240} placeholder="Adicionar uma subtarefa…" value={title} onChange={event => setTitle(event.target.value)}/>
      <select aria-label="Responsável pela subtarefa" value={assigneeId} onChange={event => setAssigneeId(event.target.value)}><option value="">Sem responsável</option>{members.map(member => <option key={member.userId} value={member.userId}>{member.name || member.email || "Membro"}</option>)}</select>
      <button className="button-secondary" disabled={!title.trim() || createSubtask.isPending}><Plus size={14}/> Adicionar</button>
    </form>
    {query.data?.length ? <ul className="team-subtask-list">{query.data.map(item => <li key={item.id}><label><input type="checkbox" checked={item.isCompleted} onChange={event => updateSubtask.mutate({ teamId, id: item.id, isCompleted: event.target.checked })}/><span className={item.isCompleted ? "completed" : ""}>{item.title}</span></label><select aria-label={`Responsável por ${item.title}`} value={item.assigneeId ?? ""} onChange={event => updateSubtask.mutate({ teamId, id: item.id, assigneeId: event.target.value ? Number(event.target.value) : null })}><option value="">Sem responsável</option>{members.map(member => <option key={member.userId} value={member.userId}>{member.name || member.email || "Membro"}</option>)}</select><button type="button" className="icon-button danger-icon" aria-label={`Excluir ${item.title}`} onClick={() => deleteSubtask.mutate({ teamId, id: item.id })}><Trash2 size={14}/></button></li>)}</ul> : <p className="team-detail-empty">Nenhuma subtarefa adicionada.</p>}</section>
    <section aria-label="Anexos da tarefa"><div className="team-attachment-heading"><h4>Anexos</h4><label className="button-secondary team-file-picker"><Paperclip size={14}/>{busy ? "Enviando…" : "Anexar arquivo"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" disabled={busy} onChange={event => { void uploadFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}/></label></div>
      {attachments.data?.length ? <div className="team-attachment-list">{attachments.data.map(file => <div className="team-attachment-item" key={file.id}>{file.fileType.startsWith("image/") ? <a href={file.signedUrl} target="_blank" rel="noreferrer"><img src={file.signedUrl} alt={file.fileName}/></a> : <FileText size={18}/>}<a href={file.signedUrl} target="_blank" rel="noreferrer" download>{file.fileName}<Download size={13}/></a><button type="button" className="icon-button danger-icon" aria-label={`Remover ${file.fileName}`} onClick={() => removeAttachment.mutate({ id: file.id })}><Trash2 size={14}/></button></div>)}</div> : <p className="team-detail-empty">Nenhum anexo nesta tarefa.</p>}</section>
  </div>;
}

function TeamTaskCommentsPanel({ teamId, task, onClose }: { teamId: number; task: TeamTask; onClose: () => void }) {
  const utils = trpc.useUtils();
  const query = trpc.team.tasks.comments.list.useQuery({ teamId, taskId: task.id }, { retry: false });
  const [content, setContent] = useState("");
  const add = trpc.team.tasks.comments.add.useMutation({
    onSuccess: async () => { await utils.team.tasks.comments.list.invalidate({ teamId, taskId: task.id }); setContent(""); toast.success("Comentário adicionado."); },
    onError: error => toast.error(error.message),
  });
  return <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-dialog team-comments-dialog" role="dialog" aria-modal="true" aria-labelledby="team-comments-title">
      <header className="dialog-header"><div><span className="eyebrow">CONVERSA DA TAREFA</span><h2 id="team-comments-title">Comentários</h2><p className="team-comments-task-title">{task.title}</p></div><button type="button" className="icon-button" aria-label="Fechar comentários" onClick={onClose}><X size={18}/></button></header>
      <div className="team-comment-list" aria-live="polite">
        {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={16}/>Carregando comentários…</div>
          : query.isError ? <div className="group-inline-error" role="alert">{query.error.message} <button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
            : query.data?.length ? query.data.map(comment => <article className="team-comment" key={comment.id}><span className="team-comment-avatar">{(comment.authorName?.trim() || comment.authorEmail || "?").slice(0, 1).toLocaleUpperCase("pt-BR")}</span><div><header><b>{comment.authorName?.trim() || comment.authorEmail || "Membro"}</b><time dateTime={new Date(comment.createdAt).toISOString()}>{new Date(comment.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "")}</time></header><p>{comment.content}</p></div></article>)
              : <div className="team-comments-empty"><MessageCircle size={20}/><p>Sem comentários ainda. Comece a conversa sobre esta tarefa.</p></div>}
      </div>
      <form className="team-comment-composer" onSubmit={event => { event.preventDefault(); add.mutate({ teamId, taskId: task.id, content: content.trim() }); }}>
        <label className="sr-only" htmlFor="team-task-comment">Escreva um comentário</label><textarea id="team-task-comment" rows={3} maxLength={3000} placeholder="Escreva um comentário…" value={content} onChange={event => setContent(event.target.value)}/>
        <button className="button-primary" disabled={!content.trim() || add.isPending}><Send size={14}/>{add.isPending ? "Enviando…" : "Enviar comentário"}</button>
      </form>
    </section>
  </div>;
}

function MemberRow({ member, canRemove, onRemove, removing }: {
  member: Member;
  canRemove: boolean;
  onRemove: () => void;
  removing: boolean;
}) {
  const RoleIcon = member.role === "owner" ? Crown : member.role === "admin" ? Shield : UsersRound;
  const displayName = member.name?.trim() || member.email || "Usuário";
  return <article className="group-member-row"><div className="group-member-avatar">{displayName.slice(0, 1).toLocaleUpperCase("pt-BR")}</div><div className="group-member-info"><b>{displayName}</b><small>{member.email || "E-mail não informado"}</small></div><span className={`group-role-tag group-role-${member.role}`}><RoleIcon size={12}/>{roleLabel[member.role]}</span>{canRemove && <button type="button" className="icon-button danger-icon group-remove-member" aria-label={`Remover ${displayName} do grupo`} onClick={onRemove} disabled={removing}>{removing ? <LoaderCircle className="spin-icon" size={15}/> : <Trash2 size={15}/>}</button>}</article>;
}

function formatElapsed(startedAt: Date | string, now = Date.now()) {
  const start = startedAt instanceof Date ? startedAt.getTime() : Date.parse(startedAt);
  const seconds = Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function GroupProductivityDashboard({ teamId }: { teamId: number }) {
  const query = trpc.team.tasks.list.useQuery({ teamId }, { retry: false });
  const tasks = query.data ?? [];
  const chartData = [
    { name: "A fazer", status: "todo", total: tasks.filter(task => task.status === "todo").length, color: "#8b83cf" },
    { name: "Em andamento", status: "in_progress", total: tasks.filter(task => task.status === "in_progress").length, color: "#e6a23c" },
    { name: "Concluídas", status: "done", total: tasks.filter(task => task.status === "done").length, color: "#47a889" },
  ];
  return <section className="group-extension-panel productivity-panel" role="tabpanel" aria-label="Dashboard de produtividade">
    <div className="group-section-heading"><div><h2>Produtividade do grupo</h2><p>Distribuição das tarefas por status, atualizada com as tarefas compartilhadas.</p></div><BarChart3 size={20}/></div>
    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando indicadores…</div>
      : query.isError ? <div className="group-inline-error" role="alert">{query.error.message} <button className="button-quiet" onClick={() => void query.refetch()}>Tentar novamente</button></div>
        : <><div className="productivity-summary">{chartData.map(item => <article className={`productivity-stat status-${item.status}`} key={item.status}><span>{item.name}</span><strong>{item.total}</strong></article>)}<article className="productivity-stat productivity-total"><span>Total</span><strong>{tasks.length}</strong></article></div>
          {tasks.length ? <div className="productivity-chart" role="img" aria-label="Gráfico de tarefas por status"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 12, right: 16, left: -18, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name" tick={{ fontSize: 11 }}/><YAxis allowDecimals={false} tick={{ fontSize: 10 }}/><Tooltip formatter={(value: number) => [value, "Tarefas"]}/><Bar dataKey="total" name="Tarefas" radius={[6, 6, 0, 0]}>{chartData.map(item => <Cell key={item.status} fill={item.color}/>)}</Bar></BarChart></ResponsiveContainer></div>
            : <div className="team-feed-empty"><BarChart3 size={20}/><h3>Sem tarefas para analisar</h3><p>Quando o grupo criar tarefas, a distribuição por status aparecerá aqui.</p></div>}</>}
  </section>;
}

function GroupTimeTrackingPanel({ teamId }: { teamId: number }) {
  const utils = trpc.useUtils();
  const query = trpc.team.timeTracking.state.useQuery({ teamId }, { retry: false, refetchInterval: 15_000 });
  const tasksQuery = trpc.team.tasks.list.useQuery({ teamId }, { retry: false });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!query.data?.active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [query.data?.active?.id]);
  const refresh = async () => { await utils.team.timeTracking.state.invalidate({ teamId }); };
  const start = trpc.team.timeTracking.start.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const pause = trpc.team.timeTracking.pause.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const activeTask = tasksQuery.data?.find(task => task.id === query.data?.active?.taskId);
  return <section className="group-extension-panel time-tracking-panel" role="tabpanel" aria-label="Controle de tempo">
    <div className="group-section-heading"><div><h2>Controle de tempo</h2><p>Acompanhe o tempo registrado por você nas tarefas deste grupo.</p></div><Timer size={20}/></div>
    {query.isLoading || tasksQuery.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando sessões…</div>
      : query.isError || tasksQuery.isError ? <div className="group-inline-error" role="alert">{query.error?.message ?? tasksQuery.error?.message} <button className="button-quiet" onClick={() => { void query.refetch(); void tasksQuery.refetch(); }}>Tentar novamente</button></div>
        : <><article className={`timer-current ${query.data?.active ? "is-running" : ""}`}><div className="timer-current-icon"><Timer size={21}/></div><div className="timer-current-copy"><span>{query.data?.active ? "CRONÔMETRO EM ANDAMENTO" : "NENHUM CRONÔMETRO ATIVO"}</span><strong>{activeTask?.title ?? (query.data?.active ? "Tarefa do grupo" : "Pronto para começar")}</strong>{query.data?.active && <time>{formatElapsed(query.data.active.startedAt, now)}</time>}</div>
            {query.data?.active ? <button type="button" className="button-secondary timer-control" disabled={pause.isPending} onClick={() => pause.mutate({ teamId })}><Pause size={16}/>{pause.isPending ? "Pausando…" : "Pausar"}</button>
              : <label className="timer-start-control"><span className="sr-only">Escolher tarefa para iniciar</span><select aria-label="Tarefa para iniciar o cronômetro" value="" onChange={event => { const taskId = Number(event.target.value); if (taskId) start.mutate({ teamId, taskId }); }} disabled={start.isPending || !tasksQuery.data?.length}><option value="">{start.isPending ? "Iniciando…" : "Escolha uma tarefa"}</option>{tasksQuery.data?.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select><Play size={15}/></label>}</article>
          <div className="timer-history-heading"><h3>Sessões recentes</h3><span>{query.data?.recent.length ?? 0}</span></div>
          {query.data?.recent.length ? <div className="timer-history-list">{query.data.recent.map(session => { const startDate = new Date(session.startedAt); const endDate = session.endedAt ? new Date(session.endedAt) : new Date(now); const duration = Math.max(0, Math.floor((endDate.getTime() - startDate.getTime()) / 1000)); return <article className="timer-history-row" key={session.id}><span className={`timer-history-dot ${session.endedAt ? "paused" : "running"}`}/><div><strong>{session.taskTitle}</strong><time dateTime={startDate.toISOString()}>{Number.isNaN(startDate.getTime()) ? "Data indisponível" : startDate.toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" })}</time></div><b>{formatElapsed(new Date(startDate.getTime() - duration * 1000), new Date(startDate.getTime()).getTime() + duration * 1000)}</b></article>; })}</div>
            : <div className="team-feed-empty"><Clock3 size={20}/><h3>Nenhuma sessão registrada</h3><p>Inicie o cronômetro em uma tarefa para registrar sua primeira sessão.</p></div>}</>}
  </section>;
}

function GroupExtensionsPanel({ canManage, installedIds, busy, onInstall, onUninstall }: {
  canManage: boolean; installedIds: TeamExtensionId[]; busy: boolean;
  onInstall: (extensionId: TeamExtensionId) => void; onUninstall: (extensionId: TeamExtensionId) => void;
}) {
  return <section className="group-extension-panel" role="tabpanel" aria-label="Extensões do grupo"><div className="group-section-heading"><div><h2>Extensões do grupo</h2><p>Ative recursos adicionais para organizar melhor o trabalho em conjunto.</p></div><Puzzle size={20}/></div>
    {!canManage && <p className="extension-permission-note"><Shield size={15}/>Somente o dono ou um admin pode ativar ou remover extensões. Você ainda pode usar as extensões já ativadas.</p>}
    <div className="extension-catalog">{(Object.keys(TEAM_EXTENSION_CATALOG) as TeamExtensionId[]).map(id => { const item = TEAM_EXTENSION_CATALOG[id]; const installed = installedIds.includes(id); const Icon = id === "productivity-dashboard" ? BarChart3 : id === "time-tracking" ? Timer : id === "pdf-reports" ? FileText : id === "custom-kanban" ? LayoutDashboard : id === "team-calendar" ? CalendarDays : id === "urgent-webhooks" ? Webhook : Link2; return <article className={`extension-card ${installed ? "installed" : ""}`} key={id}><span className="extension-card-icon"><Icon size={19}/></span><div className="extension-card-copy"><h3>{item.title}</h3><p>{item.description}</p>{installed && <span className="extension-installed"><Check size={13}/>Ativada neste grupo</span>}</div><button type="button" className={installed ? "button-secondary" : "button-primary"} disabled={!canManage || busy} onClick={() => installed ? onUninstall(id) : onInstall(id)}>{installed ? "Remover" : "Ativar"}</button></article>; })}</div>
  </section>;
}

function GroupTeamCalendar({ teamId }: { teamId: number }) {
  const query = trpc.team.tasks.list.useQuery({ teamId }, { retry: false });
  const dated = (query.data ?? []).filter(task => task.dueDate).sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());
  const dateLabel = (value: Date) => value.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return <section className="group-extension-panel" role="tabpanel" aria-label="Calendário da equipa"><div className="group-section-heading"><div><h2>Calendário da equipa</h2><p>Tarefas do grupo organizadas pelas respetivas datas de vencimento.</p></div><CalendarDays size={20}/></div>
    {query.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>A carregar calendário…</div> : query.isError ? <div className="group-inline-error" role="alert">{query.error.message}</div> : dated.length ? <div className="team-calendar-list">{dated.map(task => <article key={task.id} className="team-calendar-item"><div className="team-calendar-date"><b>{new Date(task.dueDate!).getDate()}</b><span>{new Date(task.dueDate!).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}</span></div><div><time>{dateLabel(new Date(task.dueDate!))}</time><h3>{task.title}</h3><small>{task.assigneeName || task.assigneeEmail || "Sem responsável"}</small></div><span className={`group-priority-badge ${task.priority}`}>{task.priority === "urgent" ? "Urgente" : task.priority === "high" ? "Alta" : task.priority === "medium" ? "Média" : "Baixa"}</span></article>)}</div> : <div className="team-feed-empty"><CalendarDays size={20}/><h3>Sem tarefas com vencimento</h3><p>As tarefas com data aparecerão aqui.</p></div>}
  </section>;
}

function GroupWebhookPanel({ teamId, canManage }: { teamId: number; canManage: boolean }) {
  const utils = trpc.useUtils();
  const status = trpc.team.urgentWebhook.status.useQuery({ teamId }, { retry: false });
  const [url, setUrl] = useState("");
  const save = trpc.team.urgentWebhook.configure.useMutation({ onSuccess: async result => { await utils.team.urgentWebhook.status.invalidate({ teamId }); setUrl(""); toast.success(result.configured ? "Webhook seguro guardado." : "Webhook removido."); }, onError: error => toast.error(error.message) });
  return <section className="group-extension-panel" role="tabpanel" aria-label="Alertas webhook"><div className="group-section-heading"><div><h2>Alertas para tarefas urgentes</h2><p>Notifique um canal do Slack ou Discord quando uma tarefa ficar urgente.</p></div><Webhook size={20}/></div>
    {status.isLoading ? <div className="groups-loading"><LoaderCircle size={17}/>A carregar configuração…</div> : status.isError ? <div className="group-inline-error" role="alert">{status.error.message}</div> : <><p className="webhook-state"><span className={status.data?.configured ? "connected" : ""}/>{status.data?.configured ? "Webhook configurado (endereço protegido)" : "Nenhum webhook configurado"}</p>{canManage ? <form className="team-webhook-form" onSubmit={event => { event.preventDefault(); save.mutate({ teamId, url: url.trim() || null }); }}><label className="field-label">URL de webhook do Slack ou Discord<input type="url" maxLength={2048} placeholder="https://hooks.slack.com/services/…" value={url} onChange={event => setUrl(event.target.value)}/></label><div><small>A URL é guardada cifrada e nunca é apresentada novamente.</small><div className="dialog-actions"><button type="button" className="button-secondary" disabled={!status.data?.configured || save.isPending} onClick={() => save.mutate({ teamId, url: null })}><Unlink size={14}/> Remover</button><button className="button-primary" disabled={!url.trim() || save.isPending}><Webhook size={14}/> Guardar webhook</button></div></div></form> : <p className="extension-permission-note"><Shield size={15}/>Só o dono do grupo pode alterar esta configuração.</p>}</>}
  </section>;
}

function TeamJiraBrowserLogin({ teamId, jiraUrl }: { teamId: number; jiraUrl: string }) {
  const [siteUrl, setSiteUrl] = useState(jiraUrl);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [handledSessionId, setHandledSessionId] = useState<string | null>(null);
  const [rows, setRows] = useState<Array<{ issueKey: string; summary: string; status: string; reporter: string; createdAt: string }>>([]);
  const start = trpc.team.jira.startBrowserLogin.useMutation({
    onSuccess: result => { setSessionId(result.sessionId); setHandledSessionId(null); setRows([]); },
    onError: error => toast.error(error.message),
  });
  const status = trpc.team.jira.browserLoginStatus.useQuery({ teamId, sessionId: sessionId ?? "00000000-0000-0000-0000-000000000000" }, {
    enabled: Boolean(sessionId),
    retry: false,
    refetchInterval: query => ["complete", "failed", "expired"].includes(query.state.data?.status ?? "") ? false : 1200,
  });
  const remoteScreen = trpc.team.jira.browserLoginScreen.useQuery({ teamId, sessionId: sessionId ?? "00000000-0000-0000-0000-000000000000" }, {
    enabled: Boolean(sessionId && status.data?.status === "awaiting_login"),
    retry: false,
    refetchInterval: REMOTE_SCREEN_REFRESH_MS,
  });
  const interact = trpc.team.jira.browserLoginInteract.useMutation({ onError: error => toast.error(error.message) });
  const interactionQueue = useRef<Promise<unknown>>(Promise.resolve());
  const latestSessionId = useRef<string | null>(sessionId);
  latestSessionId.current = sessionId;
  const interactRef = useRef(interact);
  interactRef.current = interact;
  const queueInteraction = (action: { type: "click"; x: number; y: number } | { type: "key"; key: string } | { type: "text"; text: string } | { type: "scroll"; deltaX: number; deltaY: number }) => {
    const activeSessionId = latestSessionId.current;
    if (!activeSessionId) return;
    interactionQueue.current = interactionQueue.current.catch(() => undefined).then(() => interactRef.current.mutateAsync({ teamId, sessionId: activeSessionId, action }));
  };
  const textBatcher = useRef<ReturnType<typeof createRemoteBrowserTextBatcher> | null>(null);
  if (!textBatcher.current) textBatcher.current = createRemoteBrowserTextBatcher(text => queueInteraction({ type: "text", text }));
  const flushTypedText = () => textBatcher.current?.flush();
  const queueTypedText = (text: string) => textBatcher.current?.append(text);
  useEffect(() => () => flushTypedText(), []);
  const finish = trpc.team.jira.finishBrowserLogin.useMutation({
    onSuccess: async result => {
      if (!result.complete) toast.error(result.message);
      if (sessionId) await Promise.all([
        status.refetch(),
        remoteScreen.refetch(),
      ]);
    },
    onError: error => toast.error(error.message),
  });

  useEffect(() => {
    const result = status.data;
    if (!sessionId || !result || handledSessionId === sessionId) return;
    if (result.status === "complete") {
      setRows(result.requests ?? []);
      setHandledSessionId(sessionId);
      toast.success(`${result.requests?.length ?? 0} chamado(s) lido(s) na sessão temporária do navegador.`);
    } else if (result.status === "failed" || result.status === "expired") {
      setHandledSessionId(sessionId);
      toast.error(result.errorMessage ?? "A sessão Jira terminou. Inicie novamente.");
    }
  }, [handledSessionId, sessionId, status.data]);

  return <div className="team-jira-connect jira-browser-login">
    <p>Se o login automático falhar, clique aqui para abrir o navegador e fazer o login manualmente (Google/MFA). Após concluir, a sessão será salva. A API Token/OAuth continua disponível como método recomendado e as credenciais não são recolhidas por este formulário.</p>
    {!jiraUrl.trim() && <label className="field-label">URL do site Jira Cloud<input type="url" required maxLength={512} placeholder="https://sua-empresa.atlassian.net" value={siteUrl} onChange={event => setSiteUrl(event.target.value)}/></label>}
    {!sessionId && <button type="button" className="button-primary" disabled={start.isPending || !siteUrl.trim()} onClick={() => start.mutate({ teamId, jiraUrl: siteUrl.trim() })}>
      <Link2 size={15}/>{start.isPending ? "A abrir navegador seguro…" : "Abrir navegador de login"}
    </button>}
    {sessionId && status.data?.status === "awaiting_login" && <section className="jira-remote-browser" aria-label="Janela remota de autenticação Atlassian">
      <p>Use a janela abaixo para escolher o provedor e concluir o MFA. Clique na imagem para a focar; as teclas serão enviadas apenas a esta sessão autenticada.</p>
      {remoteScreen.data?.image ? <img
        className="jira-remote-browser-screen"
        src={`data:image/jpeg;base64,${remoteScreen.data.image}`}
        alt="Janela remota de início de sessão Jira"
        onClick={event => {
          flushTypedText();
          const bounds = event.currentTarget.getBoundingClientRect();
          const sourceWidth = event.currentTarget.naturalWidth || 1024;
          const sourceHeight = event.currentTarget.naturalHeight || 768;
          const x = Math.max(0, Math.min(sourceWidth - 1, Math.round((event.clientX - bounds.left) * sourceWidth / bounds.width)));
          const y = Math.max(0, Math.min(sourceHeight - 1, Math.round((event.clientY - bounds.top) * sourceHeight / bounds.height)));
          event.currentTarget.focus();
          queueInteraction({ type: "click", x, y });
        }}
        onKeyDown={event => {
          if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            queueTypedText(event.key);
          } else if (["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Shift", "Control", "Alt"].includes(event.key)) {
            event.preventDefault();
            flushTypedText();
            queueInteraction({ type: "key", key: event.key });
          }
        }}
        onWheel={event => { flushTypedText(); queueInteraction({ type: "scroll", deltaX: event.deltaX, deltaY: event.deltaY }); }}
        tabIndex={0}
      /> : remoteScreen.isError ? <div className="group-inline-error" role="alert">{remoteScreen.error.message}</div> : <p className="groups-loading"><LoaderCircle size={16} className="spin"/>A preparar a janela de autenticação…</p>}
      <button type="button" className="button-primary" disabled={finish.isPending} onClick={async () => { flushTypedText(); await interactionQueue.current.catch(() => undefined); finish.mutate({ teamId, sessionId }); }}>
        <Check size={15}/>{finish.isPending ? "A confirmar login…" : "Concluir login e guardar sessão"}
      </button>
      <small>A janela expira após 2 minutos. A API Token/OAuth continua disponível como método recomendado.</small>
    </section>}
    {sessionId && status.data?.status === "starting" && <p className="groups-loading" role="status"><LoaderCircle size={16} className="spin"/>A preparar a autenticação segura…</p>}
    {sessionId && status.isError && <div className="group-inline-error" role="alert">{status.error.message}</div>}
    {sessionId && (status.data?.status === "failed" || status.data?.status === "expired") && <div className="group-inline-error" role="alert">{status.data.errorMessage}</div>}
    {rows.length > 0 && <div className="jira-request-table-wrap"><table className="jira-request-table"><thead><tr><th>Referência</th><th>Resumo</th><th>Status</th><th>Solicitante</th><th>Data</th></tr></thead><tbody>{rows.map(row => <tr key={row.issueKey}><td>{row.issueKey}</td><td>{row.summary || "—"}</td><td>{row.status || "—"}</td><td>{row.reporter || "—"}</td><td>{row.createdAt || "—"}</td></tr>)}</tbody></table></div>}
  </div>;
}

function GroupJiraPanel({ teamId, canManage }: { teamId: number; canManage: boolean }) {
  const utils = trpc.useUtils();
  const status = trpc.team.jira.status.useQuery({ teamId }, { retry: false });
  const requests = trpc.team.jira.listRequests.useQuery({ teamId }, { enabled: Boolean(status.data?.connected), retry: false });
  const syncRequests = trpc.team.jira.syncRequests.useMutation({ onSuccess: async result => { await requests.refetch(); toast.success(`${result.synced} chamado(s) atualizado(s); ${result.newReplies} com nova resposta.`); }, onError: error => toast.error(error.message) });
  const tasks = trpc.team.tasks.list.useQuery({ teamId }, { retry: false });
  const [method, setMethod] = useState<"oauth" | "api_token" | "browser">("oauth");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [jiraSiteUrl, setJiraSiteUrl] = useState("");
  const [jiraEmail, setJiraEmail] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [apiTokenType, setApiTokenType] = useState<"classic" | "scoped">("classic");
  const [projectKey, setProjectKey] = useState("");
  const [browserMode, setBrowserMode] = useState(false);
  const connect = trpc.team.jira.connect.useMutation({ onSuccess: result => { setClientSecret(""); window.location.assign(result.url); }, onError: error => toast.error(error.message) });
  const connectWithApiToken = trpc.team.jira.connectWithApiToken.useMutation({ onSuccess: async () => { setApiToken(""); await utils.team.jira.status.invalidate({ teamId }); toast.success("Jira conectado com API Token."); }, onError: error => toast.error(error.message) });
  const disconnect = trpc.team.jira.disconnect.useMutation({ onSuccess: () => void utils.team.jira.status.invalidate({ teamId }), onError: error => toast.error(error.message) });
  const issues = trpc.team.jira.issues.useQuery({ teamId }, { enabled: Boolean(status.data?.connected), retry: false });
  const issueRows = issues.data?.issues ?? [];
  const siteUrl = status.data?.siteUrl ?? "";
  const importIssue = trpc.team.jira.importIssue.useMutation({ onSuccess: async result => { await Promise.all([utils.team.tasks.list.invalidate({ teamId }), utils.team.jira.issues.invalidate({ teamId })]); toast.success(result.created ? `Issue ${result.link.issueKey} importada como tarefa.` : "Esta issue já está ligada a uma tarefa."); }, onError: error => toast.error(error.message) });
  const createIssue = trpc.team.jira.createIssue.useMutation({ onSuccess: async result => { await utils.team.jira.issues.invalidate({ teamId }); toast.success(result.created ? `Issue ${result.link.issueKey} criada no Jira.` : "A tarefa já está ligada ao Jira."); }, onError: error => toast.error(error.message) });
  return <section className="group-extension-panel" role="tabpanel" aria-label="Integração Jira"><div className="group-section-heading"><div><h2>Jira Cloud</h2><p>Ligue um projeto Atlassian, importe issues e publique tarefas do grupo.</p></div><Link2 size={20}/></div>
    {status.isLoading ? <div className="groups-loading"><LoaderCircle size={17}/>A carregar ligação…</div> : status.isError ? <div className="group-inline-error" role="alert">{status.error.message}</div> : status.data?.connected ? <><div className="jira-connected-card"><span><Check size={16}/></span><div><b>{status.data.siteName || "Jira Cloud ligado"}</b><small>{siteUrl} · {status.data.authMethod === "api_token" ? "API Token" : "OAuth 2.0"}</small></div>{canManage && <button type="button" className="button-secondary" onClick={() => { if (window.confirm("Desligar a integração Jira deste grupo?")) disconnect.mutate({ teamId }); }} disabled={disconnect.isPending}><Unlink size={14}/> Desligar</button>}</div>
      <section className="jira-service-requests"><div className="jira-requests-heading"><h3>Chamados Abertos</h3><button type="button" className="button-secondary" onClick={() => syncRequests.mutate({teamId})} disabled={syncRequests.isPending}><LoaderCircle size={14} className={syncRequests.isPending ? "spin" : ""}/>{syncRequests.isPending ? "Atualizando…" : "Atualizar Chamados"}</button></div>{requests.isLoading ? <div className="groups-loading"><LoaderCircle size={15}/>Carregando chamados…</div> : requests.isError ? <div className="group-inline-error" role="alert">{requests.error.message}</div> : requests.data?.length ? <div className="jira-request-table-wrap"><table className="jira-request-table"><thead><tr><th>Referência</th><th>Resumo</th><th>Status</th><th>Solicitante</th><th>Data</th><th>Prioridade</th><th>Responsável</th></tr></thead><tbody>{requests.data.map(row => <tr key={row.issueId}><td><a href={`${siteUrl}/browse/${encodeURIComponent(row.issueKey)}`} target="_blank" rel="noreferrer">{row.issueKey}</a>{row.hasNewReply && <span className="jira-new-reply">Nova Resposta</span>}</td><td>{row.summary}</td><td>{row.status || "—"}</td><td>{row.reporterName || "—"}</td><td>{row.requestCreatedAt ? new Date(row.requestCreatedAt).toLocaleDateString("pt-BR") : "—"}</td><td>{row.priorityName || "—"}</td><td>{row.assigneeName || "Não atribuído"}</td></tr>)}</tbody></table></div> : <p className="team-detail-empty">Nenhum chamado aberto sincronizado. Use “Atualizar Chamados” para buscar solicitações.</p>}</section>
      <div className="jira-browser-fallback">
        <button type="button" className="button-secondary" aria-expanded={browserMode} onClick={() => setBrowserMode(value => !value)}>Conectar via Navegador (Avançado)</button>
        {browserMode && <TeamJiraBrowserLogin teamId={teamId} jiraUrl={siteUrl}/>}
      </div>
      <section className="jira-issues"><h3>Issues do Jira</h3>{issues.isLoading ? <div className="groups-loading"><LoaderCircle size={16}/>A carregar issues…</div> : issues.isError ? <div className="group-inline-error" role="alert">{issues.error.message}</div> : issueRows.length ? issueRows.map(issue => <article key={issue.id} className="jira-issue-row"><div><a href={`${siteUrl}/browse/${encodeURIComponent(issue.key)}`} target="_blank" rel="noreferrer">{issue.key}</a><b>{issue.summary}</b><small>{issue.status || "Sem estado"}</small></div><button className="button-secondary" disabled={issue.alreadyImported || importIssue.isPending} onClick={() => importIssue.mutate({ teamId, issueKey: issue.key })}>{issue.alreadyImported ? "Importada" : "Importar tarefa"}</button></article>) : <p className="team-detail-empty">Não há issues para apresentar.</p>}</section>
      <section className="jira-publish"><h3>Criar issues a partir das tarefas</h3><label className="field-label">Chave do projeto Jira<input value={projectKey} maxLength={64} placeholder="Ex.: PROJ" onChange={event => setProjectKey(event.target.value.toUpperCase())}/></label>{tasks.data?.map(task => <div className="jira-task-row" key={task.id}><span>{task.title}</span><button type="button" className="button-secondary" disabled={!projectKey.trim() || createIssue.isPending} onClick={() => createIssue.mutate({ teamId, taskId: task.id, projectKey: projectKey.trim() })}>Criar issue</button></div>)}</section>
    </> : canManage ? <><div className="jira-auth-methods flex flex-wrap gap-2" role="group" aria-label="Método de conexão Jira"><button type="button" className={method === "oauth" ? "button-primary min-w-[12rem] flex-1" : "button-secondary min-w-[12rem] flex-1"} aria-pressed={method === "oauth"} onClick={() => setMethod("oauth")}>OAuth 2.0 (Recomendado)</button><button type="button" className={method === "api_token" ? "button-primary min-w-[12rem] flex-1" : "button-secondary min-w-[12rem] flex-1"} aria-pressed={method === "api_token"} onClick={() => setMethod("api_token")}>API Token (contas corporativas)</button><button type="button" className={method === "browser" ? "button-primary min-w-[12rem] flex-1" : "button-secondary min-w-[12rem] flex-1"} aria-pressed={method === "browser"} onClick={() => setMethod("browser")}>Conectar via Navegador (Avançado)</button></div>
      {method === "oauth" ? <form className="team-jira-connect" onSubmit={event => { event.preventDefault(); connect.mutate({ teamId, clientId: clientId.trim(), clientSecret }); }}><p>Conecte via Atlassian OAuth 2.0 (3LO). O segredo é cifrado no servidor e não é devolvido ao navegador.</p><label className="field-label">Client ID<input required maxLength={255} value={clientId} onChange={event => setClientId(event.target.value)}/></label><label className="field-label">Client Secret<input required type="password" maxLength={2048} value={clientSecret} onChange={event => setClientSecret(event.target.value)} autoComplete="new-password"/></label><button className="button-primary" disabled={connect.isPending}><Link2 size={15}/>{connect.isPending ? "A preparar…" : "Conectar com OAuth"}</button><small>Callback OAuth: https://notable-tasks.onrender.com/api/auth/jira/callback</small></form> : method === "api_token" ? <form className="team-jira-connect" onSubmit={event => { event.preventDefault(); connectWithApiToken.mutate({ teamId, siteUrl: jiraSiteUrl.trim(), email: apiTokenType === "classic" ? jiraEmail.trim() : "", apiToken, apiTokenType }); }}><p>Use um API Token para conectar sem aprovação OAuth do administrador do site. O token é validado e cifrado no servidor.</p><label className="field-label">URL do site Jira Cloud<input required type="url" maxLength={512} placeholder="https://sua-empresa.atlassian.net" value={jiraSiteUrl} onChange={event => setJiraSiteUrl(event.target.value)}/></label><label className="field-label">Tipo de API Token<select value={apiTokenType} onChange={event => setApiTokenType(event.target.value as "classic" | "scoped")}><option value="classic">Clássico (recomendado para contas pessoais)</option><option value="scoped">Com Escopo (para contas corporativas)</option></select></label>{apiTokenType === "classic" && <label className="field-label">E-mail da conta Atlassian<input required type="email" maxLength={320} autoComplete="username" placeholder="usuario@empresa.com" value={jiraEmail} onChange={event => setJiraEmail(event.target.value)}/></label>}<label className="field-label">API Token<input required type="password" maxLength={4096} autoComplete="new-password" value={apiToken} onChange={event => { const value = event.target.value; setApiToken(value); if (/^ATATT/i.test(value.trim())) setApiTokenType("scoped"); }}/></label><a href="https://id.atlassian.com/manage/api-tokens" target="_blank" rel="noreferrer">Como gerar meu token?</a><button className="button-primary" disabled={connectWithApiToken.isPending}><Link2 size={15}/>{connectWithApiToken.isPending ? "Validando e conectando…" : "Conectar com API Token"}</button></form> : <TeamJiraBrowserLogin teamId={teamId} jiraUrl={jiraSiteUrl.trim()} />}</> : <p className="extension-permission-note"><Shield size={15}/>Só um owner ou admin pode configurar a ligação Jira.</p>}
  </section>;
}
