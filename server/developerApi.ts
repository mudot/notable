import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { developerApiKeys, plugins } from "../drizzle/schema";
import { getDb } from "./db";

const manifestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(20).max(1000),
  repo_url: z.string().url().max(2048).refine(v => v.startsWith("https://")),
  category: z.string().trim().min(2).max(80).default("Developer tools"),
  entrypoint_url: z.string().url().max(2048).refine(v => v.startsWith("https://")),
  permissions: z.array(z.enum(["storage", "read:tasks", "write:tasks", "tasks:read", "tasks:write", "read:profile"])).max(16).default([]),
  visibility: z.enum(["public", "private"]).default("public"),
}).passthrough();

const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

export async function createDeveloperApiKey(userId: number, name: string) {
  const db = await database();
  const apiKey = `nt_dev_${randomBytes(32).toString("base64url")}`;
  const [record] = await db.insert(developerApiKeys).values({ userId, name: name.trim(), apiKeyHash: hashKey(apiKey) }).returning({ id: developerApiKeys.id, name: developerApiKeys.name, createdAt: developerApiKeys.createdAt });
  return { ...record, apiKey };
}

export async function listDeveloperApiKeys(userId: number) {
  const db = await database();
  return db.select({ id: developerApiKeys.id, name: developerApiKeys.name, lastUsedAt: developerApiKeys.lastUsedAt, createdAt: developerApiKeys.createdAt }).from(developerApiKeys).where(eq(developerApiKeys.userId, userId)).orderBy(desc(developerApiKeys.createdAt));
}

export async function listDeveloperPlugins(userId: number) {
  const db = await database();
  return db.select({ id: plugins.id, name: plugins.name, status: plugins.status, visibility: plugins.visibility, createdAt: plugins.createdAt }).from(plugins).where(eq(plugins.authorId, userId)).orderBy(desc(plugins.createdAt));
}

type ApiUser = { id: number };
async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization") ?? "";
    const match = /^Bearer (nt_dev_[A-Za-z0-9_-]{40,})$/.exec(header);
    if (!match) { res.status(401).json({ error: "API key ausente ou inválida." }); return; }
    const presentedHash = hashKey(match[1]);
    const db = await database();
    const [record] = await db.select({ id: developerApiKeys.id, userId: developerApiKeys.userId, apiKeyHash: developerApiKeys.apiKeyHash }).from(developerApiKeys).where(eq(developerApiKeys.apiKeyHash, presentedHash)).limit(1);
    if (!record) { res.status(401).json({ error: "API key ausente ou inválida." }); return; }
    const a = Buffer.from(record.apiKeyHash, "hex"), b = Buffer.from(presentedHash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) { res.status(401).json({ error: "API key ausente ou inválida." }); return; }
    await db.update(developerApiKeys).set({ lastUsedAt: new Date() }).where(eq(developerApiKeys.id, record.id));
    (req as Request & { developer?: ApiUser }).developer = { id: record.userId };
    next();
  } catch (error) { next(error); }
}

export function registerDeveloperApiRoutes(app: Express) {
  app.post("/api/v1/plugins", authenticate, async (req: Request & { developer?: ApiUser }, res) => {
    const parsed = manifestSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Manifest inválido.", details: parsed.error.flatten() }); return; }
    try {
      const db = await database();
      const manifest = parsed.data;
      const visibility = manifest.visibility;
      const [plugin] = await db.insert(plugins).values({
        id: `api-${randomBytes(12).toString("hex")}`,
        name: manifest.name,
        description: manifest.description,
        authorId: req.developer!.id,
        iconUrl: typeof manifest.icon_url === "string" ? manifest.icon_url : null,
        repoUrl: manifest.repo_url,
        category: manifest.category,
        visibility,
        manifest: req.body as Record<string, unknown>,
        status: visibility === "private" ? "approved" : "pending",
      }).returning({ id: plugins.id, name: plugins.name, status: plugins.status, visibility: plugins.visibility, createdAt: plugins.createdAt });
      res.status(201).json({ plugin });
    } catch (error) {
      console.error("[Developer API] Plugin submission failed:", error instanceof Error ? error.name : "UnknownError");
      res.status(500).json({ error: "Não foi possível registrar o plugin." });
    }
  });
  app.get("/api/v1/plugins/status", authenticate, async (req: Request & { developer?: ApiUser }, res) => {
    try { res.json({ plugins: await listDeveloperPlugins(req.developer!.id) }); }
    catch (error) { console.error("[Developer API] Status failed:", error instanceof Error ? error.name : "UnknownError"); res.status(500).json({ error: "Não foi possível carregar os plugins." }); }
  });
}
