import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamMembers, teamSubtasks, teamTasks, users } from "../drizzle/schema";
import { getDb } from "./db";
import { recordTeamEvent } from "./teamActivityService";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function database() { const db = await getDb(); if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." }); return db; }
async function assertMember(db: Db, teamId: number, userId: number) {
  const [row] = await db.select({ userId: teamMembers.userId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
}
async function taskInTeam(db: Db, teamId: number, taskId: number) {
  const [task] = await db.select({ id: teamTasks.id, title: teamTasks.title }).from(teamTasks).where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
  return task;
}
async function assertAssignee(db: Db, teamId: number, assigneeId: number | null | undefined) {
  if (assigneeId == null) return;
  const [member] = await db.select({ userId: teamMembers.userId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, assigneeId))).limit(1);
  if (!member) throw new TRPCError({ code: "BAD_REQUEST", message: "O responsável pela subtarefa precisa ser membro deste grupo." });
}

export async function listTeamSubtasks(userId: number, teamId: number, taskId: number) {
  const db = await database(); await assertMember(db, teamId, userId); await taskInTeam(db, teamId, taskId);
  return db.select({ id: teamSubtasks.id, taskId: teamSubtasks.taskId, title: teamSubtasks.title, isCompleted: teamSubtasks.isCompleted, assigneeId: teamSubtasks.assigneeId, assigneeName: users.name, assigneeEmail: users.email, createdAt: teamSubtasks.createdAt })
    .from(teamSubtasks).leftJoin(users, eq(teamSubtasks.assigneeId, users.id)).where(eq(teamSubtasks.taskId, taskId)).orderBy(asc(teamSubtasks.createdAt), asc(teamSubtasks.id));
}
export async function createTeamSubtask(userId: number, input: { teamId: number; taskId: number; title: string; assigneeId?: number | null }) {
  const db = await database(); await assertMember(db, input.teamId, userId); const task = await taskInTeam(db, input.teamId, input.taskId); await assertAssignee(db, input.teamId, input.assigneeId);
  return db.transaction(async tx => {
    const [created] = await tx.insert(teamSubtasks).values({ taskId: input.taskId, title: input.title.trim(), assigneeId: input.assigneeId ?? null }).returning({ id: teamSubtasks.id });
    await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "subtask_created", details: { taskId: input.taskId, subtaskId: created.id, title: input.title.trim() } });
    if (input.assigneeId) await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "subtask_assigned", details: { taskId: input.taskId, subtaskId: created.id, taskTitle: task.title, assigneeId: input.assigneeId }, notification: { title: "Subtarefa atribuída a você", message: input.title.trim(), type: "subtask_assigned", recipients: [input.assigneeId], link: `/groups/${input.teamId}` } });
    return { id: created.id };
  });
}
export async function updateTeamSubtask(userId: number, input: { teamId: number; id: number; isCompleted?: boolean; assigneeId?: number | null }) {
  const db = await database(); await assertMember(db, input.teamId, userId);
  const [existing] = await db.select({ subtask: teamSubtasks, taskId: teamTasks.id, taskTitle: teamTasks.title }).from(teamSubtasks).innerJoin(teamTasks, eq(teamSubtasks.taskId, teamTasks.id)).where(and(eq(teamSubtasks.id, input.id), eq(teamTasks.teamId, input.teamId))).limit(1);
  if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Subtarefa não encontrada neste grupo." });
  if (input.assigneeId !== undefined) await assertAssignee(db, input.teamId, input.assigneeId);
  const patch: { isCompleted?: boolean; assigneeId?: number | null } = {};
  if (input.isCompleted !== undefined) patch.isCompleted = input.isCompleted;
  if (input.assigneeId !== undefined) patch.assigneeId = input.assigneeId;
  await db.transaction(async tx => {
    await tx.update(teamSubtasks).set(patch).where(eq(teamSubtasks.id, input.id));
    if (input.isCompleted === true && !existing.subtask.isCompleted) await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "subtask_completed", details: { taskId: existing.taskId, taskTitle: existing.taskTitle, title: existing.subtask.title } });
    if (input.assigneeId && input.assigneeId !== existing.subtask.assigneeId) await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "subtask_assigned", details: { taskId: existing.taskId, taskTitle: existing.taskTitle, title: existing.subtask.title }, notification: { title: "Subtarefa atribuída a você", message: existing.subtask.title, type: "subtask_assigned", recipients: [input.assigneeId], link: `/groups/${input.teamId}` } });
  });
  return { success: true };
}
export async function deleteTeamSubtask(userId: number, teamId: number, id: number) {
  const db = await database(); await assertMember(db, teamId, userId);
  const [candidate] = await db.select({ id: teamSubtasks.id }).from(teamSubtasks)
    .innerJoin(teamTasks, eq(teamSubtasks.taskId, teamTasks.id))
    .where(and(eq(teamSubtasks.id, id), eq(teamTasks.teamId, teamId))).limit(1);
  const [deleted] = candidate ? await db.delete(teamSubtasks).where(eq(teamSubtasks.id, candidate.id)).returning({ id: teamSubtasks.id }) : [];
  if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Subtarefa não encontrada neste grupo." });
  return { success: true };
}
