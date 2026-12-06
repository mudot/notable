import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { teamMembers, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

describe("Comunicação de Grupos (tRPC + PGlite)", () => {
  let db: any;
  const callerFor = (person?: { id: number; openId: string; email: string; name: string }) => appRouter.createCaller({
    user: person ? { id: person.id, openId: person.openId, name: person.name, email: person.email, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (suffix: string) => {
    const [row] = await db.insert(users).values({
      openId: `team-comms-${process.pid}-${suffix}`,
      name: suffix,
      email: `${suffix}@example.test`,
    }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return { id: row.id, openId: row.openId, email: row.email!, name: row.name! };
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("somente membros autenticados podem ler e publicar no mural", async () => {
    const owner = await addPerson("feed-owner");
    const member = await addPerson("feed-member");
    const outsider = await addPerson("feed-outsider");
    const group = await callerFor(owner).team.create({ name: "Mural privado" });
    await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" });

    await callerFor(owner).team.feed.post({ teamId: group.id, content: "Plano de sábado" });
    await expect(callerFor(member).team.feed.list({ teamId: group.id })).resolves.toEqual([
      expect.objectContaining({ content: "Plano de sábado", type: "message", authorName: owner.name, poll: null }),
    ]);
    await expect(callerFor(outsider).team.feed.list({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(outsider).team.feed.post({ teamId: group.id, content: "Acesso indevido" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor().team.feed.list({ teamId: group.id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("cria enquete no feed e impede voto duplicado ou em opção de outra enquete", async () => {
    const owner = await addPerson("poll-owner");
    const member = await addPerson("poll-member");
    const outsider = await addPerson("poll-outsider");
    const group = await callerFor(owner).team.create({ name: "Decisões" });
    await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" });

    const poll = await callerFor(owner).team.polls.create({ teamId: group.id, question: "Qual dia funciona?", options: ["Sábado", "Domingo"] });
    const pollList = await callerFor(member).team.polls.list({ teamId: group.id });
    expect(pollList).toEqual([expect.objectContaining({ id: poll.id, question: "Qual dia funciona?", createdByName: owner.name, options: expect.arrayContaining([expect.objectContaining({ text: "Sábado", votesCount: 0 }), expect.objectContaining({ text: "Domingo", votesCount: 0 })]), userVoteOptionId: null })]);

    const otherPoll = await callerFor(owner).team.polls.create({ teamId: group.id, question: "Outro assunto?", options: ["Sim", "Não"] });
    const otherOption = (await callerFor(owner).team.polls.list({ teamId: group.id })).find(item => item.id === otherPoll.id)!.options[0]!;
    const firstOption = pollList[0]!.options.find(option => option.text === "Sábado")!;
    await expect(callerFor(member).team.polls.vote({ teamId: group.id, pollId: poll.id, optionId: otherOption.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(callerFor(outsider).team.polls.vote({ teamId: group.id, pollId: poll.id, optionId: firstOption.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(member).team.polls.vote({ teamId: group.id, pollId: poll.id, optionId: firstOption.id })).resolves.toEqual({ success: true });
    await expect(callerFor(member).team.polls.vote({ teamId: group.id, pollId: poll.id, optionId: firstOption.id })).rejects.toMatchObject({ code: "CONFLICT" });

    const updatedPoll = (await callerFor(member).team.polls.list({ teamId: group.id })).find(item => item.id === poll.id)!;
    expect(updatedPoll.userVoteOptionId).toBe(firstOption.id);
    expect(updatedPoll.options.find(option => option.id === firstOption.id)?.votesCount).toBe(1);
    const feed = await callerFor(member).team.feed.list({ teamId: group.id });
    expect(feed.find(item => item.pollId === poll.id)).toMatchObject({ type: "poll", content: "Qual dia funciona?", poll: { id: poll.id, options: expect.arrayContaining([expect.objectContaining({ id: firstOption.id, votesCount: 1 })]) } });
    await expect(callerFor(outsider).team.polls.list({ teamId: group.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor().team.polls.list({ teamId: group.id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("restringe leitura e criação de comentários à associação entre usuário, grupo e tarefa", async () => {
    const owner = await addPerson("comment-owner");
    const member = await addPerson("comment-member");
    const outsider = await addPerson("comment-outsider");
    const group = await callerFor(owner).team.create({ name: "Comentários" });
    const otherGroup = await callerFor(outsider).team.create({ name: "Outro grupo" });
    await db.insert(teamMembers).values({ teamId: group.id, userId: member.id, role: "member" });
    const task = await callerFor(owner).team.tasks.create({ teamId: group.id, title: "Preparar a reunião" });

    await callerFor(member).team.tasks.comments.add({ teamId: group.id, taskId: task.id, content: "Levarei a pauta." });
    await expect(callerFor(owner).team.tasks.comments.list({ teamId: group.id, taskId: task.id })).resolves.toEqual([
      expect.objectContaining({ content: "Levarei a pauta.", authorId: member.id, authorName: member.name }),
    ]);
    await expect(callerFor(outsider).team.tasks.comments.list({ teamId: group.id, taskId: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(outsider).team.tasks.comments.add({ teamId: group.id, taskId: task.id, content: "Não autorizado" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(outsider).team.tasks.comments.list({ teamId: otherGroup.id, taskId: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor().team.tasks.comments.add({ teamId: group.id, taskId: task.id, content: "Sem sessão" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(callerFor(owner).team.tasks.comments.list({ teamId: group.id, taskId: task.id + 999999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
