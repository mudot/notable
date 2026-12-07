import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamExtensions, teamMembers } from "../drizzle/schema";
import { isTeamExtensionId, type TeamExtensionId } from "../shared/teamExtensions";
import { getDb } from "./db";

type TeamDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function database(): Promise<TeamDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}
async function membership(db: TeamDatabase, userId: number, teamId: number) {
  const [row] = await db.select({ role: teamMembers.role }).from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return row;
}
function assertExtensionId(id: string): asserts id is TeamExtensionId {
  if (!isTeamExtensionId(id)) throw new TRPCError({ code: "BAD_REQUEST", message: "Esta extensão não está disponível no catálogo do aplicativo." });
}

export async function listTeamExtensions(userId: number, teamId: number) {
  const db = await database();
  await membership(db, userId, teamId);
  const rows = await db.select({ id: teamExtensions.id, extensionId: teamExtensions.extensionId, isEnabled: teamExtensions.isEnabled, settingsJson: teamExtensions.settingsJson })
    .from(teamExtensions).where(and(eq(teamExtensions.teamId, teamId), eq(teamExtensions.isEnabled, true)));
  return rows.filter(row => isTeamExtensionId(row.extensionId)).map(row => {
    if (row.extensionId !== "urgent-webhooks" || !row.settingsJson || typeof row.settingsJson !== "object" || Array.isArray(row.settingsJson)) return row;
    const { webhookUrlCiphertext: _privateCiphertext, ...publicSettings } = row.settingsJson as Record<string, unknown>;
    return { ...row, settingsJson: publicSettings };
  });
}

export async function installTeamExtension(userId: number, teamId: number, extensionId: string) {
  assertExtensionId(extensionId);
  const db = await database();
  const role = await membership(db, userId, teamId);
  if (role.role !== "owner" && role.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono ou um admin pode instalar extensões." });
  const [installed] = await db.insert(teamExtensions).values({ teamId, extensionId, isEnabled: true })
    .onConflictDoUpdate({ target: [teamExtensions.teamId, teamExtensions.extensionId], set: { isEnabled: true } })
    .returning({ id: teamExtensions.id, extensionId: teamExtensions.extensionId, isEnabled: teamExtensions.isEnabled, settingsJson: teamExtensions.settingsJson });
  return installed;
}

export async function uninstallTeamExtension(userId: number, teamId: number, extensionId: string) {
  assertExtensionId(extensionId);
  const db = await database();
  const role = await membership(db, userId, teamId);
  if (role.role !== "owner" && role.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono ou um admin pode remover extensões." });
  await db.delete(teamExtensions).where(and(eq(teamExtensions.teamId, teamId), eq(teamExtensions.extensionId, extensionId)));
  return { success: true };
}
