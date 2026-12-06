import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamAttachments, teamFeed, teamMembers, teamTasks } from "../drizzle/schema";
import { getDb } from "./db";
import { DOWNLOAD_URL_TTL_SECONDS, getAttachmentBucketName, getAttachmentStorage, validateAttachmentMetadata } from "./taskAttachments";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function database() { const db = await getDb(); if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." }); return db; }
function storage() { const client = getAttachmentStorage(); if (!client) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Recurso de anexos não configurado neste ambiente." }); return client; }
async function requireMember(db: Db, teamId: number, userId: number) {
  const [row] = await db.select({ userId: teamMembers.userId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
}
async function validateTarget(db: Db, teamId: number, taskId?: number | null, feedId?: number | null) {
  if (taskId != null) {
    const [row] = await db.select({ id: teamTasks.id }).from(teamTasks).where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada neste grupo." });
  }
  if (feedId != null) {
    const [row] = await db.select({ id: teamFeed.id }).from(teamFeed).where(and(eq(teamFeed.id, feedId), eq(teamFeed.teamId, teamId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Publicação não encontrada neste grupo." });
  }
}
export async function createTeamAttachmentUpload(userId: number, input: { teamId: number; taskId?: number | null; feedId?: number | null; fileName: string; fileType: string; sizeBytes: number }) {
  const db = await database(); await requireMember(db, input.teamId, userId); await validateTarget(db, input.teamId, input.taskId, input.feedId);
  if ((input.taskId == null) === (input.feedId == null)) throw new TRPCError({ code: "BAD_REQUEST", message: "Vincule o anexo a uma tarefa ou publicação do mural." });
  const metadata = validateAttachmentMetadata({ originalName: input.fileName, mimeType: input.fileType, sizeBytes: input.sizeBytes });
  const id = randomUUID(); const fileUrl = `teams/${input.teamId}/${id}`;
  await db.insert(teamAttachments).values({ id, teamId: input.teamId, taskId: input.taskId ?? null, feedId: input.feedId ?? null, uploaderId: userId, fileUrl, fileName: metadata.originalName, fileType: metadata.mimeType, sizeBytes: metadata.sizeBytes, status: "pending" });
  const { data, error } = await storage().storage.from(getAttachmentBucketName()).createSignedUploadUrl(fileUrl, { upsert: false });
  if (error || !data?.signedUrl) { await db.delete(teamAttachments).where(eq(teamAttachments.id, id)); throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível preparar o envio do arquivo." }); }
  return { id, signedUrl: data.signedUrl, mimeType: metadata.mimeType };
}
export async function confirmTeamAttachment(userId: number, id: string) {
  const db = await database(); const client = storage();
  const [attachment] = await db.select().from(teamAttachments).where(and(eq(teamAttachments.id, id), eq(teamAttachments.uploaderId, userId))).limit(1);
  if (!attachment) throw new TRPCError({ code: "NOT_FOUND", message: "Anexo não encontrado." });
  await requireMember(db, attachment.teamId, userId);
  if (attachment.status === "confirmed") return { success: true };
  const slash = attachment.fileUrl.lastIndexOf("/"); const folder = attachment.fileUrl.slice(0, slash); const name = attachment.fileUrl.slice(slash + 1);
  const { data, error } = await client.storage.from(getAttachmentBucketName()).list(folder, { search: name, limit: 10 });
  const object = !error ? data?.find(item => item.name === name) : undefined;
  const size = Number(object?.metadata?.size ?? object?.metadata?.contentLength ?? NaN);
  const mime = String(object?.metadata?.mimetype ?? object?.metadata?.contentType ?? "").toLowerCase();
  if (!object || size !== attachment.sizeBytes || size <= 0 || size > 10 * 1024 * 1024 || mime !== attachment.fileType) {
    await client.storage.from(getAttachmentBucketName()).remove([attachment.fileUrl]);
    await db.delete(teamAttachments).where(eq(teamAttachments.id, id));
    throw new TRPCError({ code: "BAD_REQUEST", message: "O arquivo enviado não corresponde ao tipo ou tamanho informado; o envio foi cancelado." });
  }
  await db.update(teamAttachments).set({ status: "confirmed" }).where(eq(teamAttachments.id, id));
  return { success: true };
}
export async function listTeamAttachments(userId: number, input: { teamId: number; taskId?: number; feedId?: number }) {
  const db = await database(); await requireMember(db, input.teamId, userId); await validateTarget(db, input.teamId, input.taskId, input.feedId);
  const conditions = [eq(teamAttachments.teamId, input.teamId), eq(teamAttachments.status, "confirmed")];
  if (input.taskId != null) conditions.push(eq(teamAttachments.taskId, input.taskId));
  if (input.feedId != null) conditions.push(eq(teamAttachments.feedId, input.feedId));
  const rows = await db.select({ id: teamAttachments.id, teamId: teamAttachments.teamId, taskId: teamAttachments.taskId, feedId: teamAttachments.feedId, fileUrl: teamAttachments.fileUrl, fileName: teamAttachments.fileName, fileType: teamAttachments.fileType, createdAt: teamAttachments.createdAt }).from(teamAttachments).where(and(...conditions)).orderBy(teamAttachments.createdAt).limit(100);
  const client = storage();
  return Promise.all(rows.map(async row => {
    const { data, error } = await client.storage.from(getAttachmentBucketName()).createSignedUrl(row.fileUrl, DOWNLOAD_URL_TTL_SECONDS, { download: row.fileName });
    if (error || !data?.signedUrl) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível gerar o link seguro do anexo." });
    return { ...row, signedUrl: data.signedUrl };
  }));
}
export async function deleteTeamAttachment(userId: number, id: string) {
  const db = await database(); const client = storage();
  const [attachment] = await db.select().from(teamAttachments).where(and(eq(teamAttachments.id, id), eq(teamAttachments.uploaderId, userId))).limit(1);
  if (!attachment) throw new TRPCError({ code: "NOT_FOUND", message: "Anexo não encontrado ou você não é quem o enviou." });
  await requireMember(db, attachment.teamId, userId);
  const { error } = await client.storage.from(getAttachmentBucketName()).remove([attachment.fileUrl]);
  if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível remover o arquivo." });
  await db.delete(teamAttachments).where(eq(teamAttachments.id, id));
  return { success: true };
}
