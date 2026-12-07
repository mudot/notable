import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { teamExtensions, teamMembers, teamTasks, teamTimeSessions, tasks, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

describe("Permissões de Grupos (tRPC + PGlite)", () => {
  let db: any;
  const principals: { id: number; openId: string; email: string; name: string }[] = [];
  const callerFor = (person?: typeof principals[number]) => appRouter.createCaller({
    user: person ? { id: person.id, openId: person.openId, name: person.name, email: person.email, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (suffix: string) => {
    const [row] = await db.insert(users).values({ openId: `groups-test-${process.pid}-${suffix}`, name: suffix, email: `${suffix}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    const person = { id: row.id, openId: row.openId, email: row.email!, name: row.name! };
    principals.push(person);
    return person;
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("usuário autenticado cria grupo e é adicionado como owner", async () => {
    const owner = await addPerson("owner-create");
    const created = await callerFor(owner).team.create({ name: "Equipe Aurora" });
    expect(created).toMatchObject({ name: "Equipe Aurora", ownerId: owner.id, role: "owner" });
    expect(await callerFor(owner).team.members({ teamId: created.id })).toEqual([expect.objectContaining({ userId: owner.id, role: "owner" })]);
    expect((await callerFor(owner).team.list()).map(item => item.id)).toContain(created.id);
    await expect(callerFor().team.create({ name: "Sem sessão" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("member não pode convidar; owner e admin podem convidar usuário existente", async () => {
    const owner = await addPerson("invite-owner");
    const member = await addPerson("invite-member");
    const admin = await addPerson("invite-admin");
    const invitee1 = await addPerson("invitee-owner");
    const invitee2 = await addPerson("invitee-admin");
    const group = await callerFor(owner).team.create({ name: "Convites" });
    await db.insert(teamMembers).values([{ teamId: group.id, userId: member.id, role: "member" }, { teamId: group.id, userId: admin.id, role: "admin" }]);
    await expect(callerFor(member).team.invite({ teamId: group.id, email: invitee1.email })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(owner).team.invite({ teamId: group.id, email: invitee1.email })).resolves.toMatchObject({ userId: invitee1.id, role: "member" });
    await expect(callerFor(admin).team.invite({ teamId: group.id, email: invitee2.email })).resolves.toMatchObject({ userId: invitee2.id, role: "member" });
    await expect(callerFor(owner).team.invite({ teamId: group.id, email: "absent@example.test" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("nega dados de membros a não membros e a usuários sem sessão", async () => {
    const owner = await addPerson("private-owner");
    const outsider = await addPerson("private-outsider");
    const group = await callerFor(owner).team.create({ name: "Privado" });
    await expect(callerFor(outsider).team.members({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor().team.members({ teamId: group.id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await callerFor(outsider).team.list()).toEqual([]);
  });

  it("owner remove membro; member não remove outros, mas pode sair", async () => {
    const owner = await addPerson("remove-owner");
    const admin = await addPerson("remove-admin");
    const member = await addPerson("remove-member");
    const group = await callerFor(owner).team.create({ name: "Remoções" });
    await db.insert(teamMembers).values([{ teamId: group.id, userId: admin.id, role: "admin" }, { teamId: group.id, userId: member.id, role: "member" }]);
    await expect(callerFor(member).team.removeMember({ teamId: group.id, userId: admin.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(owner).team.removeMember({ teamId: group.id, userId: admin.id })).resolves.toMatchObject({ removedUserId: admin.id, left: false });
    await expect(callerFor(member).team.removeMember({ teamId: group.id })).resolves.toMatchObject({ removedUserId: member.id, left: true });
    await expect(callerFor(owner).team.removeMember({ teamId: group.id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("isola tarefas colaborativas entre grupos e exige responsável membro do grupo", async () => {
    const ownerOne = await addPerson("team-task-owner-one");
    const ownerTwo = await addPerson("team-task-owner-two");
    const outsider = await addPerson("team-task-outsider");
    const first = await callerFor(ownerOne).team.create({ name: "Tarefas privadas A" });
    const second = await callerFor(ownerTwo).team.create({ name: "Tarefas privadas B" });
    const created = await callerFor(ownerOne).team.tasks.create({ teamId: first.id, title: "Revisar proposta", priority: "urgent", assigneeId: ownerOne.id });
    expect(await callerFor(ownerOne).team.tasks.list({ teamId: first.id })).toEqual([expect.objectContaining({ id: created.id, title: "Revisar proposta", priority: "urgent", assigneeName: ownerOne.name })]);
    expect(await callerFor(ownerTwo).team.tasks.list({ teamId: second.id })).toEqual([]);
    await expect(callerFor(ownerTwo).team.tasks.list({ teamId: first.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(outsider).team.tasks.list({ teamId: first.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(ownerOne).team.tasks.create({ teamId: first.id, title: "Atribuição inválida", assigneeId: outsider.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(callerFor().team.tasks.list({ teamId: first.id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("limpa a atribuição quando um membro sai do grupo", async () => {
    const owner = await addPerson("unassign-owner");
    const member = await addPerson("unassign-member");
    const group = await callerFor(owner).team.create({ name: "Saída e responsável" });
    await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" });
    const task = await callerFor(owner).team.tasks.create({ teamId: group.id, title: "Tarefa atribuída", assigneeId: member.id });
    await callerFor(member).team.removeMember({ teamId: group.id });
    await expect(callerFor(owner).team.tasks.list({ teamId: group.id })).resolves.toEqual([expect.objectContaining({ id: task.id, assigneeId: null })]);
  });

  it("compartilha uma cópia de tarefa pessoal sem alterar a origem", async () => {
    const owner = await addPerson("share-personal-owner");
    const group = await callerFor(owner).team.create({ name: "Compartilhamento" });
    const [personal] = await db.insert(tasks).values({ userId: owner.id, title: "Preparar reunião", description: "Levar pauta", priority: "high", status: "in_progress", dueAt: new Date("2026-12-20T15:00:00.000Z") }).returning();
    const shared = await callerFor(owner).team.tasks.sharePersonal({ teamId: group.id, taskId: personal.id });
    expect(shared).toMatchObject({ title: "Preparar reunião" });
    const [copy] = await db.select().from(teamTasks).where(eq(teamTasks.id, shared.id)).limit(1);
    expect(copy).toMatchObject({ teamId: group.id, title: personal.title, description: personal.description, priority: "high", status: "in_progress", dueDate: personal.dueAt, assigneeId: owner.id, createdById: owner.id });
    expect(await callerFor(owner).task.list()).toEqual([expect.objectContaining({ id: personal.id, title: personal.title, description: "Levar pauta", priority: "high", status: "in_progress" })]);
    await expect(callerFor(owner).team.tasks.sharePersonal({ teamId: group.id, taskId: 999999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("permite listar extensões a membros, mas somente owner/admin pode instalar ou remover as allowlisted", async () => {
    const owner = await addPerson("extensions-owner");
    const admin = await addPerson("extensions-admin");
    const member = await addPerson("extensions-member");
    const outsider = await addPerson("extensions-outsider");
    const group = await callerFor(owner).team.create({ name: "Extensões" });
    await db.insert(teamMembers).values([{ teamId: group.id, userId: admin.id, role: "admin" }, { teamId: group.id, userId: member.id, role: "member" }]);

    await expect(callerFor(member).team.extensions.list({ teamId: group.id })).resolves.toEqual([]);
    await expect(callerFor(member).team.extensions.install({ teamId: group.id, extensionId: "time-tracking" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(outsider).team.extensions.list({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(owner).team.extensions.install({ teamId: group.id, extensionId: "unknown-extension" as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(callerFor(admin).team.extensions.install({ teamId: group.id, extensionId: "productivity-dashboard" })).resolves.toMatchObject({ extensionId: "productivity-dashboard", isEnabled: true });
    await expect(callerFor(member).team.extensions.list({ teamId: group.id })).resolves.toEqual([expect.objectContaining({ extensionId: "productivity-dashboard", isEnabled: true })]);
    await expect(callerFor(member).team.extensions.uninstall({ teamId: group.id, extensionId: "productivity-dashboard" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(owner).team.extensions.uninstall({ teamId: group.id, extensionId: "productivity-dashboard" })).resolves.toEqual({ success: true });
    expect(await db.select({ id: teamExtensions.id }).from(teamExtensions).limit(10)).toEqual([]);
  });

  it("mantém no máximo um timer ativo por usuário e alterna a sessão ao iniciar outra tarefa", async () => {
    const owner = await addPerson("timer-owner");
    const group = await callerFor(owner).team.create({ name: "Timer exclusivo" });
    const first = await callerFor(owner).team.tasks.create({ teamId: group.id, title: "Primeira tarefa" });
    const second = await callerFor(owner).team.tasks.create({ teamId: group.id, title: "Segunda tarefa" });

    const firstStart = await callerFor(owner).team.timeTracking.start({ teamId: group.id, taskId: first.id });
    expect(firstStart.alreadyRunning).toBe(false);
    expect(await callerFor(owner).team.timeTracking.start({ teamId: group.id, taskId: first.id })).toMatchObject({ sessionId: firstStart.sessionId, alreadyRunning: true });
    const secondStart = await callerFor(owner).team.timeTracking.start({ teamId: group.id, taskId: second.id });
    expect(secondStart.alreadyRunning).toBe(false);
    const state = await callerFor(owner).team.timeTracking.state({ teamId: group.id });
    expect(state.active).toMatchObject({ id: secondStart.sessionId, taskId: second.id });
    expect(state.recent).toHaveLength(2);
    const rows = await db.select({ id: teamTimeSessions.id, taskId: teamTimeSessions.taskId, endedAt: teamTimeSessions.endedAt }).from(teamTimeSessions).limit(10);
    expect(rows.find((row: { id: number }) => row.id === firstStart.sessionId)?.endedAt).toBeInstanceOf(Date);
    expect(rows.filter((row: { endedAt: Date | null }) => row.endedAt === null)).toEqual([expect.objectContaining({ id: secondStart.sessionId, taskId: second.id })]);
    await expect(callerFor(owner).team.timeTracking.pause({ teamId: group.id })).resolves.toMatchObject({ id: secondStart.sessionId, taskId: second.id, durationSeconds: expect.any(Number) });
    await expect(callerFor(owner).team.timeTracking.state({ teamId: group.id })).resolves.toMatchObject({ active: null });
  });
});
