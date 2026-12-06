import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { notifications, teamAttachments, teamMembers, teamTasks, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

const signedUpload = vi.fn(async () => ({ data: { signedUrl: "https://storage.invalid/upload" }, error: null }));
const storageList = vi.fn(async () => ({ data: [{ name: "mock-id", metadata: { size: 123, mimetype: "image/png" } }], error: null }));
const signedDownload = vi.fn(async () => ({ data: { signedUrl: "https://storage.invalid/download" }, error: null }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: { from: () => ({ createSignedUploadUrl: signedUpload, list: storageList, createSignedUrl: signedDownload, remove: vi.fn(async () => ({ error: null })) }) } }) }));

const actors: { id: number; openId: string; email: string; name: string }[] = [];
describe("Fase 4 de Grupos (PGlite + Storage mock)", () => {
 let db: any;
 const caller = (p?: typeof actors[number]) => appRouter.createCaller({ user: p ? { ...p, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null, req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"] } as TrpcContext);
 const person = async (key: string) => { const [p] = await db.insert(users).values({ openId: `phase4-${process.pid}-${key}`, name: key, email: `${key}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name }); actors.push(p); return p; };
 beforeAll(async () => { process.env.SUPABASE_URL = "https://mock.supabase.co"; process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only"; db = await createPgliteTestDb(); }, 60000);
 afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30000);
 it("nega a não membro mural, atividades e anexos", async () => {
  const owner = await person("owner"), outsider = await person("outsider"); const group = await caller(owner).team.create({ name: "Privado" });
  await expect(caller(outsider).team.feed.list({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(caller(outsider).team.activity.list({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(caller(outsider).team.attachments.list({ teamId: group.id, taskId: 999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
 });
 it("notifica o responsável da tarefa sem notificar o criador", async () => {
  const owner = await person("task-owner"), member = await person("task-assignee"); const group = await caller(owner).team.create({ name: "Avisos" });
  await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" });
  const created = await caller(owner).team.tasks.create({ teamId: group.id, title: "Entregar relatório", assigneeId: member.id });
  expect(created.id).toBeTruthy();
  const rows = await db.select({ userId: notifications.userId, title: notifications.title }).from(notifications);
  expect(rows).toEqual([expect.objectContaining({ userId: member.id, title: expect.any(String) })]);
  expect(rows.some((r: {userId:number}) => r.userId === owner.id)).toBe(false);
 });
 it("cria e conclui subtarefa, validando responsável do grupo", async () => {
  const owner = await person("subtask-owner"), member = await person("subtask-member"), outsider = await person("subtask-outsider"); const group = await caller(owner).team.create({ name: "Checklist" });
  await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" }); const task = await caller(owner).team.tasks.create({ teamId: group.id, title: "Preparar evento" });
  const sub = await caller(owner).team.subtasks.create({ teamId: group.id, taskId: task.id, title: "Reservar sala", assigneeId: member.id });
  await expect(caller(owner).team.subtasks.create({ teamId: group.id, taskId: task.id, title: "Inválida", assigneeId: outsider.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await caller(member).team.subtasks.update({ teamId: group.id, id: sub.id, isCompleted: true });
  expect(await caller(owner).team.subtasks.list({ teamId: group.id, taskId: task.id })).toEqual([expect.objectContaining({ id: sub.id, isCompleted: true, assigneeId: member.id })]);
 });
 it("gera URL assinada e grava metadados pendentes sem chamar Storage real", async () => {
  signedUpload.mockClear();
  const owner = await person("attachment-owner"); const group = await caller(owner).team.create({ name: "Arquivos" }); const task = await caller(owner).team.tasks.create({ teamId: group.id, title: "Anexar imagem" });
  const upload = await caller(owner).team.attachments.createUploadUrl({ teamId: group.id, taskId: task.id, fileName: "foto.png", fileType: "image/png", sizeBytes: 123 });
  expect(upload.signedUrl).toBe("https://storage.invalid/upload"); expect(signedUpload).toHaveBeenCalledOnce();
  const row = (await db.select().from(teamAttachments))[0]; expect(row).toMatchObject({ teamId: group.id, taskId: task.id, uploaderId: owner.id, fileName: "foto.png", fileType: "image/png", sizeBytes: 123, status: "pending" });
 });
});
