import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import type { TrpcContext } from "./_core/context";
import { users } from "../drizzle/schema";

type Person = { id: number; openId: string; email: string; name: string };

describe("Planilhas (PGlite + tRPC)", () => {
  let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
  const callerFor = (person?: Person) => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role: "user" as const, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({
      openId: `spreadsheet-${process.pid}-${key}`,
      name: key,
      email: `${key}@example.test`,
    }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("cria, lista, lê, guarda e elimina apenas planilhas do utilizador autenticado", async () => {
    const owner = await addPerson("owner");
    const other = await addPerson("other");
    const ownerApi = callerFor(owner);
    const otherApi = callerFor(other);
    const created = await ownerApi.spreadsheet.create({ name: "Orçamento familiar" });
    expect(created).toMatchObject({ name: "Orçamento familiar", content: {}, });
    expect(await ownerApi.spreadsheet.list()).toHaveLength(1);
    expect(await otherApi.spreadsheet.list()).toEqual([]);

    const snapshot = {
      id: "workbook-1",
      sheets: { sheet1: { id: "sheet1", name: "Janeiro", cellData: { 0: { 0: { v: "Receitas" }, 1: { v: "=SUM(B2:B3)" } } } } },
      sheetOrder: ["sheet1"],
    };
    const saved = await ownerApi.spreadsheet.save({ id: created.id, name: "Orçamento 2027", content: snapshot });
    expect(saved).toMatchObject({ id: created.id, name: "Orçamento 2027", content: snapshot });
    expect(await ownerApi.spreadsheet.get({ id: created.id })).toMatchObject({ content: snapshot });

    await expect(otherApi.spreadsheet.get({ id: created.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(otherApi.spreadsheet.save({ id: created.id, content: snapshot })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(otherApi.spreadsheet.delete({ id: created.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ownerApi.spreadsheet.delete({ id: created.id })).resolves.toEqual({ success: true });
    expect(await ownerApi.spreadsheet.list()).toEqual([]);
  });

  it("exige autenticação e rejeita nomes e identificadores inválidos", async () => {
    const person = await addPerson("validation");
    const api = callerFor(person);
    await expect(callerFor().spreadsheet.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(api.spreadsheet.create({ name: " " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.spreadsheet.get({ id: 0 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
