import { and, desc, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamMembers, teamTasks, teamTimeSessions } from "../drizzle/schema";
import { getDb } from "./db";

type TeamDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function database(): Promise<TeamDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}
async function requireMembership(db: TeamDatabase, userId: number, teamId: number) {
  const [row] = await db.select({ userId: teamMembers.userId }).from(teamMembers)
    .where(and(eq(teamMembers.userId, userId), eq(teamMembers.teamId, teamId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
}

export async function getTeamTimerState(userId: number, teamId: number) {
  const db = await database();
  await requireMembership(db, userId, teamId);
  const [active] = await db.select({ id: teamTimeSessions.id, teamId: teamTimeSessions.teamId, taskId: teamTimeSessions.taskId, userId: teamTimeSessions.userId, startedAt: teamTimeSessions.startedAt, endedAt: teamTimeSessions.endedAt })
    .from(teamTimeSessions).where(and(eq(teamTimeSessions.userId, userId), eq(teamTimeSessions.teamId, teamId), isNull(teamTimeSessions.endedAt))).limit(1);
  const recent = await db.select({ id: teamTimeSessions.id, taskId: teamTimeSessions.taskId, taskTitle: teamTasks.title, startedAt: teamTimeSessions.startedAt, endedAt: teamTimeSessions.endedAt })
    .from(teamTimeSessions).innerJoin(teamTasks, eq(teamTimeSessions.taskId, teamTasks.id))
    .where(and(eq(teamTimeSessions.teamId, teamId), eq(teamTimeSessions.userId, userId)))
    .orderBy(desc(teamTimeSessions.startedAt)).limit(30);
  return { active: active ?? null, recent };
}

export async function startTeamTimer(userId: number, teamId: number, taskId: number) {
  const db = await database();
  await requireMembership(db, userId, teamId);
  const [task] = await db.select({ id: teamTasks.id }).from(teamTasks)
    .where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
  const now = new Date();
  return db.transaction(async tx => {
    const [active] = await tx.select({ id: teamTimeSessions.id, teamId: teamTimeSessions.teamId, taskId: teamTimeSessions.taskId, startedAt: teamTimeSessions.startedAt })
      .from(teamTimeSessions).where(and(eq(teamTimeSessions.userId, userId), isNull(teamTimeSessions.endedAt))).limit(1);
    if (active?.teamId === teamId && active.taskId === taskId) return { sessionId: active.id, startedAt: active.startedAt, alreadyRunning: true };
    if (active) await tx.update(teamTimeSessions).set({ endedAt: now })
      .where(and(eq(teamTimeSessions.id, active.id), eq(teamTimeSessions.userId, userId), isNull(teamTimeSessions.endedAt)));
    const [created] = await tx.insert(teamTimeSessions).values({ teamId, taskId, userId, startedAt: now })
      .returning({ id: teamTimeSessions.id, startedAt: teamTimeSessions.startedAt });
    return { sessionId: created.id, startedAt: created.startedAt, alreadyRunning: false };
  });
}

export async function pauseTeamTimer(userId: number, teamId: number) {
  const db = await database();
  await requireMembership(db, userId, teamId);
  const now = new Date();
  const [paused] = await db.update(teamTimeSessions).set({ endedAt: now })
    .where(and(eq(teamTimeSessions.userId, userId), eq(teamTimeSessions.teamId, teamId), isNull(teamTimeSessions.endedAt)))
    .returning({ id: teamTimeSessions.id, taskId: teamTimeSessions.taskId, startedAt: teamTimeSessions.startedAt, endedAt: teamTimeSessions.endedAt });
  return paused ? { ...paused, durationSeconds: Math.max(0, Math.floor((now.getTime() - paused.startedAt.getTime()) / 1000)) } : null;
}
