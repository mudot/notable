import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

type Person = { id: number; openId: string; email: string; name: string };

describe("Privacidade e compartilhamento de tarefas (PGlite + tRPC)", () => {
  let db: any;
  const callerFor = (person?: Person) => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({ openId: `task-share-${process.pid}-${key}`, name: key, email: `${key}@example.test` })
      .returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };
  const createTask = (caller: ReturnType<typeof callerFor>, title: string) => caller.task.create({
    title, description: "Detalhes privados", contentJson: null, dueAt: null, reminderMinutes: 15,
    priority: "high", status: "todo", categoryId: null, recurrenceRule: null,
  });

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("mantém as tarefas privadas por padrão e oculta a leitura por ID para outras contas", async () => {
    const owner = await addPerson("private-owner");
    const stranger = await addPerson("private-stranger");
    const created = await createTask(callerFor(stranger), "Tarefa do usuário B");
    const privateTask = await createTask(callerFor(owner), "Tarefa privada do usuário A");

    expect(await callerFor(owner).task.list()).toEqual([expect.objectContaining({ id: privateTask.id, userId: owner.id, sharedByName: null })]);
    expect(await callerFor(stranger).task.list()).toEqual([expect.objectContaining({ id: created.id, userId: stranger.id })]);
    await expect(callerFor(stranger).task.getById({ id: privateTask.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor().task.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(callerFor().task.getById({ id: privateTask.id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("compartilha por e-mail apenas leitura, esconde metadados privados e impede todas as mutações do destinatário", async () => {
    const owner = await addPerson("share-owner");
    const recipient = await addPerson("share-recipient");
    const outsider = await addPerson("share-outsider");
    const ownerCaller = callerFor(owner);
    const recipientCaller = callerFor(recipient);
    const task = await createTask(ownerCaller, "Plano compartilhado");

    await expect(recipientCaller.task.getById({ id: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ownerCaller.task.share({ taskId: task.id, email: "missing@example.test" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ownerCaller.task.share({ taskId: task.id, email: owner.email })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await ownerCaller.task.share({ taskId: task.id, email: recipient.email.toUpperCase() })).toEqual({ success: true, alreadyShared: false });
    expect(await ownerCaller.task.share({ taskId: task.id, email: recipient.email })).toEqual({ success: true, alreadyShared: true });

    const received = await recipientCaller.task.list();
    expect(received).toEqual([expect.objectContaining({ id: task.id, title: "Plano compartilhado", sharedByName: owner.name, userId: null, categoryId: null, columnId: null, parentTaskId: null, recurrenceRule: null, reminderMinutes: null })]);
    expect(await recipientCaller.task.getById({ id: task.id })).toMatchObject({ id: task.id, sharedByName: owner.name });
    expect(await ownerCaller.task.list()).toEqual([expect.objectContaining({ id: task.id, userId: owner.id, sharedByName: null })]);
    expect(await ownerCaller.task.shares({ taskId: task.id })).toEqual([expect.objectContaining({ sharedWithUserId: recipient.id, email: recipient.email })]);

    const receivedTask = received[0];
    await expect(recipientCaller.task.update({
      id: task.id, title: "Tentativa de alteração", description: "", contentJson: null, dueAt: null,
      reminderMinutes: 15, priority: "low", status: "done", categoryId: null, recurrenceRule: null,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.task.setStatus({ id: task.id, status: "done" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.task.delete({ id: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.task.shares({ taskId: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.task.share({ taskId: task.id, email: outsider.email })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.subtask.list({ taskId: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const recipientBoard = await recipientCaller.taskBoard.list();
    await expect(recipientCaller.taskBoard.moveTask({ taskId: task.id, columnId: recipientBoard.columns[0].id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(receivedTask.title).toBe("Plano compartilhado");
    expect((await ownerCaller.task.getById({ id: task.id })).title).toBe("Plano compartilhado");
  });

  it("permite somente ao dono revogar acesso e remove a tarefa da lista do destinatário", async () => {
    const owner = await addPerson("unshare-owner");
    const recipient = await addPerson("unshare-recipient");
    const outsider = await addPerson("unshare-outsider");
    const ownerCaller = callerFor(owner);
    const recipientCaller = callerFor(recipient);
    const task = await createTask(ownerCaller, "Acesso revogável");
    await ownerCaller.task.share({ taskId: task.id, email: recipient.email });
    const [share] = await ownerCaller.task.shares({ taskId: task.id });

    await expect(callerFor(outsider).task.unshare({ taskId: task.id, shareId: share.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recipientCaller.task.unshare({ taskId: task.id, shareId: share.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await ownerCaller.task.unshare({ taskId: task.id, shareId: share.id })).toEqual({ success: true, removed: true });
    expect(await recipientCaller.task.list()).toEqual([]);
    await expect(recipientCaller.task.getById({ id: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await ownerCaller.task.list()).toEqual([expect.objectContaining({ id: task.id, title: "Acesso revogável" })]);
  });
});
