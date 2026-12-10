import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { userPlugins, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

type Person = { id: number; openId: string; email: string; name: string };

describe("Sistema de Plugins (PGlite + tRPC)", () => {
  let db: any;
  const callerFor = (person?: Person) => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({ openId: `plugins-${process.pid}-${key}`, name: key, email: `${key}@example.test` })
      .returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };

  beforeAll(async () => { db = await createPgliteTestDb(); }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("expõe somente Finanças e Planilhas ao usuário autenticado", async () => {
    const owner = await addPerson("catalog-owner");
    const catalog = await callerFor(owner).plugin.list();
    expect(catalog.map(({ id, name, route }) => ({ id, name, route }))).toEqual([
      { id: "finance", name: "Finanças", route: "/apps/finance" },
      { id: "spreadsheet", name: "Planilhas", route: "/apps/spreadsheet" },
    ]);
    expect(catalog.every(plugin => !plugin.isInstalled && !plugin.isEnabled)).toBe(true);
    await expect(callerFor().plugin.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("instala idempotentemente, isola por usuário e remove apenas a instalação própria", async () => {
    const owner = await addPerson("owner");
    const other = await addPerson("other");

    const first = await callerFor(owner).plugin.install({ pluginId: "finance" });
    const second = await callerFor(owner).plugin.install({ pluginId: "finance" });
    expect(second).toMatchObject({ id: first.id, pluginId: "finance", isEnabled: true, installedAt: first.installedAt });
    expect(await db.select().from(userPlugins).where(and(eq(userPlugins.userId, owner.id), eq(userPlugins.pluginId, "finance"))).limit(5)).toHaveLength(1);

    await callerFor(other).plugin.install({ pluginId: "finance" });
    expect(await callerFor(owner).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: true, isEnabled: true })]));
    expect(await callerFor(other).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: true, isEnabled: true })]));

    await callerFor(owner).plugin.uninstall({ pluginId: "finance" });
    expect(await callerFor(owner).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: false, isEnabled: false })]));
    expect(await callerFor(other).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: true, isEnabled: true })]));
    expect(await db.select({ id: userPlugins.id }).from(userPlugins).where(eq(userPlugins.userId, other.id)).limit(10)).toHaveLength(1);
  });

  it("rejeita IDs fora da allowlist e não altera registros de outro usuário ao desinstalar", async () => {
    const owner = await addPerson("allowlist-owner");
    const other = await addPerson("allowlist-other");
    await callerFor(other).plugin.install({ pluginId: "spreadsheet" });

    await expect(callerFor(owner).plugin.install({ pluginId: "arbitrary-code" as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(callerFor(owner).plugin.uninstall({ pluginId: "arbitrary-code" as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await callerFor(owner).plugin.uninstall({ pluginId: "spreadsheet" });
    expect(await db.select({ id: userPlugins.id }).from(userPlugins).where(and(eq(userPlugins.userId, other.id), eq(userPlugins.pluginId, "spreadsheet"))).limit(5)).toHaveLength(1);
  });
});
