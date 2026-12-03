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

const directUrl = process.env.SUPABASE_DIRECT_URL?.trim();
if (!directUrl) {
  console.error("SUPABASE_DIRECT_URL não definida. DATABASE_URL e SUPABASE_DATABASE_URL não serão usadas como fallback para migrações.");
  process.exit(2);
}

try {
  const target = new URL(directUrl);
  if (!["postgres:", "postgresql:"].includes(target.protocol.toLowerCase())) {
    throw new Error("Somente PostgreSQL é permitido para migrações DEV.");
  }
  if (target.port !== "5432") {
    throw new Error("SUPABASE_DIRECT_URL deve usar a conexão direta na porta 5432.");
  }
  const host = target.hostname.toLowerCase();
  if (!host.endsWith(".supabase.co") && !host.endsWith(".pooler.supabase.com")) {
    throw new Error("SUPABASE_DIRECT_URL deve apontar para host direto Supabase ou Session Pooler.");
  }
} catch (error) {
  console.error("Migração recusada: SUPABASE_DIRECT_URL inválida; esperado host direto Supabase ou Session Pooler PostgreSQL na porta 5432.", error instanceof Error ? error.message : "");
  process.exit(2);
}

console.log(`Drizzle ${action} direcionado exclusivamente a SUPABASE_DIRECT_URL (Supabase DEV, porta 5432); DATABASE_URL não será consultada.`);
const result = spawnSync("pnpm", ["exec", "drizzle-kit", action], {
  stdio: "inherit",
  env: { ...process.env, DRIZZLE_DEV_CONFIRMED: "1" },
});
if (result.error) {
  console.error("Não foi possível iniciar drizzle-kit:", result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
