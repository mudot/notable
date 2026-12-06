import { useState } from "react";
import { ArrowLeft, Check, ChevronRight, Crown, LoaderCircle, MessageSquareText, Plus, Shield, Trash2, UserPlus, UsersRound, Vote, X } from "lucide-react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import { trpc } from "@/lib/trpc";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type Group = Outputs["team"]["list"][number];
type Member = Outputs["team"]["members"][number];
type GroupTab = "members" | "tasks" | "polls" | "wall";

const roleLabel: Record<Group["role"], string> = { owner: "Dono", admin: "Admin", member: "Membro" };
const tabItems: { id: GroupTab; label: string; icon: typeof UsersRound }[] = [
  { id: "members", label: "Membros", icon: UsersRound },
  { id: "tasks", label: "Tarefas", icon: Check },
  { id: "polls", label: "Enquetes", icon: Vote },
  { id: "wall", label: "Mural", icon: MessageSquareText },
];

export default function GroupsPage({ teamId, onOpenTeam, onBack }: {
  teamId: number | null;
  onOpenTeam: (id: number) => void;
  onBack: () => void;
}) {
  const utils = trpc.useUtils();
  const groupsQuery = trpc.team.list.useQuery(undefined, { retry: false });
  const membersQuery = trpc.team.members.useQuery({ teamId: teamId ?? 0 }, { enabled: teamId !== null, retry: false });
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [activeTab, setActiveTab] = useState<GroupTab>("members");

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

  if (teamId === null) {
    return <>
      <div className="groups-page-heading">
        <div>
          <span className="eyebrow">UM ESPAÇO PARA COMPARTILHAR</span>
          <h1>Grupos</h1>
          <p className="page-subtitle">Crie um grupo para sua equipe, família ou amigos.</p>
        </div>
        <button className="button-primary" onClick={() => setCreateOpen(true)}><Plus size={16}/> Criar Grupo</button>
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
        {canManage && <button className="button-primary" onClick={() => setInviteOpen(true)}><UserPlus size={16}/> Convidar Membro</button>}
      </div>
    </div>

    <div className="group-tabs" role="tablist" aria-label="Seções do grupo">{tabItems.map(tab => { const Icon = tab.icon; return <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} className={`group-tab ${activeTab === tab.id ? "selected" : ""}`} onClick={() => setActiveTab(tab.id)}><Icon size={15}/>{tab.label}{tab.id !== "members" && <span className="group-coming-soon">Em breve</span>}</button>; })}</div>

    {activeTab === "members" ? <section className="group-members-panel" aria-labelledby="group-members-title">
      <div className="group-section-heading"><div><h2 id="group-members-title">Membros</h2><p>As pessoas que fazem parte deste grupo.</p></div><span className="group-member-count">{members.length}</span></div>
      {membersQuery.isLoading ? <div className="groups-loading" role="status"><LoaderCircle size={17}/>Carregando membros…</div>
        : membersQuery.isError ? <div className="group-inline-error" role="alert">{membersQuery.error.message} <button className="button-quiet" onClick={() => void membersQuery.refetch()}>Tentar novamente</button></div>
          : <div className="group-member-list">{members.map(member => <MemberRow key={member.userId} member={member} canRemove={Boolean(canRemoveOthers && member.role !== "owner")} onRemove={() => { const label = member.name || member.email || "este membro"; if (window.confirm(`Remover ${label} deste grupo?`)) removeMember.mutate({ teamId: group.id, userId: member.userId }); }} removing={removeMember.isPending && removeMember.variables?.userId === member.userId}/>)}</div>}
      {group.role !== "owner" && <button className="group-self-leave" onClick={() => { if (window.confirm("Sair deste grupo? Você precisará ser convidado novamente para voltar.")) removeMember.mutate({ teamId: group.id }); }} disabled={removeMember.isPending}>Sair do grupo</button>}
    </section> : <section className="group-placeholder" role="tabpanel"><div className="group-placeholder-icon">{activeTab === "tasks" ? <Check size={21}/> : activeTab === "polls" ? <Vote size={21}/> : <MessageSquareText size={21}/>}</div><span className="eyebrow">PRÓXIMA FASE</span><h2>{activeTab === "tasks" ? "Tarefas compartilhadas" : activeTab === "polls" ? "Enquetes" : "Mural do grupo"}</h2><p>{activeTab === "tasks" ? "Em breve, vocês poderão planejar e acompanhar tarefas juntos." : activeTab === "polls" ? "Em breve, vocês poderão criar enquetes e decidir em conjunto." : "Em breve, vocês poderão compartilhar recados e atualizações."}</p></section>}

    {inviteOpen && canManage && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setInviteOpen(false); }}><section className="task-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="invite-member-title"><header className="dialog-header"><div><span className="eyebrow">{group.role === "owner" ? "DONO DO GRUPO" : "ADMIN DO GRUPO"}</span><h2 id="invite-member-title">Convidar Membro</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setInviteOpen(false)}><X size={18}/></button></header><p className="group-dialog-copy">Adicione uma pessoa que já tem conta no Notable Tasks. Ela entrará como membro.</p><form onSubmit={event => { event.preventDefault(); inviteMember.mutate({ teamId: group.id, email: inviteEmail.trim() }); }}><label className="field-label" htmlFor="group-member-email">E-mail da pessoa<input id="group-member-email" autoFocus required type="email" maxLength={320} placeholder="pessoa@exemplo.com" value={inviteEmail} onChange={event => setInviteEmail(event.target.value)}/></label><footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-quiet" onClick={() => setInviteOpen(false)}>Cancelar</button><button className="button-primary" disabled={!inviteEmail.trim() || inviteMember.isPending}>{inviteMember.isPending ? "Adicionando…" : "Adicionar membro"}</button></div></footer></form></section></div>}
  </>;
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
