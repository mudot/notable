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
  it("recusa sem confirmação explícita", () => expect(run([], { DEV_DATABASE_URL: "mysql://u:p@127.0.0.1/dev", NODE_ENV: "test" })).toContain("--confirm-dev"));
  it("recusa NODE_ENV=production mesmo com confirmação", () => expect(run(["--confirm-dev"], { DEV_DATABASE_URL: "mysql://u:p@127.0.0.1/dev", NODE_ENV: "production" })).toContain("NODE_ENV=production"));
  it("recusa sem DEV_DATABASE_URL e não usa DATABASE_URL como fallback", () => expect(run(["--confirm-dev"], { DATABASE_URL: "mysql://u:p@127.0.0.1/prod", DEV_DATABASE_URL: "", NODE_ENV: "test" })).toContain("DEV_DATABASE_URL não definida"));
  it("recusa destino igual a PROD_DATABASE_URL", () => expect(run(["--confirm-dev"], { DEV_DATABASE_URL: "mysql://u:p@127.0.0.1/prod", PROD_DATABASE_URL: "mysql://readonly:secret@127.0.0.1/prod", NODE_ENV: "test" })).toContain("mesmo destino"));
});
