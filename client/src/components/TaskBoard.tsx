import { useState } from "react";
import { DndContext, DragEndEvent, DragOverlay, DragStartEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Columns3, GripVertical, List, Plus } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type Board = Outputs["taskBoard"]["list"];
type Column = Board["columns"][number];
type Task = Outputs["task"]["list"][number];

export function taskBelongsToColumn(task: Task, column: Column, columns: Column[]) {
  const defaultColumnId = columns.find(item => item.status === "todo")?.id ?? columns[0]?.id;
  if (task.sharedByName) {
    const statusColumn = columns.find(item => item.status === task.status);
    return statusColumn ? statusColumn.id === column.id : column.id === defaultColumnId;
  }
  return task.columnId === column.id || ((task.columnId === null || task.columnId === undefined) && column.id === defaultColumnId);
}

export function TaskViewToggle({ value, onChange }: { value: "list" | "kanban"; onChange: (value: "list" | "kanban") => void }) {
  return <div className="task-view-toggle" role="group" aria-label="Vista de tarefas">
    <button type="button" aria-pressed={value === "list"} onClick={() => onChange("list")}><List size={15}/> Lista</button>
    <button type="button" aria-pressed={value === "kanban"} onClick={() => onChange("kanban")}><Columns3 size={15}/> Kanban</button>
  </div>;
}

function SortableColumn({ column, tasks, onOpen }: { column: Column; tasks: Task[]; onOpen: (task: Task) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: `column-${column.id}`, data: { type: "column", columnId: column.id } });
  return <section ref={setNodeRef} className={`personal-board-column ${isDragging ? "is-dragging" : ""}`} style={{ transform: CSS.Transform.toString(transform), transition, borderTopColor: column.color }}>
    <header><button className="board-drag-handle" aria-label={`Reordenar ${column.name}`} {...attributes} {...listeners}><GripVertical size={15}/></button><h3>{column.name}</h3><span>{tasks.length}</span></header>
    <SortableContext items={tasks.map(task => `task-${task.id}`)} strategy={verticalListSortingStrategy}>
      <div className="personal-board-cards" data-column-id={column.id}>
        {tasks.map(task => <SortableTask key={task.id} task={task} columnId={column.id} onOpen={onOpen}/>)}
        {!tasks.length && <div className="personal-board-empty">Solte tarefas aqui</div>}
      </div>
    </SortableContext>
  </section>;
}
function SortableTask({ task, columnId, onOpen }: { task: Task; columnId: number; onOpen: (task: Task) => void }) {
  const isShared = Boolean(task.sharedByName);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: `task-${task.id}`, disabled: isShared, data: { type: "task", columnId, taskId: task.id } });
  return <article ref={setNodeRef} className={`personal-board-card ${isDragging ? "is-dragging" : ""} ${isShared ? "is-readonly-share" : ""}`} style={{ transform: CSS.Transform.toString(transform), transition }}>
    {!isShared && <button type="button" className="personal-board-card-handle" aria-label={`Mover ${task.title}`} {...attributes} {...listeners}><GripVertical size={14}/></button>}
    <button type="button" className="personal-board-card-title" onClick={() => onOpen(task)}>{task.title}</button>
    {task.sharedByName && <small className="shared-task-indicator">Compartilhada por {task.sharedByName}</small>}
    {task.dueAt && <small>{new Date(task.dueAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}</small>}
  </article>;
}

export function PersonalTaskBoard({ board, tasks, onMove, onReorder, onCreateColumn, onOpen }: {
  board: Board; tasks: Task[]; onMove: (taskId: number, columnId: number) => void;
  onReorder: (columnIds: number[]) => void; onCreateColumn: (name: string) => void; onOpen: (task: Task) => void;
}) {
  const [draft, setDraft] = useState("");
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const identifyColumn = (id: string, event: DragEndEvent) => {
    const overData = event.over?.data.current as { columnId?: number } | undefined;
    if (overData?.columnId) return overData.columnId;
    const idText = String(event.over?.id ?? "");
    if (idText.startsWith("column-")) return Number(idText.slice(7));
    const card = tasks.find(item => `task-${item.id}` === idText);
    return card?.columnId ?? board.columns.find(column => `column-${column.id}` === id)?.id;
  };
  const dragEnd = (event: DragEndEvent) => {
    if (!event.over || event.active.id === event.over.id) return;
    const activeData = event.active.data.current as { type?: string; taskId?: number; columnId?: number } | undefined;
    if (activeData?.type === "column") {
      const ids = board.columns.map(column => `column-${column.id}`);
      const oldIndex = ids.indexOf(String(event.active.id)); const newIndex = ids.indexOf(String(event.over.id));
      if (oldIndex !== -1 && newIndex !== -1) onReorder(arrayMove(board.columns.map(column => column.id), oldIndex, newIndex));
      return;
    }
    if (activeData?.taskId) {
      const target = identifyColumn(String(event.active.id), event);
      if (target && target !== activeData.columnId) onMove(activeData.taskId, target);
    }
  };
  return <div className="personal-board-wrap">
    <DndContext sensors={sensors} onDragStart={(event: DragStartEvent) => { const data = event.active.data.current as { type?: string; taskId?: number } | undefined; setActiveTask(data?.type === "task" ? tasks.find(item => item.id === data.taskId) ?? null : null); }} onDragEnd={event => { dragEnd(event); setActiveTask(null); }} onDragCancel={() => setActiveTask(null)}>
      <SortableContext items={board.columns.map(column => `column-${column.id}`)} strategy={verticalListSortingStrategy}>
        <div className="personal-board-columns">{board.columns.map(column => <SortableColumn key={column.id} column={column} tasks={tasks.filter(task => taskBelongsToColumn(task, column, board.columns))} onOpen={onOpen}/>)}</div>
      </SortableContext>
      <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)" }}>{activeTask ? <article className="personal-board-card personal-board-card-overlay"><span className="personal-board-card-handle" aria-hidden="true"><GripVertical size={14}/></span><span className="personal-board-card-title">{activeTask.title}</span>{activeTask.dueAt && <small>{new Date(activeTask.dueAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}</small>}</article> : null}</DragOverlay>
    </DndContext>
    <form className="personal-board-add-column" onSubmit={event => { event.preventDefault(); const name = draft.trim(); if (name) { onCreateColumn(name); setDraft(""); } }}>
      <input aria-label="Nome da nova coluna" value={draft} maxLength={80} onChange={event => setDraft(event.target.value)} placeholder="Nome da coluna"/>
      <button type="submit" disabled={!draft.trim()}><Plus size={15}/> Adicionar coluna</button>
    </form>
  </div>;
}
