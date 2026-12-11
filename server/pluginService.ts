import { randomUUID } from "node:crypto";
import { and, asc, eq, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { plugins, userPlugins } from "../drizzle/schema";
import { getDb } from "./db";

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

export async function listPlugins(userId: number) {
  const db = await database();
  const [catalog, installations] = await Promise.all([
    db.select().from(plugins).where(or(and(eq(plugins.visibility, "public"), eq(plugins.status, "approved")), and(eq(plugins.visibility, "private"), eq(plugins.authorId, userId)))).orderBy(asc(plugins.name)),
    db.select({ pluginId: userPlugins.pluginId, isEnabled: userPlugins.isEnabled, settingsJson: userPlugins.settingsJson, installedAt: userPlugins.installedAt }).from(userPlugins).where(eq(userPlugins.userId, userId)),
  ]);
  const installedById = new Map(installations.map(row => [row.pluginId, row]));
  return catalog.map(plugin => {
    const installation = installedById.get(plugin.id);
    return { ...plugin, permissions: getManifestPermissions(plugin.manifest), isAuthor: plugin.authorId === userId, route: `/apps/${plugin.id}`, isInstalled: Boolean(installation), isEnabled: installation?.isEnabled ?? false, settingsJson: installation?.settingsJson ?? {}, installedAt: installation?.installedAt ?? null };
  });
}

function getManifestPermissions(manifest: unknown): string[] {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return [];
  const permissions = (manifest as Record<string, unknown>).permissions;
  return Array.isArray(permissions) ? permissions.filter((value): value is string => typeof value === "string") : [];
}

function getEntrypointUrl(manifest: unknown): string | null {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const values = manifest as Record<string, unknown>;
  const candidate = values.entrypointUrl ?? values.entrypoint_url;
  return typeof candidate === "string" && candidate.startsWith("https://") ? candidate : null;
}

export async function getPlugin(userId: number, pluginId: string) {
  const db = await database();
  const canView = or(
    and(eq(plugins.visibility, "public"), eq(plugins.status, "approved")),
    and(eq(plugins.visibility, "private"), eq(plugins.authorId, userId)),
  );
  const [plugin] = await db.select().from(plugins).where(and(eq(plugins.id, pluginId), canView)).limit(1);
  if (!plugin) throw new TRPCError({ code: "NOT_FOUND", message: "Plugin não encontrado." });
  const [installation] = await db.select({ isEnabled: userPlugins.isEnabled }).from(userPlugins)
    .where(and(eq(userPlugins.userId, userId), eq(userPlugins.pluginId, pluginId))).limit(1);
  if (!installation?.isEnabled) throw new TRPCError({ code: "NOT_FOUND", message: "Instale o plugin para abri-lo." });
  const configuredOciosityEntrypoint = plugin.id === "ociosity" ? process.env.OCIOSITY_PLUGIN_URL?.trim() : undefined;
  return { ...plugin, entrypointUrl: configuredOciosityEntrypoint?.startsWith("https://") ? configuredOciosityEntrypoint : getEntrypointUrl(plugin.manifest), permissions: getManifestPermissions(plugin.manifest) };
}

export async function installPlugin(userId: number, pluginId: string) {
  const db = await database();
  const canInstall = or(
    and(eq(plugins.visibility, "public"), eq(plugins.status, "approved")),
    and(eq(plugins.visibility, "private"), eq(plugins.authorId, userId)),
  );
  const [plugin] = await db.select({ id: plugins.id }).from(plugins).where(and(eq(plugins.id, pluginId), canInstall)).limit(1);
  if (!plugin) throw new TRPCError({ code: "NOT_FOUND", message: "Plugin aprovado não encontrado no catálogo." });
  const [installation] = await db.insert(userPlugins).values({ userId, pluginId, isEnabled: true }).onConflictDoUpdate({ target: [userPlugins.userId, userPlugins.pluginId], set: { isEnabled: true } }).returning();
  return installation;
}

export async function deletePlugin(userId: number, role: "user" | "admin", pluginId: string) {
  const db = await database();
  const [plugin] = await db.select({ id: plugins.id, authorId: plugins.authorId }).from(plugins).where(eq(plugins.id, pluginId)).limit(1);
  if (!plugin) throw new TRPCError({ code: "NOT_FOUND", message: "Plugin não encontrado." });
  if (plugin.authorId !== userId && role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Você não tem autorização para excluir este plugin." });
  await db.delete(plugins).where(eq(plugins.id, pluginId));
  return { success: true as const };
}

export async function uninstallPlugin(userId: number, pluginId: string) {
  const db = await database();
  await db.delete(userPlugins).where(and(eq(userPlugins.userId, userId), eq(userPlugins.pluginId, pluginId)));
  return { success: true as const };
}

export async function submitPlugin(authorId: number, input: { name: string; description: string; repoUrl: string; entrypointUrl?: string | null; permissions?: string[]; category: string; visibility: "public" | "private" }) {
  const db = await database();
  const { entrypointUrl, permissions = [], ...pluginInput } = input;
  const manifest = entrypointUrl || permissions.length ? { ...(entrypointUrl ? { entrypointUrl } : {}), permissions } : null;
  const [plugin] = await db.insert(plugins).values({ id: `submitted-${randomUUID()}`, ...pluginInput, authorId, iconUrl: null, manifest, status: input.visibility === "private" ? "approved" : "pending" }).returning();
  return plugin;
}

export async function listPendingPlugins() {
  const db = await database();
  return db.select().from(plugins).where(and(eq(plugins.visibility, "public"), eq(plugins.status, "pending"))).orderBy(asc(plugins.createdAt));
}

export async function reviewPlugin(pluginId: string, status: "approved" | "rejected") {
  const db = await database();
  const [plugin] = await db.update(plugins).set({ status }).where(and(eq(plugins.id, pluginId), eq(plugins.status, "pending"))).returning();
  if (!plugin) throw new TRPCError({ code: "NOT_FOUND", message: "Submissão pendente não encontrada." });
  return plugin;
}
