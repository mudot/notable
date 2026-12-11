import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import type { TrpcContext } from "./_core/context";
import { users } from "../drizzle/schema";

type Person = { id: number; openId: string; email: string; name: string };

describe("Finanças (PGlite + tRPC)", () => {
  let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
  const callerFor = (person?: Person) => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role: "user" as const, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({
      openId: `finance-${process.pid}-${key}`,
      name: key,
      email: `${key}@example.test`,
    }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("cria, lista, atualiza e apaga apenas as transações do utilizador autenticado", async () => {
    const owner = await addPerson("owner");
    const other = await addPerson("other");
    const ownerApi = callerFor(owner);
    const otherApi = callerFor(other);
    const created = await ownerApi.finance.createTransaction({
      type: "expense",
      amount: 48.75,
      description: "Almoço de trabalho",
      category: "Alimentação",
      date: "2026-12-10",
    });

    expect(created).toMatchObject({ type: "expense", amount: 48.75, description: "Almoço de trabalho", category: "Alimentação", date: "2026-12-10", userId: owner.id });
    expect(await ownerApi.finance.listTransactions()).toEqual([created]);
    expect(await otherApi.finance.listTransactions()).toEqual([]);
    await expect(otherApi.finance.updateTransaction({ id: created.id, description: "Tentativa alheia" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(otherApi.finance.deleteTransaction({ id: created.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const updated = await ownerApi.finance.updateTransaction({ id: created.id, type: "income", amount: 1500, description: "Reembolso", category: "Trabalho", date: "2026-12-11" });
    expect(updated).toMatchObject({ ...created, type: "income", amount: 1500, description: "Reembolso", category: "Trabalho", date: "2026-12-11" });
    expect(await otherApi.finance.listTransactions()).toEqual([]);
    await expect(ownerApi.finance.deleteTransaction({ id: created.id })).resolves.toEqual({ success: true });
    expect(await ownerApi.finance.listTransactions()).toEqual([]);
  });

  it("rejeita chamadas sem autenticação e dados inválidos", async () => {
    const person = await addPerson("validation");
    const api = callerFor(person);
    await expect(callerFor().finance.listTransactions()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(api.finance.createTransaction({ type: "expense", amount: -5, description: "Inválida", category: "Teste", date: "2026-12-10" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.finance.createTransaction({ type: "income", amount: 1.239, description: "Inválida", category: "Teste", date: "2026-12-10" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.finance.createTransaction({ type: "income", amount: 10, description: "Inválida", category: "Teste", date: "2026-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
