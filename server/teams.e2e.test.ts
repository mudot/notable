import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { teamMembers, users } from "../drizzle/schema";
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
});
