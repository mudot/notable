import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createClient } from "@supabase/supabase-js";
import { scans } from "../drizzle/schema";
import { getDb } from "./db";

export const MAX_SCAN_BYTES = 25 * 1024 * 1024;
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const bucket = () => process.env.SUPABASE_STORAGE_BUCKET?.trim() || "notable-task-attachments";

export function scannerErrorDetails(error: unknown) {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const rawMessage = error instanceof Error ? error.message : typeof value.message === "string" ? value.message : String(error);
  const message = rawMessage
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[JWT REDACTED]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/gi, "[SUPABASE KEY REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^/\s@]+@/gi, "$1[DB CREDENTIALS REDACTED]@")
    .replace(/([?&](?:access_token|refresh_token|token|apikey|api_key|password|secret)=)[^&\s]+/gi, "$1[REDACTED]")
    .slice(0, 500);
  const errorType = error instanceof Error ? error.name : typeof error;
  const code = typeof value.code === "string" || typeof value.code === "number" ? value.code : null;
  const status = typeof value.status === "number" ? value.status : typeof value.statusCode === "number" ? value.statusCode : null;
  return { errorType, message, code, status };
}

function storage() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Scanner não configurado neste ambiente." });
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(bucket());
}

async function db() {
  const value = await getDb();
  if (!value) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." });
  return value;
}

export function detectScanMimeType(buffer: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function safeFileName(name: string) {
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").split(/[\\/]/).pop()?.trim().slice(0, 255) ?? "";
  if (!cleaned) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe um nome de arquivo válido." });
  return cleaned;
}

function defaultScanTitle() {
  return `Scan_${new Date().toISOString().slice(0, 10)}`;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export const scanService = {
  async create(userId: number, input: { name: string; mimeType: string; sizeBytes: number }, subject: string) {
    if (!subject || subject.includes("/") || subject === "." || subject === "..") {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Identidade Supabase inválida para o upload." });
    }
    if (!/^image\/(jpeg|png|webp)$/.test(input.mimeType) || input.sizeBytes < 1 || input.sizeBytes > MAX_SCAN_BYTES) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Use JPG, PNG ou WebP até 25 MB." });
    }
    const id = randomUUID();
    const path = `${subject}/scans/${id}`;
    const store = storage();
    const { data, error } = await store.createSignedUploadUrl(path, { upsert: false });
    if (error || !data?.signedUrl) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível preparar o envio." });
    }
    const database = await db();
    await database.insert(scans).values({
      id, userId, storagePath: path, name: safeFileName(input.name), mimeType: input.mimeType, sizeBytes: input.sizeBytes,
    });
    return { id, signedUrl: data.signedUrl, path: data.path, token: data.token };
  },

  async uploadFile(userId: number, subject: string, input: { originalName: string; title?: string; mimeType: string; buffer: Buffer }) {
    if (!isUuid(subject)) throw new TRPCError({ code: "UNAUTHORIZED", message: "Identidade Supabase inválida para o upload." });
    const fileName = safeFileName(input.title?.trim() || defaultScanTitle());
    const detectedMime = detectScanMimeType(input.buffer);
    if (!input.buffer.length || input.buffer.length > MAX_SCAN_BYTES) {
      throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "A imagem deve ter entre 1 byte e 25 MB." });
    }
    if (!detectedMime || detectedMime !== input.mimeType.toLowerCase()) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Envie uma imagem JPG, PNG ou WebP válida." });
    }

    const id = randomUUID();
    const path = `${subject}/scans/${id}`;
    const store = storage();
    try {
      const { error: uploadError } = await store.upload(path, input.buffer, { contentType: detectedMime, upsert: false });
      if (uploadError) throw uploadError;
    } catch (error) {
      console.error("[scanner-upload] Supabase Storage upload failed", scannerErrorDetails(error));
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar a imagem.", cause: error });
    }

    let database: Awaited<ReturnType<typeof db>> | undefined;
    let recordCreated = false;
    try {
      database = await db();
      try {
        await database.insert(scans).values({
          id, userId, storagePath: path, name: fileName, mimeType: detectedMime, sizeBytes: input.buffer.length,
        });
      } catch (error) {
        console.error("[scanner-upload] PostgreSQL scans insert failed", scannerErrorDetails(error));
        throw error;
      }
      recordCreated = true;
      try {
        const { data, error } = await store.createSignedUrl(path, DOWNLOAD_URL_TTL_SECONDS);
        if (error || !data?.signedUrl) throw error ?? new Error("No signed URL returned by Supabase Storage");
        return { id, name: fileName, mimeType: detectedMime, sizeBytes: input.buffer.length, downloadUrl: data.signedUrl };
      } catch (error) {
        console.error("[scanner-upload] Supabase Storage signed URL failed", scannerErrorDetails(error));
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "A imagem foi guardada, mas não foi possível gerar o link de acesso.", cause: error });
      }
    } catch (error) {
      if (recordCreated && database) await database.delete(scans).where(eq(scans.id, id)).catch(() => undefined);
      await store.remove([path]).catch(() => undefined);
      throw error;
    }
  },

  async confirm(userId: number, id: string) {
    const database = await db();
    const [row] = await database.select().from(scans).where(and(eq(scans.id, id), eq(scans.userId, userId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Digitalização não encontrada." });
    const parts = row.storagePath.split("/");
    const objectName = parts.pop()!;
    const folder = parts.join("/");
    const { data, error } = await storage().list(folder, { search: objectName, limit: 20 });
    const object = data?.find(item => item.name === objectName);
    const size = Number(object?.metadata?.size ?? object?.metadata?.contentLength);
    const mime = String(object?.metadata?.mimetype ?? object?.metadata?.contentType ?? "").toLowerCase();
    if (error || !object || size !== row.sizeBytes || mime !== row.mimeType) {
      await storage().remove([row.storagePath]);
      await database.delete(scans).where(eq(scans.id, id));
      throw new TRPCError({ code: "BAD_REQUEST", message: "O arquivo não corresponde ao tipo ou tamanho declarado e foi removido." });
    }
    return { success: true };
  },

  async list(userId: number) {
    return (await db()).select({
      id: scans.id, name: scans.name, mimeType: scans.mimeType, sizeBytes: scans.sizeBytes,
      ocrText: scans.ocrText, createdAt: scans.createdAt,
    }).from(scans).where(eq(scans.userId, userId)).orderBy(desc(scans.createdAt));
  },

  async rename(userId: number, id: string, name: string) {
    await (await db()).update(scans).set({ name: name.slice(0, 255) }).where(and(eq(scans.id, id), eq(scans.userId, userId)));
    return { success: true };
  },

  async saveOcrText(userId: number, id: string, ocrText: string) {
    const database = await db();
    const [row] = await database.select({ id: scans.id }).from(scans)
      .where(and(eq(scans.id, id), eq(scans.userId, userId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Digitalização não encontrada." });
    await database.update(scans).set({ ocrText: ocrText.slice(0, 100000) })
      .where(and(eq(scans.id, id), eq(scans.userId, userId)));
    return { success: true };
  },

  async remove(userId: number, id: string) {
    const database = await db();
    const [row] = await database.select().from(scans).where(and(eq(scans.id, id), eq(scans.userId, userId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Digitalização não encontrada." });
    const { error } = await storage().remove([row.storagePath]);
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível excluir a imagem." });
    await database.delete(scans).where(eq(scans.id, id));
    return { success: true };
  },

  async cancel(userId: number, id: string) {
    const database = await db();
    const [row] = await database.select().from(scans).where(and(eq(scans.id, id), eq(scans.userId, userId))).limit(1);
    if (!row) return { success: true };
    const { error } = await storage().remove([row.storagePath]);
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível limpar o envio incompleto." });
    await database.delete(scans).where(eq(scans.id, id));
    return { success: true };
  },

  async download(userId: number, id: string) {
    const [row] = await (await db()).select().from(scans)
      .where(and(eq(scans.id, id), eq(scans.userId, userId))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Digitalização não encontrada." });
    const { data, error } = await storage().createSignedUrl(row.storagePath, DOWNLOAD_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível abrir a imagem." });
    return { url: data.signedUrl };
  },
};
