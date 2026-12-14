import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { ociosityReports, plugins, userPlugins, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

const storageMocks = vi.hoisted(() => ({ remove: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: { from: () => ({ remove: storageMocks.remove }) } }) }));

type Person = { id: number; openId: string; email: string; name: string };

describe("Marketplace de Plugins (PGlite + tRPC)", () => {
  let db: any;
  const callerFor = (person?: Person, role: "user" | "admin" = "user") => appRouter.createCaller({
    user: person ? { ...person, loginMethod: "test", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } : null,
    req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  } as TrpcContext);
  const addPerson = async (key: string) => {
    const [person] = await db.insert(users).values({ openId: `plugins-${process.pid}-${key}`, name: key, email: `${key}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    return person as Person;
  };

  beforeAll(async () => {
    process.env.SUPABASE_URL = "https://storage.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    process.env.OCIOSITY_STORAGE_BUCKET = "ociosity-reports";
    storageMocks.remove.mockResolvedValue({ error: null });
    db = await createPgliteTestDb();
  }, 60_000);
  afterAll(async () => { await closeDbForTests().catch(() => undefined); }, 30_000);

  it("migra Finanças, Ociosidade e Planilhas como plugins aprovados e lista somente aprovados", async () => {
    const owner = await addPerson("catalog-owner");
    const catalog = await callerFor(owner).plugin.list();
    expect(catalog.map(({ id, name, status }) => ({ id, name, status }))).toEqual([
      { id: "finance", name: "Finanças", status: "approved" },
      { id: "ociosity", name: "Ociosidade", status: "approved" },
      { id: "spreadsheet", name: "Planilhas", status: "approved" },
    ]);
    expect(catalog.every(plugin => !plugin.isInstalled && !plugin.isEnabled)).toBe(true);
    expect(await callerFor().plugin.list().catch(error => error.code)).toBe("UNAUTHORIZED");
  });

  it("instala idempotentemente, isola por usuário e exige aprovação", async () => {
    const owner = await addPerson("owner");
    const other = await addPerson("other");
    const first = await callerFor(owner).plugin.install({ pluginId: "finance" });
    const second = await callerFor(owner).plugin.install({ pluginId: "finance" });
    expect(second).toMatchObject({ id: first.id, pluginId: "finance", isEnabled: true });
    expect(await db.select().from(userPlugins).where(and(eq(userPlugins.userId, owner.id), eq(userPlugins.pluginId, "finance"))).limit(5)).toHaveLength(1);
    await callerFor(other).plugin.install({ pluginId: "finance" });
    await callerFor(owner).plugin.uninstall({ pluginId: "finance" });
    expect(await callerFor(owner).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: false })]));
    expect(await callerFor(other).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "finance", isInstalled: true })]));
    await expect(callerFor(owner).plugin.install({ pluginId: "unapproved-plugin" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("permite excluir apenas ao autor ou admin e remove instalações em cascata", async () => {
    const owner = await addPerson("delete-owner");
    const other = await addPerson("delete-other");
    const admin = await addPerson("delete-admin");
    const plugin = await callerFor(owner).plugin.submit({ name: "Plugin privado", description: "Plugin privado usado para testar a exclusão definitiva.", repoUrl: "https://github.com/example/private", category: "Teste", visibility: "private" });
    await callerFor(owner).plugin.install({ pluginId: plugin.id });
    await expect(callerFor(other).plugin.delete({ pluginId: plugin.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await callerFor(admin, "admin").plugin.delete({ pluginId: plugin.id });
    expect(await db.select().from(plugins).where(eq(plugins.id, plugin.id)).limit(1)).toHaveLength(0);
    expect(await db.select().from(userPlugins).where(eq(userPlugins.pluginId, plugin.id)).limit(5)).toHaveLength(0);
  });

  it("isola o histórico e os downloads Ociosidade por utilizador", async () => {
    const owner = await addPerson("ociosity-owner");
    const other = await addPerson("ociosity-other");
    const id = randomUUID();
    await db.insert(ociosityReports).values({ id, userId: owner.id, filename: "Relatório de Ociosidade - 19.11.2026.xlsx", type: "daily", rawFileUrl: `users/${owner.id}/reports/${id}/original.xlsx`, processedFileUrl: `users/${owner.id}/reports/${id}/processed.xlsx`, periodStart: "2026-11-19", periodEnd: "2026-11-19" });
    expect(await callerFor(owner).ociosity.history()).toHaveLength(1);
    expect(await callerFor(other).ociosity.history()).toHaveLength(0);
    await expect(callerFor(other).ociosity.download({ reportId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("renomeia apenas para o proprietário e remove os dois objetos antes da linha", async () => {
    const owner = await addPerson("ociosity-edit-owner");
    const other = await addPerson("ociosity-edit-other");
    const id = randomUUID();
    const rawPath = `users/${owner.id}/reports/${id}/original.xlsx`;
    const processedPath = `users/${owner.id}/reports/${id}/Relatorio.xlsx`;
    await db.insert(ociosityReports).values({ id, userId: owner.id, filename: "Relatorio.xlsx", type: "daily", rawFileUrl: rawPath, processedFileUrl: processedPath, periodStart: "2026-11-19", periodEnd: "2026-11-19" });

    await expect(callerFor(other).ociosity.renameReport({ reportId: id, newFilename: "Sem autorização.xlsx" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const renamed = await callerFor(owner).ociosity.renameReport({ reportId: id, newFilename: "Relatório com acentos.xlsx" });
    expect(renamed.filename).toBe("Relatório com acentos.xlsx");
    await expect(callerFor(owner).ociosity.renameReport({ reportId: id, newFilename: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    storageMocks.remove.mockClear();
    await expect(callerFor(other).ociosity.deleteReport({ reportId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(storageMocks.remove).not.toHaveBeenCalled();
    storageMocks.remove.mockImplementationOnce(async () => {
      expect(await db.select().from(ociosityReports).where(eq(ociosityReports.id, id)).limit(1)).toHaveLength(1);
      return { error: null };
    });
    await expect(callerFor(owner).ociosity.deleteReport({ reportId: id })).resolves.toEqual({ success: true, id });
    expect(storageMocks.remove).toHaveBeenCalledWith([rawPath, processedPath]);
    expect(await db.select().from(ociosityReports).where(eq(ociosityReports.id, id)).limit(1)).toHaveLength(0);
  });

  it("mantém o registo se a remoção no Storage falhar", async () => {
    const owner = await addPerson("ociosity-storage-error");
    const id = randomUUID();
    await db.insert(ociosityReports).values({ id, userId: owner.id, filename: "Relatorio.xlsx", type: "daily", rawFileUrl: `users/${owner.id}/reports/${id}/original.xlsx`, processedFileUrl: `users/${owner.id}/reports/${id}/processed.xlsx`, periodStart: "2026-11-19", periodEnd: "2026-11-19" });
    storageMocks.remove.mockResolvedValueOnce({ error: new Error("storage unavailable") });
    await expect(callerFor(owner).ociosity.deleteReport({ reportId: id })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(await db.select().from(ociosityReports).where(eq(ociosityReports.id, id)).limit(1)).toHaveLength(1);
    storageMocks.remove.mockResolvedValue({ error: null });
  });

  it("submete para revisão, bloqueia moderação de usuário comum e permite aprovar/rejeitar apenas como admin", async () => {
    const author = await addPerson("author");
    const admin = await addPerson("admin");
    const entrypointUrl = "https://plugins.example.test/app";
    const submissionInput = { name: "Plugin teste", description: "Um plugin útil para automação de rotinas de trabalho.", repoUrl: "https://github.com/example/plugin", category: "Produtividade" };
    const internalSubmission = await callerFor(author).plugin.submit(submissionInput);
    expect(internalSubmission.manifest).toBeNull();
    const emptyEntrypointSubmission = await callerFor(author).plugin.submit({ ...submissionInput, entrypointUrl: "" });
    expect(emptyEntrypointSubmission.manifest).toBeNull();
    await expect(callerFor(author).plugin.submit({ ...submissionInput, entrypointUrl: "http://plugins.example.test/app" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(callerFor(author).plugin.submit({ ...submissionInput, entrypointUrl: "https://user:secret@plugins.example.test/app" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const submission = await callerFor(author).plugin.submit({ ...submissionInput, entrypointUrl, permissions: ["read:tasks", "read:profile"] });
    expect(submission.status).toBe("pending");
    expect(await callerFor(author).plugin.list()).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: submission.id })]));
    await expect(callerFor(author).plugin.get({ pluginId: submission.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(author).plugin.admin.pending()).rejects.toMatchObject({ code: "FORBIDDEN" });
    const pending = await callerFor(admin, "admin").plugin.admin.pending();
    expect(pending).toEqual(expect.arrayContaining([expect.objectContaining({ id: submission.id })]));
    await callerFor(admin, "admin").plugin.admin.approve({ pluginId: submission.id });
    expect(await callerFor(author).plugin.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: submission.id, status: "approved", manifest: { entrypointUrl, permissions: ["read:tasks", "read:profile"] }, permissions: ["read:tasks", "read:profile"] })]));
    await expect(callerFor(author).plugin.get({ pluginId: submission.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await callerFor(author).plugin.install({ pluginId: submission.id });
    expect(await callerFor(author).plugin.get({ pluginId: submission.id })).toMatchObject({ id: submission.id, manifest: { entrypointUrl, permissions: ["read:tasks", "read:profile"] }, entrypointUrl, permissions: ["read:tasks", "read:profile"] });
    await expect(callerFor(admin, "admin").plugin.get({ pluginId: submission.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const second = await callerFor(author).plugin.submit({ name: "Outro plugin", description: "Uma segunda proposta de plugin para validar a rejeição de submissões.", repoUrl: "https://github.com/example/other", entrypointUrl: "https://plugins.example.test/other", category: "Dados" });
    await callerFor(admin, "admin").plugin.admin.reject({ pluginId: second.id });
    expect(await db.select({ status: plugins.status }).from(plugins).where(eq(plugins.id, second.id)).limit(1)).toEqual([{ status: "rejected" }]);
  });
});
