import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const cli = resolve(process.cwd(), "node_modules/.bin/tsx");
const script = resolve(process.cwd(), "scripts/dev-db-command.ts");
function run(args: string[], env: Record<string, string | undefined>) {
  try { execFileSync(cli, [script, "migrate", ...args], { env: { ...process.env, ...env }, stdio: "pipe" }); return ""; }
  catch (e) { return String((e as { stderr?: Buffer }).stderr?.toString() ?? e); }
}
describe("guardas de migração de desenvolvimento", () => {
  const direct = "postgresql://u:p@db.dev-project.supabase.co:5432/postgres?sslmode=require";
  it("recusa sem confirmação explícita", () => expect(run([], { SUPABASE_DIRECT_URL: direct, NODE_ENV: "test" })).toContain("--confirm-dev"));
  it("recusa NODE_ENV=production mesmo com confirmação", () => expect(run(["--confirm-dev"], { SUPABASE_DIRECT_URL: direct, NODE_ENV: "production" })).toContain("NODE_ENV=production"));
  it("recusa sem SUPABASE_DIRECT_URL e não usa outras URLs como fallback", () => expect(run(["--confirm-dev"], { DATABASE_URL: "mysql://u:p@127.0.0.1/prod", SUPABASE_DATABASE_URL: "postgresql://u:p@db.runtime.supabase.co:6543/postgres", SUPABASE_DIRECT_URL: "", NODE_ENV: "test" })).toContain("SUPABASE_DIRECT_URL não definida"));
  it("recusa pooler na porta 6543 como alvo de migração", () => expect(run(["--confirm-dev"], { SUPABASE_DIRECT_URL: "postgresql://u:p@aws-0.pooler.supabase.com:6543/postgres", NODE_ENV: "test" })).toContain("porta 5432"));
  it("recusa URLs que não apontam para host Supabase ou Session Pooler", () => expect(run(["--confirm-dev"], { SUPABASE_DIRECT_URL: "postgresql://u:p@localhost:5432/postgres", NODE_ENV: "test" })).toContain("Session Pooler"));
});
