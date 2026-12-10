import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import { users } from "../drizzle/schema";

const email = (process.env.ADMIN_EMAIL ?? "ricardogomes@live.com").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const databaseUrl = process.env.SUPABASE_DATABASE_URL ?? "";

function validateDevTarget() {
  if (process.env.NODE_ENV === "production" || process.env.SUPABASE_ENV !== "development" || process.env.ALLOW_ADMIN_SEED_DEV !== "YES") {
    throw new Error("Seed recusado: defina SUPABASE_ENV=development e ALLOW_ADMIN_SEED_DEV=YES em um ambiente isolado de desenvolvimento.");
  }
  if (!supabaseUrl || !serviceRoleKey || !databaseUrl) throw new Error("Configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e SUPABASE_DATABASE_URL no ambiente DEV.");
  if (password.length < 20) throw new Error("Defina ADMIN_PASSWORD com pelo menos 20 caracteres; não há senha padrão.");
  const authHost = new URL(supabaseUrl).hostname;
  const authRef = authHost.split(".")[0];
  const db = new URL(databaseUrl);
  const user = decodeURIComponent(db.username);
  if (!authHost.endsWith(".supabase.co") || authRef === "qxzteurmzwcjgglvnmcs" || !user.endsWith(`.${authRef}`)) {
    throw new Error("Seed recusado: SUPABASE_URL e SUPABASE_DATABASE_URL não identificam o mesmo projeto DEV permitido.");
  }
}

async function main() {
  validateDevTarget();
  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`Não foi possível criar o usuário admin no Supabase Auth: ${error.message}`);
  if (!data.user) throw new Error("Supabase Auth não retornou o usuário criado.");
  const client = postgres(databaseUrl, { ssl: "require", max: 1, connect_timeout: 10 });
  try {
    const db = drizzle(client);
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      await db.update(users).set({ role: "admin", openId: data.user.id, email }).where(eq(users.id, existing.id));
    } else {
      await db.insert(users).values({ openId: data.user.id, email, name: "Ricardo dos Santos Lourenço", loginMethod: "email", role: "admin" });
    }
    console.log(`Usuário admin provisionado em DEV: ${email}`);
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Falha no seed admin."); process.exitCode = 1; });
