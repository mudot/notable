import { randomUUID } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { taskAttachments, tasks, users } from "../drizzle/schema";
import { getDb } from "./db";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ACCOUNT_ATTACHMENT_BYTES = 100 * 1024 * 1024;
export const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
export const ORPHAN_PENDING_AGE_MS = 24 * 60 * 60 * 1000;
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
] as const;

export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];
type AttachmentDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Storage = SupabaseClient;
type AttachmentDependencies = {
  getDb: () => Promise<AttachmentDb | null | undefined>;
  getStorage: () => Storage | null;
  makeId?: () => string;
};

export function isAllowedAttachmentMimeType(value: string): value is AllowedAttachmentMimeType {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(value.trim().toLowerCase());
}

export function validateAttachmentMetadata(input: { originalName: string; mimeType: string; sizeBytes: number }) {
  const originalName = input.originalName.replace(/[\u0000-\u001f\u007f]/g, "").split(/[\\/]/).pop()?.trim().slice(0, 255) ?? "";
  if (!originalName) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe um nome de arquivo válido." });
  const mimeType = input.mimeType.trim().toLowerCase();
  if (!isAllowedAttachmentMimeType(mimeType)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Tipo de arquivo não permitido. Envie JPG, PNG, WebP, GIF ou PDF." });
  }
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O arquivo precisa ter conteúdo e tamanho válido." });
  }
  if (input.sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Cada arquivo pode ter no máximo 10 MB." });
  }
  return { originalName, mimeType, sizeBytes: input.sizeBytes };
}

export function buildAttachmentStoragePath(userId: number, taskId: number, attachmentId: string) {
  return `users/${userId}/tasks/${taskId}/${attachmentId}`;
}

export function remainingQuotaBytes(usedBytes: number) {
  return Math.max(0, MAX_ACCOUNT_ATTACHMENT_BYTES - usedBytes);
}

export function getAttachmentStorage(): Storage | null {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function getAttachmentBucketName() {
  return process.env.SUPABASE_STORAGE_BUCKET?.trim() || "notable-task-attachments";
}

function getConfiguredStorage(getStorage: () => Storage | null) {
  const storage = getStorage();
  if (!storage) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Recurso de anexos não configurado neste ambiente." });
  }
  return storage;
}

async function getDatabase(getDbImpl: AttachmentDependencies["getDb"]) {
  const db = await getDbImpl();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function assertOwnedTask(db: AttachmentDb, userId: number, taskId: number) {
  const [task] = await db.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
}

async function getOwnedAttachment(db: AttachmentDb, userId: number, attachmentId: string) {
  const [attachment] = await db.select().from(taskAttachments)
    .where(and(eq(taskAttachments.id, attachmentId), eq(taskAttachments.userId, userId))).limit(1);
  if (!attachment) throw new TRPCError({ code: "NOT_FOUND", message: "Anexo não encontrado." });
  return attachment;
}

async function removeObject(storage: Storage, storagePath: string) {
  const { error } = await storage.storage.from(getAttachmentBucketName()).remove([storagePath]);
  if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível remover o arquivo do armazenamento. Tente novamente." });
}

async function deleteAttachmentRecord(db: AttachmentDb, id: string, userId: number) {
  await db.delete(taskAttachments).where(and(eq(taskAttachments.id, id), eq(taskAttachments.userId, userId)));
}

export function createTaskAttachmentService(overrides?: AttachmentDependencies) {
  if (process.env.NODE_ENV === "production" && overrides) {
    throw new Error("Overrides de dependência não são permitidos em produção");
  }
  const deps: AttachmentDependencies = overrides ?? { getDb, getStorage: getAttachmentStorage };
  const makeId = deps.makeId ?? randomUUID;

  return {
    isConfigured: () => Boolean(deps.getStorage()),

    async createUploadUrl(userId: number, input: { taskId: number; originalName: string; mimeType: string; sizeBytes: number }) {
      const storage = getConfiguredStorage(deps.getStorage);
      const metadata = validateAttachmentMetadata(input);
      const db = await getDatabase(deps.getDb);
      await assertOwnedTask(db, userId, input.taskId);
      const id = makeId();
      const storagePath = buildAttachmentStoragePath(userId, input.taskId, id);

      try {
        await db.transaction(async tx => {
          const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update").limit(1);
          if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada." });
          const [usage] = await tx.select({ total: sql<number>`coalesce(sum(${taskAttachments.sizeBytes}), 0)` })
            .from(taskAttachments).where(eq(taskAttachments.userId, userId));
          const usedBytes = Number(usage?.total ?? 0);
          const available = remainingQuotaBytes(usedBytes);
          if (metadata.sizeBytes > available) {
            const remainingMb = (available / (1024 * 1024)).toFixed(2);
            throw new TRPCError({
              code: "PAYLOAD_TOO_LARGE",
              message: `A conta atingiu o limite de 100 MB para anexos. Espaço disponível: ${remainingMb} MB.`,
            });
          }
          await tx.insert(taskAttachments).values({
            id,
            taskId: input.taskId,
            userId,
            storagePath,
            originalName: metadata.originalName,
            mimeType: metadata.mimeType,
            sizeBytes: metadata.sizeBytes,
            status: "pending",
          });
        });
      } catch (error) {
        throw error;
      }

      const { data, error } = await storage.storage.from(getAttachmentBucketName())
        .createSignedUploadUrl(storagePath, { upsert: false });
      if (error || !data?.signedUrl) {
        await deleteAttachmentRecord(db, id, userId);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível preparar o envio do arquivo. Tente novamente." });
      }
      // O Supabase fixa em 2h a validade das Signed Upload URLs; o SDK não oferece expiresIn.
      return { attachmentId: id, signedUrl: data.signedUrl, mimeType: metadata.mimeType };
    },

    async confirm(userId: number, attachmentId: string) {
      const storage = getConfiguredStorage(deps.getStorage);
      const db = await getDatabase(deps.getDb);
      const attachment = await getOwnedAttachment(db, userId, attachmentId);
      if (attachment.status === "confirmed") return { success: true };

      const pieces = attachment.storagePath.split("/");
      const objectName = pieces.pop() ?? "";
      const folder = pieces.join("/");
      const { data, error } = await storage.storage.from(getAttachmentBucketName()).list(folder, { search: objectName, limit: 20 });
      const object = !error ? data?.find(item => item.name === objectName) : undefined;
      const actualSize = Number(object?.metadata?.size ?? object?.metadata?.contentLength ?? NaN);
      const actualMimeType = String(object?.metadata?.mimetype ?? object?.metadata?.contentType ?? "").trim().toLowerCase();
      const valid = Boolean(object)
        && Number.isSafeInteger(actualSize)
        && actualSize > 0
        && actualSize <= MAX_ATTACHMENT_BYTES
        && actualSize === attachment.sizeBytes
        && isAllowedAttachmentMimeType(actualMimeType)
        && actualMimeType === attachment.mimeType;

      if (!valid) {
        await removeObject(storage, attachment.storagePath);
        await deleteAttachmentRecord(db, attachment.id, userId);
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error
            ? "Não foi possível verificar o arquivo enviado. O envio foi cancelado; tente novamente."
            : !object
              ? "O arquivo enviado não foi encontrado. A reserva foi cancelada; envie novamente."
              : "O arquivo enviado não corresponde ao tipo ou tamanho informado. Ele foi removido; envie novamente.",
        });
      }

      await db.update(taskAttachments).set({ status: "confirmed" })
        .where(and(eq(taskAttachments.id, attachment.id), eq(taskAttachments.userId, userId), eq(taskAttachments.status, "pending")));
      return { success: true };
    },

    async list(userId: number, taskId: number) {
      const db = await getDatabase(deps.getDb);
      await assertOwnedTask(db, userId, taskId);
      return db.select({
        id: taskAttachments.id,
        taskId: taskAttachments.taskId,
        originalName: taskAttachments.originalName,
        mimeType: taskAttachments.mimeType,
        sizeBytes: taskAttachments.sizeBytes,
        createdAt: taskAttachments.createdAt,
      }).from(taskAttachments)
        .where(and(eq(taskAttachments.userId, userId), eq(taskAttachments.taskId, taskId), eq(taskAttachments.status, "confirmed")))
        .orderBy(taskAttachments.createdAt);
    },

    async getDownloadUrl(userId: number, attachmentId: string) {
      const storage = getConfiguredStorage(deps.getStorage);
      const db = await getDatabase(deps.getDb);
      const attachment = await getOwnedAttachment(db, userId, attachmentId);
      if (attachment.status !== "confirmed") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O anexo ainda não foi confirmado." });
      const { data, error } = await storage.storage.from(getAttachmentBucketName()).createSignedUrl(
        attachment.storagePath,
        DOWNLOAD_URL_TTL_SECONDS,
        { download: attachment.originalName },
      );
      if (error || !data?.signedUrl) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível gerar o link de download. Tente novamente." });
      return { url: data.signedUrl, expiresIn: DOWNLOAD_URL_TTL_SECONDS, originalName: attachment.originalName };
    },

    async delete(userId: number, attachmentId: string) {
      const storage = getConfiguredStorage(deps.getStorage);
      const db = await getDatabase(deps.getDb);
      const attachment = await getOwnedAttachment(db, userId, attachmentId);
      await removeObject(storage, attachment.storagePath);
      await deleteAttachmentRecord(db, attachment.id, userId);
      return { success: true };
    },

    async cancelUpload(userId: number, attachmentId: string) {
      const storage = getConfiguredStorage(deps.getStorage);
      const db = await getDatabase(deps.getDb);
      const attachment = await getOwnedAttachment(db, userId, attachmentId);
      if (attachment.status !== "pending") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Somente um envio pendente pode ser cancelado." });
      await removeObject(storage, attachment.storagePath);
      await deleteAttachmentRecord(db, attachment.id, userId);
      return { success: true };
    },

    async deleteForTask(userId: number, taskId: number) {
      const db = await getDatabase(deps.getDb);
      await assertOwnedTask(db, userId, taskId);
      const attachments = await db.select({ id: taskAttachments.id, storagePath: taskAttachments.storagePath })
        .from(taskAttachments)
        .where(and(eq(taskAttachments.userId, userId), eq(taskAttachments.taskId, taskId)));
      if (!attachments.length) return { success: true };
      const storage = getConfiguredStorage(deps.getStorage);
      for (const attachment of attachments) await removeObject(storage, attachment.storagePath);
      await db.delete(taskAttachments).where(and(eq(taskAttachments.userId, userId), eq(taskAttachments.taskId, taskId)));
      return { success: true };
    },

    async cleanupOrphans(before: Date) {
      const storage = getConfiguredStorage(deps.getStorage);
      const db = await getDatabase(deps.getDb);
      const stale = await db.select().from(taskAttachments)
        .where(and(eq(taskAttachments.status, "pending"), lt(taskAttachments.createdAt, before)));
      let removed = 0;
      for (const attachment of stale) {
        try {
          const result = await storage.storage.from(getAttachmentBucketName()).remove([attachment.storagePath]);
          if (result.error) continue;
          await db.delete(taskAttachments).where(eq(taskAttachments.id, attachment.id));
          removed += 1;
        } catch (error) {
          console.error("[Attachments] Falha ao limpar pendência antiga", attachment.id, error);
        }
      }
      return { removed };
    },
  };
}

const taskAttachmentService = createTaskAttachmentService();
export const attachmentService = taskAttachmentService;
export function attachmentsConfigured() {
  return taskAttachmentService.isConfigured();
}
