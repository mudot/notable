import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPgliteTestDb } from "./testDb";
import { eq } from "drizzle-orm";
import { appRouter } from "./routers";
import { closeDbForTests } from "./db";
import { users, tasks, taskAttachments, googleCalendarConnections, taskCalendarEvents } from "../drizzle/schema";
import { createTaskAttachmentService } from "./taskAttachments";
import { syncTaskToGoogleCalendar, removeTaskFromGoogleCalendar } from "./googleCalendarService";
import { encryptGoogleToken, GOOGLE_CALENDAR_SCOPES } from "./googleCalendar";
import type { TrpcContext } from "./_core/context";
import { nextRecurrenceDate } from "../shared/taskRecurrence";

const describeDb = describe;
const TEST_SECRET = "smoke-only-encryption-key";

describeDb("Fumaça integrada da jornada Notable Tasks (PGlite em memória)", () => {
  let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
  let userId: number;
  let context: TrpcContext;
  let oldEnv: Record<string, string | undefined> = {};

  function restoreEnv() {
    for (const [key, value] of Object.entries(oldEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }

  async function reset() {
    await db.delete(taskCalendarEvents); await db.delete(taskAttachments); await db.delete(googleCalendarConnections); await db.delete(tasks); await db.delete(users);
    const openId = `smoke-${process.pid}-${Date.now()}`;
    const [row] = await db.insert(users).values({ openId, name: "Smoke Test" }).returning({ id: users.id });
    userId = row.id;
    context = { user: { id: userId, openId, name: "Smoke Test", email: null, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }, req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"] };
  }

  beforeAll(async () => {
    for (const key of ["MANUS_JWT_SECRET", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET"]) oldEnv[key] = process.env[key];
    process.env.MANUS_JWT_SECRET = TEST_SECRET;
    process.env.GOOGLE_CALENDAR_CLIENT_ID = "smoke-client";
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "smoke-secret";
    db = await createPgliteTestDb();
    await reset();
  }, 60_000);

  afterAll(async () => {
    try { await closeDbForTests().catch(() => undefined); }
    finally { restoreEnv(); vi.unstubAllGlobals(); }
  }, 30_000);

  it("cria recorrência, anexa arquivo, sincroniza, conclui e limpa evento remoto", async () => {
    const caller = appRouter.createCaller(context);
    const dueAt = new Date("2026-12-10T10:00:00.000Z");
    const created = await caller.task.create({ title: "Smoke tarefa semanal", description: "Fluxo fim a fim", dueAt, priority: "high", status: "todo", recurrenceRule: { frequency: "weekly", interval: 1, daysOfWeek: [4] } });
    const taskId = created.id;

    const objects = new Map<string, { name: string; metadata: { size: number; mimetype: string } }>();
    const storage = { storage: { from: () => ({
      createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/upload?path=${encodeURIComponent(path)}` }, error: null }),
      list: async (folder: string, options?: { search?: string }) => ({ data: [...objects].filter(([key]) => key.startsWith(`${folder}/`)).map(([, value]) => value).filter(value => !options?.search || value.name === options.search), error: null }),
      remove: async (paths: string[]) => { for (const path of paths) objects.delete(path); return { data: [], error: null }; },
      createSignedUrl: async () => ({ data: { signedUrl: "https://storage.test/download" }, error: null }),
    }) } } as never;
    const attachmentService = createTaskAttachmentService({ getDb: async () => db, getStorage: () => storage });
    const upload = await attachmentService.createUploadUrl(userId, { taskId, originalName: "evidencia.pdf", mimeType: "application/pdf", sizeBytes: 512 });
    const storagePath = decodeURIComponent(new URL(upload.signedUrl).searchParams.get("path")!);
    vi.stubGlobal("fetch", vi.fn(async () => { objects.set(storagePath, { name: storagePath.split("/").at(-1)!, metadata: { size: 512, mimetype: "application/pdf" } }); return new Response(null, { status: 200 }); }));
    await fetch(upload.signedUrl, { method: "PUT", headers: { "Content-Type": upload.mimeType }, body: new Uint8Array(512) });
    await attachmentService.confirm(userId, upload.attachmentId);
    expect(await attachmentService.list(userId, taskId)).toHaveLength(1);

    await db.insert(googleCalendarConnections).values({ userId, accessTokenCiphertext: encryptGoogleToken("smoke-access"), refreshTokenCiphertext: encryptGoogleToken("smoke-refresh"), expiresAt: new Date(Date.now() + 3600000), scope: GOOGLE_CALENDAR_SCOPES.join(" ") });
    const googleFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => init?.method === "DELETE" ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ id: "smoke-event-1" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const synced = await syncTaskToGoogleCalendar(userId, taskId, { fetchImpl: googleFetch as typeof fetch });
    expect(synced).toMatchObject({ success: true, eventId: "smoke-event-1", updated: false });
    expect(await db.select().from(taskCalendarEvents).where(eq(taskCalendarEvents.taskId, taskId))).toHaveLength(1);

    await caller.task.setStatus({ id: taskId, status: "done" });
    const occurrences = await db.select().from(tasks).where(eq(tasks.parentTaskId, taskId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ status: "todo", title: "Smoke tarefa semanal" });
    await removeTaskFromGoogleCalendar(userId, taskId, { fetchImpl: googleFetch as typeof fetch });
    expect(await db.select().from(taskCalendarEvents).where(eq(taskCalendarEvents.taskId, taskId))).toHaveLength(0);
    expect(googleFetch).toHaveBeenCalledTimes(2);
  });

  it("mantém filha órfã segura ao excluir tarefa pai pela FK SET NULL", async () => {
    const [parent] = await db.insert(tasks).values({ userId, title: "Pai", priority: "medium", status: "done" }).returning({ id: tasks.id });
    const [child] = await db.insert(tasks).values({ userId, title: "Filha", priority: "medium", status: "todo", parentTaskId: parent.id }).returning({ id: tasks.id });
    await db.delete(tasks).where(eq(tasks.id, parent.id));
    const [survivor] = await db.select().from(tasks).where(eq(tasks.id, child.id));
    expect(survivor).toMatchObject({ title: "Filha", parentTaskId: null });
  });

  it("impede que um usuário sincronize a tarefa pertencente a outra conta", async () => {
    const [other] = await db.insert(users).values({ openId: `other-${Date.now()}` }).returning({ id: tasks.id });
    const [task] = await db.insert(tasks).values({ userId: other.id, title: "Privada", dueAt: new Date("2026-12-12T10:00:00Z"), priority: "medium", status: "todo" }).returning({ id: tasks.id });
    const fetchMock = vi.fn();
    await expect(syncTaskToGoogleCalendar(userId, task.id, { fetchImpl: fetchMock as typeof fetch })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("encerra a série quando alcança o máximo de ocorrências", () => {
    const rule = { frequency: "daily" as const, interval: 1, maxOccurrences: 2, occurrence: 2, anchorDueAt: "2026-12-01T10:00:00.000Z" };
    expect(nextRecurrenceDate(rule, new Date("2026-12-02T10:00:00.000Z"))).toBeNull();
  });
});
