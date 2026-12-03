import { defineConfig } from "drizzle-kit";

if (process.env.DRIZZLE_MIGRATION_TARGET !== "development" || process.env.DRIZZLE_DEV_CONFIRMED !== "1") {
  throw new Error("Migrações bloqueadas: use pnpm run db:migrate:dev -- --confirm-dev; apenas o alvo DEV_DATABASE_URL é permitido.");
}

const connectionString = process.env.DEV_DATABASE_URL;
if (!connectionString) {
  throw new Error("DEV_DATABASE_URL é obrigatória para comandos Drizzle; DATABASE_URL não é usada como fallback de migração.");
}

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "mysql",
  dbCredentials: { url: connectionString },
});
