import { and, asc, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamMembers, teamTasks, teams, users } from "../drizzle/schema";
import { getDb } from "./db";
import { recordTeamEvent } from "./teamActivityService";

const TEAM_NOT_FOUND = "Grupo não encontrado ou você não participa dele.";
type TeamDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type TeamRole = "owner" | "admin" | "member";

async function database(): Promise<TeamDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function requireMembership(db: TeamDatabase, teamId: number, userId: number) {
  const [membership] = await db.select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: TEAM_NOT_FOUND });
  return membership;
}

async function requireManager(db: TeamDatabase, teamId: number, userId: number) {
  const membership = await requireMembership(db, teamId, userId);
  if (membership.role !== "owner" && membership.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono ou um admin pode gerenciar os membros deste grupo." });
  }
  return membership;
}

async function removeMembershipAndUnassign(db: TeamDatabase, teamId: number, userId: number) {
  await db.transaction(async tx => {
    await tx.update(teamTasks).set({ assigneeId: null })
      .where(and(eq(teamTasks.teamId, teamId), eq(teamTasks.assigneeId, userId)));
    await tx.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)));
  });
}

export async function createTeam(userId: number, rawName: string) {
  const db = await database();
  const name = rawName.trim();
  if (!name) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe um nome para o grupo." });

  return db.transaction(async tx => {
    const [team] = await tx.insert(teams).values({ name, ownerId: userId }).returning();
    await tx.insert(teamMembers).values({ teamId: team.id, userId, role: "owner" });
    await recordTeamEvent(tx, { teamId: team.id, actorId: userId, action: "member_joined", details: { memberId: userId, role: "owner" } });
    return { ...team, role: "owner" as const };
  });
}

export async function listTeams(userId: number) {
  const db = await database();
  return db.select({
    id: teams.id,
    name: teams.name,
    ownerId: teams.ownerId,
    role: teamMembers.role,
    createdAt: teams.createdAt,
    updatedAt: teams.updatedAt,
  })
    .from(teamMembers)
    .innerJoin(teams, eq(teamMembers.teamId, teams.id))
    .where(eq(teamMembers.userId, userId))
    .orderBy(asc(teams.name), asc(teams.id));
}

export async function inviteTeamMember(userId: number, teamId: number, rawEmail: string) {
  const db = await database();
  await requireManager(db, teamId, userId);
  const email = rawEmail.trim().toLocaleLowerCase("en-US");
  const matches = await db.select({ id: users.id }).from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(2);

  if (matches.length === 0) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Não encontramos uma conta com esse e-mail. Peça à pessoa para criar uma conta antes de convidá-la." });
  }
  if (matches.length > 1) {
    throw new TRPCError({ code: "CONFLICT", message: "Há mais de uma conta com esse e-mail; não é possível convidá-la com segurança." });
  }

  const targetUserId = matches[0]!.id;
  const membership = await db.transaction(async tx => {
    const [added] = await tx.insert(teamMembers).values({ teamId, userId: targetUserId, role: "member" }).onConflictDoNothing()
      .returning({ userId: teamMembers.userId, role: teamMembers.role, joinedAt: teamMembers.joinedAt });
    if (!added) return undefined;
    const [team] = await tx.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId)).limit(1);
    await recordTeamEvent(tx, { teamId, actorId: userId, action: "member_joined", details: { memberId: targetUserId, email }, notification: { title: "Você entrou em um grupo", message: team?.name ?? "Grupo", type: "group_invite", recipients: [targetUserId], link: `/groups/${teamId}` } });
    return added;
  });

  if (!membership) throw new TRPCError({ code: "CONFLICT", message: "Essa pessoa já faz parte do grupo." });
  return { ...membership, email };
}

export async function listTeamMembers(userId: number, teamId: number) {
  const db = await database();
  await requireMembership(db, teamId, userId);
  return db.select({
    userId: users.id,
    name: users.name,
    email: users.email,
    role: teamMembers.role,
    joinedAt: teamMembers.joinedAt,
  })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.userId, users.id))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(asc(teamMembers.joinedAt), asc(users.id));
}

export async function removeTeamMember(userId: number, teamId: number, targetUserId?: number) {
  const db = await database();
  const membership = await requireMembership(db, teamId, userId);
  const leavingSelf = targetUserId === undefined || targetUserId === userId;

  if (leavingSelf) {
    if (membership.role === "owner") {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O dono não pode sair do grupo nesta fase." });
    }
    await removeMembershipAndUnassign(db, teamId, userId);
    return { removedUserId: userId, left: true };
  }

  if (membership.role !== "owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono pode remover outros membros." });
  }

  const target = await requireMembership(db, teamId, targetUserId);
  if (target.role === "owner") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O dono não pode ser removido do próprio grupo." });
  }
  await removeMembershipAndUnassign(db, teamId, targetUserId);
  return { removedUserId: targetUserId, left: false };
}
