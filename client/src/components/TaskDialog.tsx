import { useEffect, useState } from "react";
import type { JSONContent } from "@tiptap/core";
import TaskContentEditor, { legacyTextToTaskContent, type PendingTaskImage } from "@/components/TaskContentEditor";
import { CalendarDays, Check, Plus, Repeat2, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import TaskAttachmentPanel from "@/components/TaskAttachmentPanel";
import TaskSharePopover from "@/components/TaskSharePopover";
import type { TaskRecurrenceRule } from "../../../shared/taskRecurrence";

type Outputs = inferRouterOutputs<AppRouter>;
type Task = Outputs["task"]["list"][number];
type Category = Outputs["category"]["list"][number];
type Template = Outputs["template"]["list"][number];

export type TaskDraft = {
  title: string;
  description: string;
  contentJson: JSONContent;
  dueAt: Date | null;
  reminderMinutes: number | null;
  priority: "low" | "medium" | "high" | "urgent";
  status: "todo" | "in_progress" | "done";
  categoryId: number | null;
  financeTransactionId: number | null;
  checklist: string[];
  recurrenceRule: TaskRecurrenceRule | null;
};

const emptyDraft = (): TaskDraft => ({ title: "", description: "", contentJson: legacyTextToTaskContent(""), dueAt: null, reminderMinutes: 15, priority: "medium", status: "todo", categoryId: null, financeTransactionId: null, checklist: [], recurrenceRule: null });
const weekDays = [{ value: 1, label: "Seg" }, { value: 2, label: "Ter" }, { value: 3, label: "Qua" }, { value: 4, label: "Qui" }, { value: 5, label: "Sex" }, { value: 6, label: "Sáb" }, { value: 0, label: "Dom" }];
const inlineCategoryColors = ["#3B82F6", "#8B7CE8", "#EAB308", "#22C55E", "#EF4444", "#F97316", "#EC4899"];
const starterTemplates = [
  { key: "builtin:weekly", name: "Planejamento semanal", title: "Planejar a semana", description: "Organize os compromissos e escolha o que merece foco nesta semana.", priority: "medium" as const, categoryId: null, checklistItems: ["Revisar compromissos", "Definir três prioridades", "Reservar blocos de foco"] },
  { key: "builtin:study", name: "Sessão de estudos", title: "Sessão de estudos", description: "Avance em um tema por vez, com uma pausa no meio.", priority: "medium" as const, categoryId: null, checklistItems: ["Separar os materiais", "Estudar o conteúdo", "Revisar e anotar dúvidas"] },
  { key: "builtin:bill", name: "Pagamento de conta", title: "Pagar conta", description: "Confira o valor e a data de vencimento antes de pagar.", priority: "high" as const, categoryId: null, checklistItems: ["Conferir valor e vencimento", "Efetuar o pagamento", "Guardar o comprovante"] },
  { key: "builtin:meeting", name: "Preparar reunião", title: "Preparar reunião", description: "Chegue com contexto e próximos passos claros.", priority: "medium" as const, categoryId: null, checklistItems: ["Revisar pauta", "Separar documentos", "Anotar decisões e próximos passos"] },
];
const toLocalInput = (date: Date | null | undefined) => {
  if (!date) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

export default function TaskDialog({ task, categories, onClose, onSave, onDelete, saving, calendarConnected = false, calendarSynced = false, calendarBusy = false, onConnectCalendar, onSyncCalendar, onRemoveCalendar, onExportCalendar }: {
  task: Task | null;
  categories: Category[];
  onClose: () => void;
  onSave: (draft: TaskDraft, id?: number, pendingImages?: PendingTaskImage[]) => void;
  onDelete?: (id: number) => void;
  saving?: boolean;
  calendarConnected?: boolean;
  calendarSynced?: boolean;
  calendarBusy?: boolean;
  onConnectCalendar?: () => void;
  onSyncCalendar?: () => void;
  onRemoveCalendar?: () => void;
  onExportCalendar?: () => void;
}) {
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState<TaskDraft>(emptyDraft);
  const [pendingImages, setPendingImages] = useState<PendingTaskImage[]>([]);
  const [categorySearch, setCategorySearch] = useState("");
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [attachmentUrls, setAttachmentUrls] = useState<Record<string, string>>({});
  const imageAttachments = trpc.attachment.list.useQuery({ taskId: task?.id ?? 0 }, { enabled: Boolean(task && !task.sharedByName) });
  const getImageUrl = trpc.attachment.getDownloadUrl.useMutation();
  const [subtaskInput, setSubtaskInput] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [showTemplateName, setShowTemplateName] = useState(false);
  const templatesQuery = trpc.template.list.useQuery();
  const subtasksQuery = trpc.subtask.list.useQuery({ taskId: task?.id ?? 0 }, { enabled: Boolean(task && !task.sharedByName) });
  const createSubtask = trpc.subtask.createMany.useMutation({ onSuccess: () => { void utils.subtask.list.invalidate(); setSubtaskInput(""); }, onError: error => toast.error(error.message) });
  const updateSubtask = trpc.subtask.update.useMutation({ onSuccess: () => { void utils.subtask.list.invalidate(); }, onError: error => toast.error(error.message) });
  const deleteSubtask = trpc.subtask.delete.useMutation({ onSuccess: () => { void utils.subtask.list.invalidate(); }, onError: error => toast.error(error.message) });
  const improveContent = trpc.task.improveContent.useMutation();
  const financeTransactions = trpc.finance.listTransactions.useQuery(undefined, { enabled: Boolean(task && !task.sharedByName) });
  const spreadsheets = trpc.spreadsheet.list.useQuery(undefined, { staleTime: 30_000 });
  const createFinanceTransaction = trpc.finance.createTransaction.useMutation({ onSuccess: async transaction => { await utils.finance.listTransactions.invalidate(); setDraft(current => ({ ...current, financeTransactionId: transaction.id })); toast.success("Transação criada e ligada à tarefa."); }, onError: error => toast.error(error.message) });
  const updateFinanceTransaction = trpc.finance.updateTransaction.useMutation({ onSuccess: async () => { await utils.finance.listTransactions.invalidate(); toast.success("Estado do pagamento atualizado."); }, onError: error => toast.error(error.message) });
  const saveTemplate = trpc.template.create.useMutation({ onSuccess: () => { void utils.template.list.invalidate(); setTemplateName(""); setShowTemplateName(false); toast.success("Modelo salvo para reutilizar."); }, onError: error => toast.error(error.message) });
  const deleteTemplate = trpc.template.delete.useMutation({ onSuccess: () => { void utils.template.list.invalidate(); toast.success("Modelo removido."); }, onError: error => toast.error(error.message) });
  const createInlineCategory = trpc.category.create.useMutation({ onSuccess: async result => { setDraft(current => ({ ...current, categoryId: result.id })); setCategorySearch(""); setCategoryPickerOpen(false); await utils.category.list.invalidate(); toast.success("Categoria criada e selecionada."); }, onError: error => toast.error(error.message) });

  useEffect(() => {
    let active = true;
    const resolveImages = async () => {
      const items = imageAttachments.data?.filter(item => item.mimeType.startsWith("image/")) ?? [];
      const urls = await Promise.all(items.map(async item => {
        try { return [item.id, (await getImageUrl.mutateAsync({ attachmentId: item.id })).url] as const; }
        catch { return null; }
      }));
      if (active) setAttachmentUrls(Object.fromEntries(urls.filter((item): item is readonly [string, string] => Boolean(item))));
    };
    void resolveImages();
    return () => { active = false; };
  }, [imageAttachments.data]);

  const taskId = task?.id;
  useEffect(() => {
    setDraft(task ? {
      title: task.title,
      description: task.description ?? "",
      contentJson: (task.contentJson as JSONContent | null) ?? legacyTextToTaskContent(task.description ?? ""),
      dueAt: task.dueAt ? new Date(task.dueAt) : null,
      reminderMinutes: task.reminderMinutes === undefined ? 15 : task.reminderMinutes,
      priority: task.priority,
      status: task.status,
      categoryId: task.categoryId ?? null,
      financeTransactionId: task.financeTransactionId ?? null,
      checklist: [],
      recurrenceRule: task.recurrenceRule ?? null,
    } : { ...emptyDraft(), categoryId: categories[0]?.id ?? null });
    setPendingImages([]); setSubtaskInput(""); setTemplateName(""); setShowTemplateName(false);
    setCategorySearch(""); setCategoryPickerOpen(false);
  // Re-hydrate only when the dialog switches between tasks. Query refetches
  // replace the task object while editing and must not discard the local draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  const update = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const selectedCategory = categories.find(category => category.id === draft.categoryId);
  const normalizedCategorySearch = categorySearch.trim().toLocaleLowerCase("pt-BR");
  const matchingCategories = normalizedCategorySearch ? categories.filter(category => category.name.toLocaleLowerCase("pt-BR").includes(normalizedCategorySearch)) : categories;
  const canCreateInlineCategory = Boolean(normalizedCategorySearch) && !categories.some(category => category.name.toLocaleLowerCase("pt-BR") === normalizedCategorySearch);
  const createCategoryFromSearch = () => {
    const name = categorySearch.trim();
    if (!name || !canCreateInlineCategory || createInlineCategory.isPending) return;
    createInlineCategory.mutate({ name, color: inlineCategoryColors[categories.length % inlineCategoryColors.length] });
  };
  const addDraftSubtask = () => {
    const title = subtaskInput.trim();
    if (!title || task) return;
    if (draft.checklist.length >= 40) { toast.error("O limite é de 40 subtarefas por modelo."); return; }
    update("checklist", [...draft.checklist, title]); setSubtaskInput("");
  };
  const applyTemplate = (id: string) => {
    const model = id.startsWith("builtin:") ? starterTemplates.find(item => item.key === id) : templatesQuery.data?.find(item => item.id === Number(id));
    if (!model) return;
    setDraft(current => ({ ...current, title: model.title, description: model.description ?? "", priority: model.priority, categoryId: model.categoryId ?? null, checklist: model.checklistItems }));
    toast.success(`Modelo “${model.name}” aplicado.`);
  };
  const checklistData = subtasksQuery.data ?? [];
  const completeCount = checklistData.filter(item => item.done).length;
  const improveTaskContent = async (text: string): Promise<string | null> => {
    try {
      const result = await improveContent.mutateAsync({ text });
      return result.text;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível melhorar o texto.");
      return null;
    }
  };
  const createFinanceForTask = () => {
    const description = window.prompt("Descrição da transação", draft.title);
    if (!description?.trim()) return;
    const amount = Number(window.prompt("Valor da transação (ex.: 25,50)")?.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) { toast.error("Indique um valor válido."); return; }
    createFinanceTransaction.mutate({ type: "expense", amount, description: description.trim(), category: "Tarefas", date: new Date().toISOString().slice(0, 10) });
  };

  if (task?.sharedByName) return <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-dialog shared-task-dialog" role="dialog" aria-modal="true" aria-labelledby="shared-task-title">
      <header className="dialog-header"><div><span className="eyebrow">TAREFA COMPARTILHADA</span><h2 id="shared-task-title">Detalhes da tarefa</h2></div><button className="icon-button" aria-label="Fechar" onClick={onClose}><X size={19}/></button></header>
      <div className="shared-task-owner">Compartilhada por {task.sharedByName} · somente leitura</div>
      <h3 className="shared-task-title">{task.title}</h3>
      <div className="shared-task-meta"><span>Prioridade: {{ low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" }[task.priority]}</span><span>Status: {{ todo: "A fazer", in_progress: "Em andamento", done: "Concluída" }[task.status]}</span>{task.dueAt && <span><CalendarDays size={13}/>{new Date(task.dueAt).toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" })}</span>}</div>
      <div className="shared-task-content">{task.description?.trim() || "Esta tarefa não tem conteúdo adicional."}</div>
      <footer className="dialog-footer"><span/><div className="dialog-actions"><button type="button" className="button-primary" onClick={onClose}>Fechar</button></div></footer>
    </section>
  </div>;

  return <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-dialog" role="dialog" aria-modal="true" aria-labelledby="task-dialog-title">
      <header className="dialog-header"><div><span className="eyebrow">{task ? "DETALHES DA TAREFA" : "UM NOVO PASSO"}</span><h2 id="task-dialog-title">{task ? "Editar tarefa" : "Nova tarefa"}</h2></div><button className="icon-button" aria-label="Fechar" onClick={onClose}><X size={19}/></button></header>
      {!task && <div className="template-picker"><label className="field-label">Começar de um modelo<select value="" onChange={event => applyTemplate(event.target.value)}><option value="">Escolha um modelo…</option><optgroup label="Modelos prontos">{starterTemplates.map(model => <option key={model.key} value={model.key}>{model.name}</option>)}</optgroup>{Boolean(templatesQuery.data?.length) && <optgroup label="Meus modelos">{templatesQuery.data?.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}</optgroup>}</select></label><span>{starterTemplates.length} prontos · {templatesQuery.data?.length ?? 0} salvos</span></div>}
      <form onSubmit={event => { event.preventDefault(); if (draft.title.trim()) onSave(draft, task?.id, pendingImages); }}>
        <label className="field-label">Título<input autoFocus required maxLength={240} placeholder="O que precisa ser feito?" value={draft.title} onChange={event => update("title", event.target.value)} /></label>
        <div className="field-label task-content-field">Conteúdo da tarefa<TaskContentEditor value={draft.contentJson} pendingImages={pendingImages} onPendingImages={setPendingImages} attachmentUrls={attachmentUrls} onChange={(contentJson, plainText) => setDraft(current => ({ ...current, contentJson, description: plainText }))} onImprove={improveTaskContent} improving={improveContent.isPending} spreadsheets={spreadsheets.data ?? []}/></div>
        <div className="form-row"><label className="field-label"><span className="label-with-icon"><CalendarDays size={14}/> Data e hora</span><input type="datetime-local" value={toLocalInput(draft.dueAt)} onChange={event => update("dueAt", event.target.value ? new Date(event.target.value) : null)} /></label>
          <label className="field-label">Prioridade<select value={draft.priority} onChange={event => update("priority", event.target.value as TaskDraft["priority"])}><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label></div>
        <div className="form-row"><div className="field-label category-picker-field">Categoria<div className="category-picker"><input type="text" role="combobox" aria-label="Buscar categoria" aria-autocomplete="list" aria-expanded={categoryPickerOpen} aria-controls="task-category-options" autoComplete="off" placeholder="Buscar ou escolher…" value={categoryPickerOpen ? categorySearch : selectedCategory?.name ?? ""} onFocus={() => { if (!categoryPickerOpen) setCategorySearch(""); setCategoryPickerOpen(true); }} onChange={event => { setCategorySearch(event.target.value); setCategoryPickerOpen(true); }} onBlur={() => window.setTimeout(() => setCategoryPickerOpen(false), 100)} onKeyDown={event => { if (event.key === "Escape") { setCategoryPickerOpen(false); setCategorySearch(""); } else if (event.key === "Enter" && categoryPickerOpen) { event.preventDefault(); if (canCreateInlineCategory) createCategoryFromSearch(); else if (matchingCategories[0]) { update("categoryId", matchingCategories[0].id); setCategorySearch(""); setCategoryPickerOpen(false); } } }}/>{categoryPickerOpen && <div className="category-option-list" id="task-category-options" role="listbox"><button type="button" role="option" aria-selected={draft.categoryId === null} className="category-option" onMouseDown={event => event.preventDefault()} onClick={() => { update("categoryId", null); setCategorySearch(""); setCategoryPickerOpen(false); }}><span className="category-option-dot no-category-dot"/>Sem categoria</button>{matchingCategories.map(category => <button type="button" role="option" aria-selected={draft.categoryId === category.id} className="category-option" key={category.id} onMouseDown={event => event.preventDefault()} onClick={() => { update("categoryId", category.id); setCategorySearch(""); setCategoryPickerOpen(false); }}><span className="category-option-dot" style={{ backgroundColor: category.color }}/>{category.name}</button>)}{canCreateInlineCategory && <button type="button" className="category-option category-create-option" role="option" onMouseDown={event => event.preventDefault()} onClick={createCategoryFromSearch} disabled={createInlineCategory.isPending}><Plus size={14}/><span>{createInlineCategory.isPending ? "Criando categoria…" : <>Criar nova categoria “{categorySearch.trim()}”</>}</span></button>}{!matchingCategories.length && !canCreateInlineCategory && <span className="category-option-empty">Nenhuma categoria encontrada.</span>}</div>}</div></div>
          <label className="field-label">Status<select value={draft.status} onChange={event => update("status", event.target.value as TaskDraft["status"])}><option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluída</option></select></label></div>
        <label className="field-label">Lembrete<select value={draft.reminderMinutes ?? "none"} onChange={event => update("reminderMinutes", event.target.value === "none" ? null : Number(event.target.value))}><option value="none">Sem lembrete</option><option value={15}>15 minutos antes</option><option value={60}>1 hora antes</option><option value={1440}>1 dia antes</option><option value={10080}>1 semana antes</option></select></label>

        <section className="recurrence-editor">
          <label className="field-label"><span className="label-with-icon"><Repeat2 size={14}/> Repetir</span><select value={draft.recurrenceRule?.frequency ?? "none"} onChange={event => update("recurrenceRule", event.target.value === "none" ? null : { frequency: event.target.value as NonNullable<TaskDraft["recurrenceRule"]>["frequency"], interval: draft.recurrenceRule?.interval ?? 1, daysOfWeek: draft.recurrenceRule?.daysOfWeek ?? (draft.dueAt ? [draft.dueAt.getDay()] : [new Date().getDay()]), ...(draft.recurrenceRule ?? {}) })}><option value="none">Não repetir</option><option value="daily">Diariamente</option><option value="weekly">Semanalmente</option><option value="monthly">Mensalmente</option><option value="yearly">Anualmente</option></select></label>
          {draft.recurrenceRule && <><div className="recurrence-options"><label className="field-label">A cada<input type="number" min={1} max={366} value={draft.recurrenceRule.interval} onChange={event => update("recurrenceRule", { ...draft.recurrenceRule!, interval: Math.min(366, Math.max(1, Number(event.target.value) || 1)) })}/></label><span>{draft.recurrenceRule.frequency === "daily" ? "dia(s)" : draft.recurrenceRule.frequency === "weekly" ? "semana(s)" : draft.recurrenceRule.frequency === "monthly" ? "mês(es)" : "ano(s)"}</span></div>
            {draft.recurrenceRule.frequency === "weekly" && <div className="recurrence-weekdays" aria-label="Dias da semana">{weekDays.map(day => <button type="button" key={day.value} aria-pressed={draft.recurrenceRule?.daysOfWeek?.includes(day.value) ?? false} className={draft.recurrenceRule?.daysOfWeek?.includes(day.value) ? "selected" : ""} onClick={() => { const current = draft.recurrenceRule?.daysOfWeek ?? []; const daysOfWeek = current.includes(day.value) ? current.filter(value => value !== day.value) : [...current, day.value]; update("recurrenceRule", { ...draft.recurrenceRule!, daysOfWeek }); }}>{day.label}</button>)}</div>}
            <div className="recurrence-options"><label className="field-label">Até (opcional)<input type="date" value={draft.recurrenceRule.endDate ?? ""} onChange={event => update("recurrenceRule", { ...draft.recurrenceRule!, endDate: event.target.value || undefined })}/></label><label className="field-label">Máximo de ocorrências<input type="number" min={2} max={10000} placeholder="Sem limite" value={draft.recurrenceRule.maxOccurrences ?? ""} onChange={event => update("recurrenceRule", { ...draft.recurrenceRule!, maxOccurrences: event.target.value ? Math.max(2, Math.min(10000, Number(event.target.value))) : undefined })}/></label></div>
            {!draft.dueAt && <small className="recurrence-warning">Defina data e hora para ativar a recorrência.</small>}
          </>}
        </section>

        {task?.dueAt && <section className="calendar-task-actions" aria-label="Ações do calendário"><div><b>{calendarSynced ? "Sincronizada com o calendário" : "Adicionar ao calendário"}</b><small>{calendarSynced ? "O evento existente será atualizado quando solicitado." : calendarConnected ? "Envie esta tarefa ao Google Calendar quando quiser." : "Conecte sua conta ou exporte um arquivo .ics."}</small></div><div className="calendar-task-buttons">{calendarConnected ? <button type="button" className="button-secondary" disabled={calendarBusy} onClick={onSyncCalendar}><CalendarDays size={15}/>{calendarSynced ? "Atualizar evento" : "Enviar para o calendário"}</button> : <button type="button" className="button-secondary" disabled={calendarBusy} onClick={onConnectCalendar}><CalendarDays size={15}/>Conectar Google Calendar</button>}<button type="button" className="button-quiet" onClick={onExportCalendar}><CalendarDays size={15}/>Exportar .ics</button>{calendarSynced && calendarConnected && <button type="button" className="button-quiet calendar-remove-action" disabled={calendarBusy} onClick={onRemoveCalendar}><Trash2 size={14}/>Remover evento</button>}</div></section>}

        {task && <section className="calendar-task-actions" aria-label="Vínculo financeiro"><div><b>Financeiro</b><small>Ligue uma receita ou despesa a esta tarefa.</small></div><div className="calendar-task-buttons"><select aria-label="Transação financeira vinculada" value={draft.financeTransactionId ?? ""} onChange={event => update("financeTransactionId", event.target.value ? Number(event.target.value) : null)}><option value="">Sem transação</option>{(financeTransactions.data ?? []).map(item => <option key={item.id} value={item.id}>{item.type === "expense" ? "Despesa" : "Receita"} · {item.description} · {item.amount.toFixed(2)}</option>)}</select><button type="button" className="button-secondary" disabled={createFinanceTransaction.isPending} onClick={createFinanceForTask}>+ Nova despesa</button>{task.status === "done" && draft.financeTransactionId !== null && (financeTransactions.data ?? []).some(item => item.id === draft.financeTransactionId && item.type === "expense") && <button type="button" className="button-quiet" disabled={updateFinanceTransaction.isPending} onClick={() => { const transaction = financeTransactions.data?.find(item => item.id === draft.financeTransactionId); if (transaction) updateFinanceTransaction.mutate({ id: transaction.id, isPaid: !transaction.isPaid }); }}>{(financeTransactions.data ?? []).find(item => item.id === draft.financeTransactionId)?.isPaid ? "Marcar como não paga" : "Marcar como paga"}</button>}</div></section>}

        <section className="checklist-editor"><div className="checklist-heading"><div><b>Checklist</b><small>{task ? `${completeCount}/${checklistData.length} concluídas` : `${draft.checklist.length} subtarefas`}</small></div>{task && checklistData.length > 0 && <div className="checklist-progress"><i style={{ width: `${Math.round(completeCount / checklistData.length * 100)}%` }}/></div>}</div>
          {task ? <>{checklistData.map(item => <div className={`subtask-item ${item.done ? "subtask-done" : ""}`} key={item.id}><button type="button" className={`subtask-check ${item.done ? "checked" : ""}`} aria-label={item.done ? "Reabrir subtarefa" : "Concluir subtarefa"} onClick={() => updateSubtask.mutate({ id: item.id, done: !item.done })}>{item.done && <Check size={12}/>}</button><span>{item.title}</span><button type="button" className="subtask-delete" aria-label="Excluir subtarefa" onClick={() => deleteSubtask.mutate({ id: item.id })}><X size={14}/></button></div>)}<div className="subtask-add"><input placeholder="Adicionar uma subtarefa…" maxLength={240} value={subtaskInput} onChange={event => setSubtaskInput(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (subtaskInput.trim()) createSubtask.mutate({ taskId: task.id, titles: [subtaskInput.trim()] }); } }}/><button type="button" aria-label="Adicionar subtarefa" disabled={!subtaskInput.trim()} onClick={() => { if (subtaskInput.trim()) createSubtask.mutate({ taskId: task.id, titles: [subtaskInput.trim()] }); }}><Plus size={16}/></button></div></> : <>{draft.checklist.map((item, index) => <div className="subtask-item draft-subtask" key={`${item}-${index}`}><span className="subtask-check draft-check"/><span>{item}</span><button type="button" className="subtask-delete" aria-label={`Remover ${item}`} onClick={() => update("checklist", draft.checklist.filter((_, i) => i !== index))}><X size={14}/></button></div>)}<div className="subtask-add"><input placeholder="Adicionar subtarefa ao modelo…" maxLength={240} value={subtaskInput} onChange={event => setSubtaskInput(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addDraftSubtask(); } }}/><button type="button" aria-label="Adicionar subtarefa" disabled={!subtaskInput.trim()} onClick={addDraftSubtask}><Plus size={16}/></button></div></>}
        </section>
        {task && <TaskAttachmentPanel taskId={task.id}/>}
        {!task && <div className="template-save-area">{!showTemplateName ? <button type="button" className="template-save-trigger" onClick={() => setShowTemplateName(true)}><Save size={14}/> Salvar campos e checklist como modelo</button> : <div className="template-save-form"><input autoFocus maxLength={120} placeholder="Nome do modelo" value={templateName} onChange={event => setTemplateName(event.target.value)}/><button type="button" className="button-secondary" disabled={!templateName.trim() || !draft.title.trim() || saveTemplate.isPending} onClick={() => saveTemplate.mutate({ name: templateName.trim(), title: draft.title.trim(), description: draft.description || null, priority: draft.priority, categoryId: draft.categoryId, checklist: draft.checklist })}>{saveTemplate.isPending ? "Salvando…" : "Salvar modelo"}</button><button type="button" className="icon-button" aria-label="Cancelar" onClick={() => setShowTemplateName(false)}><X size={15}/></button></div>}{templatesQuery.data?.length ? <div className="saved-template-pills">{templatesQuery.data.map(model => <span key={model.id} title={`${model.checklistItems.length} subtarefas`}>{model.name}<button type="button" aria-label={`Excluir o modelo ${model.name}`} onClick={() => { if (window.confirm(`Excluir o modelo “${model.name}”?`)) deleteTemplate.mutate({ id: model.id }); }}><X size={12}/></button></span>)}</div> : null}</div>}
        <footer className="dialog-footer">{task && onDelete ? <button type="button" className="text-danger" onClick={() => { if (window.confirm(`Excluir a tarefa “${task.title}”?`)) onDelete(task.id); }}>Excluir tarefa</button> : <span/>}<div className="dialog-actions"><button type="button" className="button-quiet" onClick={onClose}>Cancelar</button><button className="button-primary" disabled={saving || !draft.title.trim()}>{saving ? "Salvando…" : task ? "Salvar alterações" : "Criar tarefa"}</button></div></footer>
      </form>
      {task && !task.sharedByName && <TaskSharePopover taskId={task.id}/>}
    </section>
  </div>;
}
