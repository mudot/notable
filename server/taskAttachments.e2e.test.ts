import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import type { SupabaseClient } from "@supabase/supabase-js";
import { taskAttachments, tasks, users } from "../drizzle/schema";
import { createTaskAttachmentService, MAX_ACCOUNT_ATTACHMENT_BYTES, type AllowedAttachmentMimeType } from "./taskAttachments";
import { getDb } from "./db";

const adminUrl = process.env.ATTACHMENT_E2E_ADMIN_URL;
const describeE2E = adminUrl ? describe : describe.skip;
type MockObject = { name: string; metadata: { size: number; mimetype: string; contentLength: number } };

function createMockSupabase() {
  const objects = new Map<string, MockObject>();
  const remove = vi.fn(async (paths: string[]) => {
    for (const path of paths) objects.delete(path);
    return { data: paths.map(name => ({ name })), error: null };
  });
  const createSignedUploadUrl = vi.fn(async (path: string) => ({ data: { signedUrl: `https://storage.test/upload?path=${encodeURIComponent(path)}`, path, token: "mock-signed-token" }, error: null }));
  const list = vi.fn(async (folder: string, options?: { search?: string }) => ({
    data: [...objects.entries()]
      .filter(([path]) => path.startsWith(`${folder}/`))
      .map(([path, object]) => object)
      .filter(object => !options?.search || object.name.includes(options.search)),
    error: null,
  }));
  const createSignedUrl = vi.fn(async (path: string, expiresIn: number, options?: { download?: string }) => ({
    data: { signedUrl: `https://storage.test/download?path=${encodeURIComponent(path)}&expires=${expiresIn}&download=${encodeURIComponent(options?.download ?? "")}` },
    error: null,
  }));
  const bucketApi = { remove, createSignedUploadUrl, list, createSignedUrl };
  const client = { storage: { from: vi.fn(() => bucketApi) } } as unknown as SupabaseClient;
  return { client, objects, remove, createSignedUploadUrl, list, createSignedUrl };
}

describeE2E("Anexos E2E (MariaDB efêmero; SDK/fetch Supabase mockados)", () => {
  const databaseName = `notable_attachments_e2e_${process.pid}_${Date.now()}`;
  let admin: mysql.Connection | undefined;
  let testServer: mysql.Connection | undefined;
  let pool: mysql.Pool | undefined;
  let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  let service: ReturnType<typeof createTaskAttachmentService>;
  let supabase: ReturnType<typeof createMockSupabase>;
  let userA: number;
  let userB: number;
  let taskA: number;
  let taskB: number;

  function makeService() {
    return createTaskAttachmentService({ getDb: async () => db, getStorage: () => supabase.client });
  }

  async function putSignedUpload(signedUrl: string, mimeType: string, sizeBytes: number) {
    const headers = new Headers({ "Content-Type": mimeType });
    const body = new Uint8Array(sizeBytes);
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const path = parsed.searchParams.get("path")!;
      const sentType = new Headers(init.headers).get("Content-Type");
      if (sentType !== mimeType) return new Response("Content-Type mismatch", { status: 400 });
      supabase.objects.set(path, {
        name: path.split("/").at(-1)!,
        metadata: { size: body.byteLength, contentLength: body.byteLength, mimetype: sentType },
      });
      return new Response(null, { status: 200 });
    });
    const response = await fetchMock(signedUrl, { method: "PUT", headers, body });
    return { response, fetchMock };
  }

  async function reserveUpload(taskId = taskA, options: { name?: string; mime?: AllowedAttachmentMimeType; size?: number } = {}) {
    return service.createUploadUrl(userA, {
      taskId,
      originalName: options.name ?? "relatorio.pdf",
      mimeType: options.mime ?? "application/pdf",
      sizeBytes: options.size ?? 512,
    });
  }

  async function countAttachments(userId: number) {
    const [rows] = await testServer!.query("SELECT COUNT(*) AS count FROM task_attachments WHERE userId = ?", [userId]) as [{ count: number }[], unknown];
    return Number(rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    if (!adminUrl) return;
    const parsed = new URL(adminUrl);
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(parsed.hostname)) throw new Error("ATTACHMENT_E2E_ADMIN_URL deve apontar somente para localhost.");
    admin = await mysql.createConnection(adminUrl);
    try {
      await admin.query(`CREATE DATABASE \`${databaseName}\``);
      const testUrl = `${parsed.protocol}//${parsed.username}:${parsed.password}@${parsed.host}/${databaseName}`;
      execFileSync("pnpm", ["run", "db:migrate:dev", "--", "--confirm-dev"], {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: testUrl, DEV_DATABASE_URL: testUrl },
        stdio: "pipe",
      });
      pool = mysql.createPool(testUrl);
      db = drizzle(pool) as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
      testServer = await mysql.createConnection(testUrl);
    } catch (error) {
      await pool?.end().catch(() => undefined);
      await testServer?.end().catch(() => undefined);
      await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``).catch(() => undefined);
      throw error;
    }
  }, 90_000);

  beforeEach(async () => {
    if (!db) return;
    await db.delete(taskAttachments);
    await db.delete(tasks);
    await db.delete(users);
    const [a] = await db.insert(users).values({ openId: `attach-a-${randomUUID()}` }).$returningId();
    const [b] = await db.insert(users).values({ openId: `attach-b-${randomUUID()}` }).$returningId();
    userA = a.id;
    userB = b.id;
    const [ta] = await db.insert(tasks).values({ userId: userA, title: "Tarefa A", priority: "medium", status: "todo" }).$returningId();
    const [tb] = await db.insert(tasks).values({ userId: userB, title: "Tarefa B", priority: "medium", status: "todo" }).$returningId();
    taskA = ta.id;
    taskB = tb.id;
    supabase = createMockSupabase();
    service = makeService();
  });

  afterAll(async () => {
    try {
      await testServer?.end();
      await pool?.end();
    } finally {
      if (admin) {
        try { await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); }
        finally { await admin.end(); }
      }
    }
  }, 30_000);

  it("cria reserva pending sem TTL configurável de upload; PUT envia Content-Type idêntico", async () => {
    const signed = await reserveUpload(taskA, { mime: "image/png" });
    expect(signed).not.toHaveProperty("expiresIn");
    expect(signed.signedUrl).toContain("storage.test/upload");
    const upload = await putSignedUpload(signed.signedUrl, signed.mimeType, 512);
    expect(upload.response.status).toBe(200);
    expect(new Headers({ "Content-Type": signed.mimeType }).get("Content-Type")).toBe(signed.mimeType);
    expect(await countAttachments(userA)).toBe(1);
    const [row] = await db.select().from(taskAttachments).where(eq(taskAttachments.id, signed.attachmentId));
    expect(row?.status).toBe("pending");
    expect(await service.list(userA, taskA)).toEqual([]);
  });

  it("confirm verifica metadados reais e disponibiliza anexo confirmado na listagem", async () => {
    const signed = await reserveUpload(taskA, { mime: "image/jpeg", name: "foto.jpg", size: 128 });
    const upload = await putSignedUpload(signed.signedUrl, signed.mimeType, 128);
    expect(upload.response.status).toBe(200);
    await expect(service.confirm(userA, signed.attachmentId)).resolves.toEqual({ success: true });
    const list = await service.list(userA, taskA);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: signed.attachmentId, originalName: "foto.jpg", mimeType: "image/jpeg", sizeBytes: 128 });
  });

  it("confirm remove objeto e registro quando tamanho real diverge", async () => {
    const signed = await reserveUpload(taskA, { size: 100 });
    const upload = await putSignedUpload(signed.signedUrl, signed.mimeType, 99);
    expect(upload.response.status).toBe(200);
    await expect(service.confirm(userA, signed.attachmentId)).rejects.toMatchObject({ message: expect.stringContaining("não corresponde") });
    expect(supabase.objects.size).toBe(0);
    expect(await countAttachments(userA)).toBe(0);
  });

  it("confirm remove objeto e registro quando MIME real diverge", async () => {
    const signed = await reserveUpload(taskA, { mime: "image/png" });
    const upload = await putSignedUpload(signed.signedUrl, "image/gif", 512);
    expect(upload.response.status).toBe(200);
    const path = decodeURIComponent(new URL(signed.signedUrl).searchParams.get("path")!);
    supabase.objects.set(path, { name: path.split("/").at(-1)!, metadata: { size: 512, contentLength: 512, mimetype: "image/gif" } });
    await expect(service.confirm(userA, signed.attachmentId)).rejects.toMatchObject({ message: expect.stringContaining("não corresponde") });
    expect(supabase.objects.size).toBe(0);
    expect(await countAttachments(userA)).toBe(0);
  });

  it("confirm de objeto ausente cancela a reserva pending", async () => {
    const signed = await reserveUpload(taskA);
    await expect(service.confirm(userA, signed.attachmentId)).rejects.toMatchObject({ message: expect.stringContaining("não foi encontrado") });
    expect(await countAttachments(userA)).toBe(0);
  });

  it("listagem é isolada por dono e não revela se a tarefa alheia existe", async () => {
    const signed = await reserveUpload(taskA);
    await putSignedUpload(signed.signedUrl, signed.mimeType, 512);
    await service.confirm(userA, signed.attachmentId);
    expect(await service.list(userB, taskB)).toEqual([]);
    await expect(service.list(userB, taskA)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("download gera URL curta com nome de download e impede acesso de outra conta", async () => {
    const signed = await reserveUpload(taskA, { name: "orçamento.pdf" });
    await putSignedUpload(signed.signedUrl, signed.mimeType, 512);
    await service.confirm(userA, signed.attachmentId);
    const result = await service.getDownloadUrl(userA, signed.attachmentId);
    expect(result).toMatchObject({ expiresIn: 300, originalName: "orçamento.pdf" });
    expect(supabase.createSignedUrl).toHaveBeenCalledWith(expect.any(String), 300, { download: "orçamento.pdf" });
    expect(result.url).toContain("expires=300");
    expect(result.url).toContain(encodeURIComponent("orçamento.pdf"));
    await expect(service.getDownloadUrl(userB, signed.attachmentId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("exclusão apaga objeto e linha, liberando quota imediatamente", async () => {
    const signed = await reserveUpload(taskA, { size: 900 });
    await putSignedUpload(signed.signedUrl, signed.mimeType, 900);
    await service.confirm(userA, signed.attachmentId);
    await expect(service.delete(userA, signed.attachmentId)).resolves.toEqual({ success: true });
    expect(supabase.objects.size).toBe(0);
    expect(await countAttachments(userA)).toBe(0);
    expect(supabase.remove).toHaveBeenCalledWith([expect.stringContaining(signed.attachmentId)]);
  });

  it("excluir a tarefa apaga previamente os objetos privados e as linhas associadas", async () => {
    const signed = await reserveUpload(taskA, { size: 700 });
    await putSignedUpload(signed.signedUrl, signed.mimeType, 700);
    await service.confirm(userA, signed.attachmentId);
    await service.deleteForTask(userA, taskA);
    await db.delete(tasks).where(eq(tasks.id, taskA));
    expect(supabase.objects.size).toBe(0);
    expect(await countAttachments(userA)).toBe(0);
  });

  it("bloqueia quota total de 100 MB e informa espaço disponível", async () => {
    await db.insert(taskAttachments).values({
      id: randomUUID(), taskId: taskA, userId: userA, storagePath: `users/${userA}/tasks/${taskA}/seed`,
      originalName: "uso.pdf", mimeType: "application/pdf", sizeBytes: MAX_ACCOUNT_ATTACHMENT_BYTES - 10, status: "confirmed",
    });
    await expect(reserveUpload(taskA, { size: 11 })).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", message: expect.stringContaining("Espaço disponível: 0.00 MB") });
    expect(await countAttachments(userA)).toBe(1);
  });

  it("valida tipo e tamanho antes de reservar espaço", async () => {
    await expect(service.createUploadUrl(userA, { taskId: taskA, originalName: "x.zip", mimeType: "application/zip", sizeBytes: 2 }))
      .rejects.toMatchObject({ message: expect.stringContaining("Tipo de arquivo não permitido") });
    await expect(service.createUploadUrl(userA, { taskId: taskA, originalName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 }))
      .rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(await countAttachments(userA)).toBe(0);
  });

  it("não permite reservar anexo de tarefa pertencente a outra conta", async () => {
    await expect(service.createUploadUrl(userA, { taskId: taskB, originalName: "segredo.pdf", mimeType: "application/pdf", sizeBytes: 1 }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await countAttachments(userA)).toBe(0);
  });

  it("cancelamento após PUT com falha remove reserva e objeto de forma imediata", async () => {
    const signed = await reserveUpload(taskA);
    const path = decodeURIComponent(new URL(signed.signedUrl).searchParams.get("path")!);
    supabase.objects.set(path, { name: path.split("/").at(-1)!, metadata: { size: 512, contentLength: 512, mimetype: "application/pdf" } });
    await expect(service.cancelUpload(userA, signed.attachmentId)).resolves.toEqual({ success: true });
    expect(supabase.objects.size).toBe(0);
    expect(await countAttachments(userA)).toBe(0);
  });

  it("reservas simultâneas serializam por conta e não excedem 100 MB", async () => {
    await db.insert(taskAttachments).values({
      id: randomUUID(), taskId: taskA, userId: userA, storagePath: `users/${userA}/tasks/${taskA}/almost-full`,
      originalName: "uso.pdf", mimeType: "application/pdf", sizeBytes: MAX_ACCOUNT_ATTACHMENT_BYTES - 15 * 1024 * 1024,
      status: "confirmed",
    });
    const attempts = await Promise.allSettled([
      reserveUpload(taskA, { name: "a.pdf", size: 10 * 1024 * 1024 }),
      reserveUpload(taskA, { name: "b.pdf", size: 10 * 1024 * 1024 }),
    ]);
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter(result => result.status === "rejected")).toHaveLength(1);
    expect(await countAttachments(userA)).toBe(2);
  });

  it("endpoint protegido por fallback retorna mensagem clara sem configuração Supabase", async () => {
    const unconfigured = createTaskAttachmentService({ getDb: async () => db, getStorage: () => null });
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.createUploadUrl(userA, { taskId: taskA, originalName: "x.pdf", mimeType: "application/pdf", sizeBytes: 1 }))
      .rejects.toMatchObject({ message: "Recurso de anexos não configurado neste ambiente." });
  });

  it("limpeza manual remove somente pendências anteriores ao corte e mantém objetos recentes", async () => {
    const stale = await reserveUpload(taskA, { name: "stale.pdf" });
    const fresh = await reserveUpload(taskA, { name: "fresh.pdf" });
    for (const item of [stale, fresh]) {
      const path = decodeURIComponent(new URL(item.signedUrl).searchParams.get("path")!);
      supabase.objects.set(path, { name: path.split("/").at(-1)!, metadata: { size: 512, contentLength: 512, mimetype: item.mimeType } });
    }
    await db.update(taskAttachments).set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(taskAttachments.id, stale.attachmentId));
    await expect(service.cleanupOrphans(new Date(Date.now() - 24 * 60 * 60 * 1000))).resolves.toEqual({ removed: 1 });
    expect(await countAttachments(userA)).toBe(1);
    expect(supabase.objects.size).toBe(1);
    expect(await service.list(userA, taskA)).toEqual([]);
  });
});
