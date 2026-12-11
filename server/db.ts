import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { InsertUser, categories, users } from "../drizzle/schema";
import { ENV } from './_core/env';

let _client: ReturnType<typeof postgres> | null = null;
let missingRuntimeUrlLogged = false;
let dbInitializationError: unknown = null;
let dbInitializationErrorLogged = false;

function sanitizeDatabaseMessage(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[JWT REDACTED]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g, "[SUPABASE KEY REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^/\s@]+@/gi, "$1[DB CREDENTIALS REDACTED]@")
    .replace(/([?&](?:access_token|refresh_token|token|apikey|api_key|password|secret)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/[A-Za-z0-9_-]{80,}/g, "[LONG VALUE REDACTED]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[EMAIL REDACTED]")
    .slice(0, 500);
}

function databaseErrorDetails(error: unknown, depth = 0): Record<string, unknown> {
  if (!(error instanceof Error)) return { errorType: typeof error };
  const details = error as Error & { code?: unknown; errno?: unknown; syscall?: unknown; cause?: unknown };
  const result: Record<string, unknown> = {
    errorType: error.name,
    message: sanitizeDatabaseMessage(error.message),
    code: typeof details.code === "string" || typeof details.code === "number" ? details.code : null,
    errno: typeof details.errno === "string" || typeof details.errno === "number" ? details.errno : null,
    syscall: typeof details.syscall === "string" ? sanitizeDatabaseMessage(details.syscall) : null,
  };
  if (depth < 2 && details.cause) result.cause = databaseErrorDetails(details.cause, depth + 1);
  return result;
}

function createDb(connectionString: string) {
  const client = postgres(connectionString, { prepare: false, ssl: 'require' });
  _client = client;
  return drizzle(client);
}

let _db: ReturnType<typeof createDb> | null = null;
let _testDbCloser: (() => Promise<void>) | null = null;
export type TestDatabase = ReturnType<typeof createDb>;

export const DEFAULT_CATEGORIES = [
  { name: "Trabalho", color: "#3B82F6" },
  { name: "Pessoal", color: "#8B7CE8" },
  { name: "Estudos", color: "#EAB308" },
  { name: "Saúde", color: "#22C55E" },
  { name: "Finanças", color: "#EF4444" },
  { name: "Ideias", color: "#F97316" },
  { name: "Compras", color: "#EC4899" },
] as const;

async function seedMissingDefaultCategories(db: TestDatabase, userId: number) {
  const existing = await db.select({ name: categories.name }).from(categories).where(eq(categories.userId, userId));
  const existingNames = new Set(existing.map(category => category.name));
  const missing = DEFAULT_CATEGORIES.filter(category => !existingNames.has(category.name));
  if (missing.length) await db.insert(categories).values(missing.map(category => ({ ...category, userId })));
}

export async function ensureDefaultCategoriesForUser(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available while ensuring default categories");
  await seedMissingDefaultCategories(db, userId);
}

// Lazily create the Drizzle instance so local tooling can run without a DB.
export async function getDb() {
  const connectionString = process.env.SUPABASE_DATABASE_URL?.trim();
  if (!_db && !connectionString) {
    if (!missingRuntimeUrlLogged) {
      console.error("[Database] SUPABASE_DATABASE_URL is AUSENTE; DATABASE_URL não é fallback de runtime.");
      missingRuntimeUrlLogged = true;
    }
    return null;
  }
  if (!_db && connectionString) {
    try {
      _db = createDb(connectionString);
      dbInitializationError = null;
      dbInitializationErrorLogged = false;
    } catch (error) {
      dbInitializationError = error;
      if (!dbInitializationErrorLogged) {
        console.error("[Database] PostgreSQL client initialization failed", databaseErrorDetails(error));
        dbInitializationErrorLogged = true;
      }
      _db = null;
    }
  }
  return _db;
}

export function installDbForTests(db: TestDatabase, close: () => Promise<void>) {
  if (process.env.NODE_ENV !== "test") throw new Error("installDbForTests só pode ser usado em NODE_ENV=test");
  _db = db;
  _testDbCloser = close;
}

export async function closeDbForTests() {
  if (process.env.NODE_ENV !== "test") throw new Error("closeDbForTests só pode ser usado em NODE_ENV=test");
  await _testDbCloser?.();
  _testDbCloser = null;
  await closeDb();
}

export async function closeDb() {
  await _client?.end({ timeout: 5 });
  _client = null;
  _db = null;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    const reason = !process.env.SUPABASE_DATABASE_URL?.trim()
      ? "SUPABASE_DATABASE_URL is not configured"
      : "PostgreSQL client initialization failed";
    throw new Error(`Database is not available: ${reason}`, { cause: dbInitializationError ?? undefined });
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = 'admin';
      updateSet.role = 'admin';
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    const inserted = await db.insert(users).values(values)
      .onConflictDoNothing({ target: users.openId })
      .returning({ id: users.id });
    if (inserted.length) {
      await seedMissingDefaultCategories(db, inserted[0].id);
    } else {
      await db.update(users).set(updateSet).where(eq(users.openId, user.openId));
    }
  } catch (error) {
    console.error("[Database] Failed to upsert user", databaseErrorDetails(error));
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

  return result.length > 0 ? result[0] : undefined;
}

// TODO: add feature queries here as your schema grows.
