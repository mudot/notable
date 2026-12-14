import { sql } from "drizzle-orm";
import { getDb } from "./db";

export function databaseTargetForLog(connectionString: string | undefined) {
  if (!connectionString?.trim()) return { host: "not configured", projectRef: null as string | null };

  try {
    const url = new URL(connectionString.trim());
    const username = decodeURIComponent(url.username);
    const refFromUsername = username.match(/^postgres\.([a-z0-9]+)$/i)?.[1] ?? null;
    const refFromHost = url.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i)?.[1] ?? null;
    return { host: url.host, projectRef: refFromHost ?? refFromUsername };
  } catch {
    return { host: "invalid URL", projectRef: null as string | null };
  }
}

export async function logPluginCatalogDatabaseStatus() {
  const target = databaseTargetForLog(process.env.SUPABASE_DATABASE_URL);
  console.info("[Database] Startup connection target:", target);

  const db = await getDb();
  if (!db) {
    console.error("[Database] Startup plugins count query skipped: database unavailable");
    return;
  }

  try {
    const rows = await db.execute(sql`SELECT count(*)::int AS count FROM public.plugins`);
    console.info("[Database] Startup plugins row count:", { count: Number(rows[0]?.count ?? 0) });
  } catch (error) {
    const details = error as { code?: unknown };
    console.error("[Database] Startup plugins count query failed:", {
      errorType: error instanceof Error ? error.name : typeof error,
      code: typeof details.code === "string" ? details.code : null,
    });
  }
}
