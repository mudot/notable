import { useEffect, useState } from "react";
import { X, CalendarDays } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type Task = Outputs["task"]["list"][number];
type Category = Outputs["category"]["list"][number];

export type TaskDraft = {
  title: string;
  description: string;
  dueAt: Date | null;
  priority: "low" | "medium" | "high" | "urgent";
  status: "todo" | "in_progress" | "done";
  categoryId: number | null;
};

const emptyDraft = (): TaskDraft => ({ title: "", description: "", dueAt: null, priority: "medium", status: "todo", categoryId: null });
const toLocalInput = (date: Date | null | undefined) => {
  if (!date) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

export default function TaskDialog({ task, categories, onClose, onSave, onDelete, saving }: {
  task: Task | null;
  categories: Category[];
  onClose: () => void;
  onSave: (draft: TaskDraft, id?: number) => void;
  onDelete?: (id: number) => void;
  saving?: boolean;
}) {
  const [draft, setDraft] = useState<TaskDraft>(emptyDraft);
  useEffect(() => {
    setDraft(task ? {
      title: task.title,
      description: task.description ?? "",
      dueAt: task.dueAt ? new Date(task.dueAt) : null,
      priority: task.priority,
      status: task.status,
      categoryId: task.categoryId ?? null,
    } : { ...emptyDraft(), categoryId: categories[0]?.id ?? null });
  }, [task, categories]);
  const update = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft(current => ({ ...current, [key]: value }));

  return <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-dialog" role="dialog" aria-modal="true" aria-labelledby="task-dialog-title">
      <header className="dialog-header"><div><span className="eyebrow">{task ? "DETALHES DA TAREFA" : "UM NOVO PASSO"}</span><h2 id="task-dialog-title">{task ? "Editar tarefa" : "Nova tarefa"}</h2></div><button className="icon-button" aria-label="Fechar" onClick={onClose}><X size={19}/></button></header>
      <form onSubmit={event => { event.preventDefault(); if (draft.title.trim()) onSave(draft, task?.id); }}>
        <label className="field-label">Título<input autoFocus required maxLength={240} placeholder="O que precisa ser feito?" value={draft.title} onChange={event => update("title", event.target.value)} /></label>
        <label className="field-label">Descrição <span className="optional">opcional</span><textarea rows={3} placeholder="Adicione um pouco mais de contexto…" value={draft.description} onChange={event => update("description", event.target.value)} /></label>
        <div className="form-row"><label className="field-label"><span className="label-with-icon"><CalendarDays size={14}/> Data e hora</span><input type="datetime-local" value={toLocalInput(draft.dueAt)} onChange={event => update("dueAt", event.target.value ? new Date(event.target.value) : null)} /></label>
          <label className="field-label">Prioridade<select value={draft.priority} onChange={event => update("priority", event.target.value as TaskDraft["priority"])}><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label></div>
        <div className="form-row"><label className="field-label">Categoria<select value={draft.categoryId ?? ""} onChange={event => update("categoryId", event.target.value ? Number(event.target.value) : null)}><option value="">Sem categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="field-label">Status<select value={draft.status} onChange={event => update("status", event.target.value as TaskDraft["status"])}><option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluída</option></select></label></div>
        <footer className="dialog-footer">{task && onDelete ? <button type="button" className="text-danger" onClick={() => { if (window.confirm(`Excluir a tarefa “${task.title}”?`)) onDelete(task.id); }}>Excluir tarefa</button> : <span/>}<div className="dialog-actions"><button type="button" className="button-quiet" onClick={onClose}>Cancelar</button><button className="button-primary" disabled={saving || !draft.title.trim()}>{saving ? "Salvando…" : task ? "Salvar alterações" : "Criar tarefa"}</button></div></footer>
      </form>
    </section>
  </div>;
}
