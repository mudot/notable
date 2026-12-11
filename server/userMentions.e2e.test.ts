import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { closeDbForTests } from "./db";
import { createPgliteTestDb } from "./testDb";
import { users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

type Person = { id: number; openId: string; email: string; name: string };

const callerFor = (person?: Person) => appRouter.createCaller({
  user: person ? { ...person, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
  req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
} as TrpcContext);

describe("menções de pessoas em tarefas (PGlite + tRPC)", () => {
  let db: any;
  const addPerson = async (key: string, name: string, email: string) => {
    const [person] = await db.insert(users).values({ openId: `user-mention-${process.pid}-${key}`, name, email })
      .returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };
  const taskInput = (contentJson: unknown, title = "Revisar proposta") => ({
    title, description: "", contentJson, dueAt: null, reminderMinutes: 15,
    priority: "medium" as const, status: "todo" as const, categoryId: null, financeTransactionId: null, recurrenceRule: null,
  });
  const mention = (person: Person) => ({ type: "userMention", attrs: { userId: person.id, name: person.name, email: person.email } });
  const document = (...nodes: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content: nodes }] });

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("pesquisa apenas outros perfis e devolve exclusivamente id, nome e e-mail", async () => {
    const owner = await addPerson("search-owner", "Ricardo Lourenço", "ricardo@example.test");
    const match = await addPerson("search-match", "Alex Silva", "alex.silva@example.test");
    await addPerson("search-other", "Beatriz Lima", "bia@example.test");

    expect(await callerFor(owner).user.search({ query: "ALEX" })).toEqual([{ id: match.id, name: match.name, email: match.email }]);
    expect(await callerFor(owner).user.search({ query: "ricardo@" })).toEqual([]);
    await expect(callerFor().user.search({ query: "alex" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(callerFor(owner).user.search({ query: "a" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("notifica utilizadores mencionados ao criar a tarefa e apenas quando a menção é adicionada", async () => {
    const owner = await addPerson("notify-owner", "Marta Costa", "marta@example.test");
    const recipient = await addPerson("notify-recipient", "João Reis", "joao@example.test");
    const secondRecipient = await addPerson("notify-second", "Ana Rocha", "ana@example.test");
    const ownerCaller = callerFor(owner);
    const recipientCaller = callerFor(recipient);

    const created = await ownerCaller.task.create(taskInput(document(mention(recipient), mention(recipient), mention(owner))));
    expect(await recipientCaller.notifications.list()).toEqual([expect.objectContaining({
      title: "Você foi mencionado",
      message: "Marta Costa mencionou você em uma tarefa.",
      type: "mention",
      link: `/tasks?taskId=${created.id}`,
      isRead: false,
    })]);

    const repeated = document(mention(recipient), mention(owner));
    await ownerCaller.task.update({ ...taskInput(repeated), id: created.id });
    expect(await recipientCaller.notifications.list()).toHaveLength(1);

    await ownerCaller.task.update({ ...taskInput(document(mention(recipient), mention(secondRecipient)), "Revisar proposta atualizada"), id: created.id });
    expect(await recipientCaller.notifications.list()).toHaveLength(1);
    expect(await callerFor(secondRecipient).notifications.list()).toEqual([expect.objectContaining({
      title: "Você foi mencionado",
      type: "mention",
      link: `/tasks?taskId=${created.id}`,
    })]);
  });
});
