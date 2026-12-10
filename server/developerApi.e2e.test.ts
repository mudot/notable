import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { createDeveloperApiKey } from "./developerApi";
import { registerDeveloperApiRoutes } from "./developerApi";
import { developerApiKeys, plugins, users } from "../drizzle/schema";

describe("Public developer plugin REST API", () => {
  let db: any;
  let server: ReturnType<ReturnType<typeof express>['listen']>;
  let baseUrl = "";
  beforeAll(async () => {
    db = await createPgliteTestDb();
    const app = express(); app.use(express.json()); registerDeveloperApiRoutes(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("No test HTTP port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  }, 60_000);
  afterAll(async () => { await new Promise<void>(resolve => server?.close(() => resolve())); await closeDbForTests().catch(() => undefined); }, 30_000);

  it("authenticates with an API key, stores only its hash, and privately lists the developer's submissions", async () => {
    const [owner] = await db.insert(users).values({ openId: `developer-${process.pid}`, email: `dev-${process.pid}@example.test`, name: "Developer" }).returning();
    const [other] = await db.insert(users).values({ openId: `developer-other-${process.pid}`, email: `other-${process.pid}@example.test`, name: "Other" }).returning();
    const { apiKey } = await createDeveloperApiKey(owner.id, "integration tests");
    const stored = await db.select({ apiKeyHash: developerApiKeys.apiKeyHash }).from(developerApiKeys).where(eq(developerApiKeys.userId, owner.id));
    expect(stored[0].apiKeyHash).not.toBe(apiKey);
    expect((await fetch(`${baseUrl}/api/v1/plugins/status`)).status).toBe(401);
    const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
    const manifest = { name: "Developer App", description: "A developer extension with enough detail for listing.", repo_url: "https://github.com/example/app", category: "Tools", entrypoint_url: "https://developer.example/app", permissions: ["storage"], visibility: "private", extra: { exact: true } };
    const created = await fetch(`${baseUrl}/api/v1/plugins`, { method: "POST", headers, body: JSON.stringify(manifest) });
    expect(created.status).toBe(201);
    const payload = await created.json() as { plugin: { id: string; status: string; visibility: string } };
    expect(payload.plugin).toMatchObject({ status: "approved", visibility: "private" });
    const row = await db.select().from(plugins).where(eq(plugins.id, payload.plugin.id)).limit(1);
    expect(row[0].manifest).toEqual(manifest);
    const listed = await fetch(`${baseUrl}/api/v1/plugins/status`, { headers: { Authorization: `Bearer ${apiKey}` } });
    expect(await listed.json()).toMatchObject({ plugins: [expect.objectContaining({ id: payload.plugin.id })] });
    const publicManifest = { ...manifest, name: "Public App", visibility: "public" };
    const pending = await fetch(`${baseUrl}/api/v1/plugins`, { method: "POST", headers, body: JSON.stringify(publicManifest) });
    expect((await pending.json()).plugin.status).toBe("pending");
    const otherKey = await createDeveloperApiKey(other.id, "other");
    const otherList = await fetch(`${baseUrl}/api/v1/plugins/status`, { headers: { Authorization: `Bearer ${otherKey.apiKey}` } });
    expect(await otherList.json()).toEqual({ plugins: [] });
  });

  it("rejects malformed manifests and invalid bearer credentials", async () => {
    expect((await fetch(`${baseUrl}/api/v1/plugins`, { method: "POST", headers: { Authorization: "Bearer nt_dev_invalid" }, body: "{}" })).status).toBe(401);
    const [owner] = await db.insert(users).values({ openId: `developer-invalid-${process.pid}`, email: `invalid-${process.pid}@example.test` }).returning();
    const { apiKey } = await createDeveloperApiKey(owner.id, "bad manifests");
    expect((await fetch(`${baseUrl}/api/v1/plugins`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ name: "x" }) })).status).toBe(400);
  });
});
