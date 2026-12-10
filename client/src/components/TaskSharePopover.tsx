import { useState } from "react";
import { Share2, Trash2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

export default function TaskSharePopover({ taskId }: { taskId: number }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const utils = trpc.useUtils();
  const shares = trpc.task.shares.useQuery({ taskId }, { enabled: open, retry: false });
  const refreshShares = async () => {
    await Promise.all([utils.task.shares.invalidate({ taskId }), utils.task.list.invalidate()]);
  };
  const share = trpc.task.share.useMutation({
    onSuccess: async result => {
      await refreshShares();
      setEmail("");
      toast.success(result.alreadyShared ? "Essa pessoa já tinha acesso à tarefa." : "Tarefa compartilhada.");
    },
    onError: error => toast.error(error.message),
  });
  const unshare = trpc.task.unshare.useMutation({
    onSuccess: async result => {
      await refreshShares();
      if (result.removed) toast.success("Acesso removido.");
    },
    onError: error => toast.error(error.message),
  });
  const submitShare = () => {
    const normalizedEmail = email.trim();
    if (normalizedEmail) share.mutate({ taskId, email: normalizedEmail });
  };

  return <div className="task-share-controls">
    <button type="button" className="task-share-trigger button-secondary" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>
      <Share2 size={15}/>{open ? "Fechar compartilhamento" : "Compartilhar"}
    </button>
    {open && <section className="task-share-popover" role="dialog" aria-modal="false" aria-labelledby="task-share-title" onMouseDown={event => event.stopPropagation()}>
      <header><div><h3 id="task-share-title">Compartilhar tarefa</h3><p>Somente contas já cadastradas podem receber acesso.</p></div><button type="button" className="icon-button" aria-label="Fechar compartilhamento" onClick={() => setOpen(false)}><X size={16}/></button></header>
      <label className="field-label">E-mail da pessoa<input type="email" autoComplete="email" maxLength={320} placeholder="pessoa@exemplo.com" value={email} onChange={event => setEmail(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submitShare(); } }}/></label>
      <button type="button" className="button-primary task-share-submit" disabled={!email.trim() || share.isPending} onClick={submitShare}><UserPlus size={15}/>{share.isPending ? "Compartilhando…" : "Conceder acesso"}</button>
      <div className="task-share-recipient-list" aria-live="polite">
        <b>Pessoas com acesso</b>
        {shares.isLoading ? <small role="status">Carregando…</small> : shares.isError ? <small role="alert">Não foi possível carregar os compartilhamentos.</small> : shares.data?.length ? shares.data.map(person => <div className="task-share-recipient" key={person.id}><span><strong>{person.name || person.email || "Conta"}</strong>{person.name && person.email && <small>{person.email}</small>}</span><button type="button" className="icon-button danger-icon" aria-label={`Remover acesso de ${person.name || person.email || "esta pessoa"}`} disabled={unshare.isPending} onClick={() => unshare.mutate({ taskId, shareId: person.id })}><Trash2 size={14}/></button></div>) : <small>Ninguém mais tem acesso ainda.</small>}
      </div>
    </section>}
  </div>;
}
