import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamExtensions, teamMembers } from "../drizzle/schema";
import { getDb } from "./db";

const EXTENSION_ID = "urgent-webhooks";
const KEY_CONTEXT = "assisttask:team-urgent-webhook:v1";
const TIMEOUT_MS = 3_000;
type TeamDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function database(): Promise<TeamDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function requireMembership(db: TeamDatabase, userId: number, teamId: number) {
  const [row] = await db.select({ role: teamMembers.role }).from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return row;
}

function encryptionKey(): Buffer {
  const secret = process.env.MANUS_JWT_SECRET;
  if (!secret) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "A configuração segura do webhook não está disponível." });
  return createHash("sha256").update(KEY_CONTEXT).update("\0").update(secret).digest();
}

function encryptUrl(url: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

function decryptUrl(encoded: string): string {
  const [ivText, tagText, ciphertextText, ...extra] = encoded.split(".");
  if (!ivText || !tagText || !ciphertextText || extra.length) throw new Error("Invalid encrypted webhook configuration");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}

function validateWebhookUrl(rawUrl: string): URL {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma URL de webhook válida do Slack ou Discord." }); }
  const host = url.hostname.toLowerCase();
  const slack = host === "hooks.slack.com" && /^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
  const discord = (host === "discord.com" || host === "discordapp.com") && /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(url.pathname);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || (!slack && !discord)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "A URL deve ser um webhook HTTPS válido do Slack ou Discord." });
  }
  return url;
}

function settingsOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export async function configureTeamUrgentWebhook(userId: number, teamId: number, rawUrl: string | null): Promise<{ configured: boolean }> {
  const db = await database();
  const member = await requireMembership(db, userId, teamId);
  if (member.role !== "owner") throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono do grupo pode configurar este webhook." });
  const [extension] = await db.select({ id: teamExtensions.id, settingsJson: teamExtensions.settingsJson })
    .from(teamExtensions).where(and(eq(teamExtensions.teamId, teamId), eq(teamExtensions.extensionId, EXTENSION_ID), eq(teamExtensions.isEnabled, true))).limit(1);
  if (!extension) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Instale a extensão de webhooks urgentes antes de configurá-la." });

  let settings: Record<string, unknown>;
  if (rawUrl === null) {
    settings = { ...settingsOf(extension.settingsJson) };
    delete settings.webhookUrlCiphertext;
  } else {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma URL de webhook válida do Slack ou Discord." });
    const url = validateWebhookUrl(rawUrl.trim());
    settings = { ...settingsOf(extension.settingsJson), webhookUrlCiphertext: encryptUrl(url.toString()) };
  }
  await db.update(teamExtensions).set({ settingsJson: settings }).where(eq(teamExtensions.id, extension.id));
  return { configured: rawUrl !== null };
}

export async function teamUrgentWebhookConfigured(userId: number, teamId: number): Promise<boolean> {
  const db = await database();
  await requireMembership(db, userId, teamId);
  const [extension] = await db.select({ settingsJson: teamExtensions.settingsJson }).from(teamExtensions)
    .where(and(eq(teamExtensions.teamId, teamId), eq(teamExtensions.extensionId, EXTENSION_ID), eq(teamExtensions.isEnabled, true))).limit(1);
  const ciphertext = settingsOf(extension?.settingsJson).webhookUrlCiphertext;
  return typeof ciphertext === "string" && ciphertext.length > 0;
}

export async function notifyUrgentTeamTask(teamId: number, task: { id: number; title: string; description?: string | null; priority: string }): Promise<void> {
  if (task.priority !== "urgent") return;
  try {
    const db = await database();
    const [extension] = await db.select({ settingsJson: teamExtensions.settingsJson }).from(teamExtensions)
      .where(and(eq(teamExtensions.teamId, teamId), eq(teamExtensions.extensionId, EXTENSION_ID), eq(teamExtensions.isEnabled, true))).limit(1);
    const encrypted = settingsOf(extension?.settingsJson).webhookUrlCiphertext;
    if (typeof encrypted !== "string" || !encrypted) return;
    const url = validateWebhookUrl(decryptUrl(encrypted));
    const text = `Tarefa urgente: ${task.title}\n${task.description ?? ""}`.trim();
    const body = url.hostname === "hooks.slack.com" ? { text } : { content: text };
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
  } catch {
    // Webhook delivery is best-effort: never expose secrets or interrupt task workflows.
  }
}
