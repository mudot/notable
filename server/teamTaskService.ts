import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamMembers, teamTasks, tasks, users } from "../drizzle/schema";
import { getDb } from "./db";
import { recordTeamEvent } from "./teamActivityService";
import { notifyUrgentTeamTask } from "./teamWebhookService";

type TeamTaskDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function database(): Promise<TeamTaskDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function requireMember(db: TeamTaskDatabase, teamId: number, userId: number) {
  const [membership] = await db.select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
}

async function validateAssignee(db: TeamTaskDatabase, teamId: number, assigneeId: number | null | undefined) {
  if (assigneeId == null) return;
  const [membership] = await db.select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, assigneeId)))
    .limit(1);
  if (!membership) throw new TRPCError({ code: "BAD_REQUEST", message: "O responsável precisa ser membro deste grupo." });
}

export async function listTeamTasks(userId: number, teamId: number) {
  const db = await database();
  await requireMember(db, teamId, userId);
  return db.select({
    id: teamTasks.id,
    teamId: teamTasks.teamId,
    title: teamTasks.title,
    description: teamTasks.description,
    status: teamTasks.status,
    priority: teamTasks.priority,
    assigneeId: teamTasks.assigneeId,
    createdById: teamTasks.createdById,
    dueDate: teamTasks.dueDate,
    createdAt: teamTasks.createdAt,
    assigneeName: users.name,
    assigneeEmail: users.email,
  })
    .from(teamTasks)
    .leftJoin(users, eq(teamTasks.assigneeId, users.id))
    .where(eq(teamTasks.teamId, teamId))
    .orderBy(asc(teamTasks.dueDate), asc(teamTasks.createdAt), asc(teamTasks.id));
}

export async function createTeamTask(userId: number, input: {
  teamId: number; title: string; description?: string | null; status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high" | "urgent"; assigneeId?: number | null; dueDate?: Date | null;
}) {
  const db = await database();
  await requireMember(db, input.teamId, userId);
  await validateAssignee(db, input.teamId, input.assigneeId);
  const createdTask = await db.transaction(async tx => {
    const [created] = await tx.insert(teamTasks).values({
      teamId: input.teamId,
      title: input.title.trim(),
      description: input.description ?? null,
      status: input.status,
      priority: input.priority,
      assigneeId: input.assigneeId ?? null,
      createdById: userId,
      dueDate: input.dueDate ?? null,
    }).returning({ id: teamTasks.id });
    await recordTeamEvent(tx, {
      teamId: input.teamId, actorId: userId, action: "task_created", details: { taskId: created.id, title: input.title.trim() },
      notification: { title: "Nova tarefa no grupo", message: input.title.trim(), type: "new_task", link: `/groups/${input.teamId}`, recipients: input.assigneeId ? [input.assigneeId] : undefined },
    });
    return { id: created.id, title: input.title.trim(), description: input.description ?? null, priority: input.priority };
  });
  await notifyUrgentTeamTask(input.teamId, createdTask);
  return { id: createdTask.id };
}

export async function updateTeamTask(userId: number, input: {
  teamId: number; id: number; status?: "todo" | "in_progress" | "done";
  priority?: "low" | "medium" | "high" | "urgent"; assigneeId?: number | null; dueDate?: Date | null;
}) {
  const db = await database();
  await requireMember(db, input.teamId, userId);
  const [existing] = await db.select({ id: teamTasks.id, title: teamTasks.title, description: teamTasks.description, status: teamTasks.status, priority: teamTasks.priority, assigneeId: teamTasks.assigneeId }).from(teamTasks)
    .where(and(eq(teamTasks.id, input.id), eq(teamTasks.teamId, input.teamId))).limit(1);
  if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
  if (input.assigneeId !== undefined) await validateAssignee(db, input.teamId, input.assigneeId);
  const { teamId: _teamId, id: _id, ...patch } = input;
  await db.transaction(async tx => {
    await tx.update(teamTasks).set(patch).where(and(eq(teamTasks.id, input.id), eq(teamTasks.teamId, input.teamId)));
    if (input.status === "done" && existing.status !== "done") {
      await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "task_completed", details: { taskId: input.id, title: existing.title } });
    }
    if (input.assigneeId != null && input.assigneeId !== existing.assigneeId) {
      await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "task_assigned", details: { taskId: input.id, title: existing.title, assigneeId: input.assigneeId }, notification: { title: "Tarefa atribuída a você", message: existing.title, type: "task_assigned", recipients: [input.assigneeId], link: `/groups/${input.teamId}` } });
    }
  });
  if (input.priority === "urgent" && existing.priority !== "urgent") {
    await notifyUrgentTeamTask(input.teamId, { id: input.id, title: existing.title, description: existing.description, priority: "urgent" });
  }
  return { success: true };
}

export async function sharePersonalTask(userId: number, teamId: number, taskId: number) {
  const db = await database();
  await requireMember(db, teamId, userId);
  const [source] = await db.select({
    title: tasks.title,
    description: tasks.description,
    status: tasks.status,
    priority: tasks.priority,
    dueAt: tasks.dueAt,
  }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "A tarefa pessoal não foi encontrada." });
  const [created] = await db.insert(teamTasks).values({
    teamId,
    title: source.title,
    description: source.description,
    status: source.status,
    priority: source.priority,
    dueDate: source.dueAt,
    assigneeId: userId,
    createdById: userId,
  }).returning({ id: teamTasks.id });
  return { id: created.id, title: source.title };
}

export async function deleteTeamTask(userId: number, teamId: number, taskId: number) {
  const db = await database();
  await requireMember(db, teamId, userId);
  const [deleted] = await db.delete(teamTasks)
    .where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId)))
    .returning({ id: teamTasks.id });
  if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
  return { success: true };
}
