import { sql } from "drizzle-orm";
import { getDb } from "./db";

function redactDiagnosticText(value: string) {
  return value
    .replace(/(postgres(?:ql)?:\/\/)[^/\s@]+@/gi, "$1[DB CREDENTIALS REDACTED]@")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[JWT REDACTED]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g, "[SUPABASE KEY REDACTED]")
    .replace(/([?&](?:access_token|refresh_token|token|apikey|api_key|password|secret)=)[^&\s]+/gi, "$1[REDACTED]");
}

export function pluginListErrorDetails(error: unknown) {
  const details = error instanceof Error ? error as Error & { code?: unknown } : null;
  return {
    message: redactDiagnosticText(error instanceof Error ? error.message : String(error)),
    code: typeof details?.code === "string" || typeof details?.code === "number" ? details.code : null,
    stack: redactDiagnosticText(details?.stack ?? ""),
  };
}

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
    const rows = await db.execute(sql`SELECT current_database() AS database, current_user AS db_user`);
    console.info("[Database] Startup PostgreSQL identity:", {
      database: String(rows[0]?.database ?? "unknown"),
      user: String(rows[0]?.db_user ?? "unknown"),
    });
  } catch (error) {
    const details = error as { code?: unknown };
    console.error("[Database] Startup PostgreSQL identity query failed:", {
      errorType: error instanceof Error ? error.name : typeof error,
      code: typeof details.code === "string" ? details.code : null,
    });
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
