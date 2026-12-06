import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { notifications, teamActivityLog, teamMembers, users } from "../drizzle/schema";
import { getDb } from "./db";

type TeamDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type TeamWriter = Pick<TeamDatabase, "insert" | "select">;

export async function recordTeamEvent(db: TeamWriter, input: {
  teamId: number;
  actorId: number;
  action: string;
  details: Record<string, string | number | boolean | null>;
  notification?: { title: string; message: string; type: typeof notifications.$inferInsert.type; link?: string | null; recipients?: number[] };
}) {
  await db.insert(teamActivityLog).values({ teamId: input.teamId, userId: input.actorId, action: input.action, details: input.details });
  if (!input.notification) return;
  const members = input.notification.recipients
    ? input.notification.recipients.map(userId => ({ userId }))
    : await db.select({ userId: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, input.teamId));
  const recipients = [...new Set(members.map(member => member.userId))].filter(userId => userId !== input.actorId);
  if (!recipients.length) return;
  await db.insert(notifications).values(recipients.map(userId => ({
    userId,
    teamId: input.teamId,
    title: input.notification!.title,
    message: input.notification!.message,
    type: input.notification!.type,
    link: input.notification!.link ?? `/groups/${input.teamId}`,
  })));
}

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

export async function listTeamActivity(userId: number, teamId: number) {
  const db = await database();
  const [membership] = await db.select({ userId: teamMembers.userId }).from(teamMembers)
    .where(and(eq(teamMembers.userId, userId), eq(teamMembers.teamId, teamId))).limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return db.select({ id: teamActivityLog.id, action: teamActivityLog.action, details: teamActivityLog.details, userId: teamActivityLog.userId, userName: users.name, userEmail: users.email, createdAt: teamActivityLog.createdAt })
    .from(teamActivityLog).innerJoin(users, eq(teamActivityLog.userId, users.id))
    .where(eq(teamActivityLog.teamId, teamId)).orderBy(desc(teamActivityLog.createdAt), desc(teamActivityLog.id)).limit(100);
}

export async function listNotifications(userId: number) {
  const db = await database();
  return db.select({ id: notifications.id, teamId: notifications.teamId, title: notifications.title, message: notifications.message, type: notifications.type, isRead: notifications.isRead, link: notifications.link, createdAt: notifications.createdAt })
    .from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(50);
}

export async function markNotificationRead(userId: number, id: string) {
  const db = await database();
  const [updated] = await db.update(notifications).set({ isRead: true })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId))).returning({ id: notifications.id });
  if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Notificação não encontrada." });
  return { success: true };
}

export async function markAllNotificationsRead(userId: number) {
  const db = await database();
  await db.update(notifications).set({ isRead: true }).where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
  return { success: true };
}
