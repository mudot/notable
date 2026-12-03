import { defineConfig } from "drizzle-kit";

const connectionString = process.env.SUPABASE_DIRECT_URL?.trim();
const isWriteCommand = process.argv.some(arg => ["migrate", "push"].includes(arg));
if (isWriteCommand && process.env.DRIZZLE_DEV_CONFIRMED !== "1") {
  throw new Error("Migração bloqueada: use pnpm run db:migrate:dev -- --confirm-dev; somente SUPABASE_DIRECT_URL é alvo de migração.");
}
if (isWriteCommand && !connectionString) {
  throw new Error("SUPABASE_DIRECT_URL é obrigatória para migrações; DATABASE_URL e SUPABASE_DATABASE_URL nunca são fallback do Drizzle.");
}
if (connectionString) {
  let target: URL;
  try {
    target = new URL(connectionString);
  } catch {
    throw new Error("SUPABASE_DIRECT_URL inválida; esperado postgresql://...");
  }
  if (!["postgres:", "postgresql:"].includes(target.protocol.toLowerCase())) {
    throw new Error("SUPABASE_DIRECT_URL deve usar PostgreSQL (postgres:// ou postgresql://).");
  }
  const host = target.hostname.toLowerCase();
  if (target.port !== "5432" || (!host.endsWith(".supabase.co") && !host.endsWith(".pooler.supabase.com"))) {
    throw new Error("SUPABASE_DIRECT_URL deve apontar para host direto Supabase ou Session Pooler na porta 5432.");
  }
}

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle/postgres",
  dialect: "postgresql",
  dbCredentials: { url: connectionString ?? "" },
});
