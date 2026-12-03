import { spawnSync } from "node:child_process";

const action = process.argv[2];
const args = process.argv.slice(3);
if (action !== "migrate" && action !== "push") {
  console.error("Uso: pnpm run db:migrate:dev -- --confirm-dev ou pnpm run db:push:dev -- --confirm-dev");
  process.exit(2);
}
if (!args.includes("--confirm-dev")) {
  console.error("Migração recusada. Confirme explicitamente com --confirm-dev; nunca use este comando contra produção.");
  process.exit(2);
}
if (process.env.NODE_ENV === "production") {
  console.error("Migração recusada em NODE_ENV=production.");
  process.exit(2);
}
const dev = process.env.DEV_DATABASE_URL?.trim();
if (!dev) {
  console.error("DEV_DATABASE_URL não definida. DATABASE_URL não será usada como fallback para migrações.");
  process.exit(2);
}
function identity(value: string) {
  const url = new URL(value);
  return `${url.protocol}//${url.hostname.toLowerCase()}:${url.port || "3306"}${decodeURIComponent(url.pathname)}`;
}
try {
  if (process.env.PROD_DATABASE_URL?.trim() && identity(dev) === identity(process.env.PROD_DATABASE_URL.trim())) {
    console.error("Migração recusada: DEV_DATABASE_URL aponta para o mesmo destino de PROD_DATABASE_URL.");
    process.exit(2);
  }
  const target = new URL(dev);
  console.log(`Drizzle ${action} direcionado a DEV_DATABASE_URL (${target.hostname}${target.pathname}); confirme que este é um banco de desenvolvimento isolado.`);
} catch (error) {
  console.error("DEV_DATABASE_URL inválida; esperado mysql://...", error instanceof Error ? error.message : "");
  process.exit(2);
}
const result = spawnSync("pnpm", ["exec", "drizzle-kit", action], {
  stdio: "inherit",
  env: { ...process.env, DRIZZLE_MIGRATION_TARGET: "development", DRIZZLE_DEV_CONFIRMED: "1" },
});
if (result.error) { console.error("Não foi possível iniciar drizzle-kit:", result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
