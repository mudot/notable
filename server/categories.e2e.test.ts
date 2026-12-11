import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { categories, users } from "../drizzle/schema";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests, getUserByOpenId, upsertUser } from "./db";
import type { TrpcContext } from "./_core/context";

type Person = { id: number; openId: string; email: string; name: string };
const expectedDefaults = [
  ["Trabalho", "#3B82F6"],
  ["Pessoal", "#8B7CE8"],
  ["Estudos", "#EAB308"],
  ["Saúde", "#22C55E"],
  ["Finanças", "#EF4444"],
  ["Ideias", "#F97316"],
  ["Compras", "#EC4899"],
];

describe("Categorias (PGlite + tRPC)", () => {
  let db: any;
  const callerFor = (person?: Person) => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({ openId: `categories-${process.pid}-${key}`, name: key, email: `${key}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("seeds seven named categories on account creation and backfills idempotently", async () => {
    const openId = `categories-${process.pid}-signup`;
    await upsertUser({ openId, name: "Conta nova", email: "signup@example.test", loginMethod: "test" });
    const person = await getUserByOpenId(openId);
    expect(person).toBeTruthy();

    const categoryCaller = callerFor(person as Person);
    const first = await categoryCaller.category.list();
    expect(first.map(({ name, color }) => [name, color])).toEqual(expectedDefaults.slice().sort(([a], [b]) => String(a).localeCompare(String(b), "pt-BR")));
    const second = await categoryCaller.category.list();
    expect(second).toHaveLength(7);
    expect(await db.select({ id: categories.id }).from(categories).where(eq(categories.userId, person!.id))).toHaveLength(7);
  });

  it("isolates listing, creation, editing and deletion by authenticated user", async () => {
    const owner = await addPerson("owner");
    const other = await addPerson("other");
    const ownerCaller = callerFor(owner);
    const otherCaller = callerFor(other);
    const ownerCategory = await ownerCaller.category.create({ name: "Privada", color: "#123456" });
    const otherCategory = await otherCaller.category.create({ name: "Minha", color: "#654321" });

    expect((await ownerCaller.category.list()).map(category => category.id)).toContain(ownerCategory.id);
    expect((await ownerCaller.category.list()).map(category => category.id)).not.toContain(otherCategory.id);
    expect((await otherCaller.category.list()).map(category => category.id)).not.toContain(ownerCategory.id);
    await expect(otherCaller.category.update({ id: ownerCategory.id, name: "Invadida", color: "#FFFFFF" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await otherCaller.category.delete({ id: ownerCategory.id });
    expect(await db.select({ id: categories.id, name: categories.name }).from(categories).where(and(eq(categories.id, ownerCategory.id), eq(categories.userId, owner.id))).limit(2)).toEqual([{ id: ownerCategory.id, name: "Privada" }]);
  });
});
