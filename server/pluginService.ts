import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { PLUGIN_CATALOG, type PluginId } from "../shared/pluginCatalog";
import { userPlugins } from "../drizzle/schema";
import { getDb } from "./db";

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

export async function listPlugins(userId: number) {
  const db = await database();
  const installations = await db.select({
    pluginId: userPlugins.pluginId,
    isEnabled: userPlugins.isEnabled,
    settingsJson: userPlugins.settingsJson,
    installedAt: userPlugins.installedAt,
  }).from(userPlugins).where(eq(userPlugins.userId, userId)).orderBy(asc(userPlugins.pluginId));
  const installedById = new Map(installations.map(installation => [installation.pluginId, installation]));

  return PLUGIN_CATALOG.map(plugin => {
    const installation = installedById.get(plugin.id);
    return {
      ...plugin,
      isInstalled: Boolean(installation),
      isEnabled: installation?.isEnabled ?? false,
      settingsJson: installation?.settingsJson ?? {},
      installedAt: installation?.installedAt ?? null,
    };
  });
}

export async function installPlugin(userId: number, pluginId: PluginId) {
  if (!PLUGIN_CATALOG.some(plugin => plugin.id === pluginId)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Plugin não disponível no catálogo." });
  }
  const db = await database();
  const [installation] = await db.insert(userPlugins)
    .values({ userId, pluginId, isEnabled: true })
    .onConflictDoUpdate({
      target: [userPlugins.userId, userPlugins.pluginId],
      set: { isEnabled: true },
    })
    .returning({ id: userPlugins.id, pluginId: userPlugins.pluginId, isEnabled: userPlugins.isEnabled, installedAt: userPlugins.installedAt });
  return installation;
}

export async function uninstallPlugin(userId: number, pluginId: PluginId) {
  const db = await database();
  await db.delete(userPlugins).where(and(eq(userPlugins.userId, userId), eq(userPlugins.pluginId, pluginId)));
  return { success: true as const };
}
