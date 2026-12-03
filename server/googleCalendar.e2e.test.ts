import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { users, tasks, googleCalendarConnections, taskCalendarEvents } from "../drizzle/schema";
import { registerGoogleCalendarOAuthRoutes, GOOGLE_OAUTH_STATE_COOKIE } from "./googleCalendarOAuth";
import { encryptGoogleToken, decryptGoogleToken, GOOGLE_CALENDAR_SCOPE } from "./googleCalendar";
import { disconnectGoogleCalendar, removeTaskFromGoogleCalendar } from "./googleCalendarService";
import { getDb } from "./db";

const adminUrl = process.env.GCAL_E2E_ADMIN_URL;
const enabled = Boolean(adminUrl);
const describeE2E = enabled ? describe : describe.skip;
const TEST_SECRET = "e2e-only-token-key";

describeE2E("Google Calendar E2E (MariaDB efêmero; fetch Google mockado)", () => {
  let databaseName = `notable_calendar_e2e_${process.pid}_${Date.now()}`;
  let admin: mysql.Connection;
  let pool: mysql.Pool;
  let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  let appServer: Server;
  let appOrigin: string;
  let userA: number;
  let userB: number;
  let testServer: mysql.Connection;

  const serviceDeps = (fetchImpl: typeof fetch) => ({
    getDb: async () => db,
    fetchImpl,
    clientId: "e2e-client",
    clientSecret: "e2e-secret",
    encryptToken: (token: string) => encryptGoogleToken(token, TEST_SECRET),
    decryptToken: (token: string) => decryptGoogleToken(token, TEST_SECRET),
    refreshToken: async () => ({ accessToken: "refreshed", expiresIn: 3600, refreshToken: "refresh" }),
  });

  async function countConnections(userId?: number) {
    const [rows] = await testServer.query(
      userId === undefined
        ? "SELECT COUNT(*) AS count FROM google_calendar_connections"
        : "SELECT COUNT(*) AS count FROM google_calendar_connections WHERE userId = ?",
      userId === undefined ? [] : [userId],
    ) as [{ count: number }[], unknown];
    return Number(rows[0]?.count ?? 0);
  }

  async function createConnection(userId: number) {
    await db.insert(googleCalendarConnections).values({
      userId,
      accessTokenCiphertext: encryptGoogleToken("access", TEST_SECRET),
      refreshTokenCiphertext: encryptGoogleToken("refresh", TEST_SECRET),
      expiresAt: new Date(Date.now() + 3_600_000),
      scope: GOOGLE_CALENDAR_SCOPE,
    });
  }

  async function createEventMapping(userId: number, taskId: number, eventId: string) {
    await db.insert(taskCalendarEvents).values({
      userId, taskId, eventId, syncedTitle: "E2E task", syncedDescription: null,
      syncedStartAt: new Date("2026-12-04T10:00:00Z"), syncedEndAt: new Date("2026-12-04T10:30:00Z"),
    });
  }

  async function oauthCall(path: string, stateCookie = "valid-state") {
    return fetch(`${appOrigin}${path}`, {
      redirect: "manual",
      headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE}=${stateCookie}` },
    });
  }

  beforeAll(async () => {
    if (!adminUrl) return;
    const adminConnectionUrl = new URL(adminUrl);
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(adminConnectionUrl.hostname)) {
      throw new Error("GCAL_E2E_ADMIN_URL deve apontar exclusivamente para localhost; refusing non-local E2E database");
    }
    const adminBase = `${adminConnectionUrl.protocol}//${adminConnectionUrl.username}:${adminConnectionUrl.password}@${adminConnectionUrl.host}`;
    admin = await mysql.createConnection(adminUrl);
    try {
      await admin.query(`CREATE DATABASE \`${databaseName}\``);
      const testUrl = `${adminBase}/${databaseName}`;
      execFileSync("pnpm", ["db:migrate"], {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: testUrl, DRIZZLE_DATABASE_URL: testUrl },
        stdio: "pipe",
      });
      pool = mysql.createPool(testUrl);
      db = drizzle(pool) as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
      testServer = await mysql.createConnection(testUrl);

      const app = express();
      registerGoogleCalendarOAuthRoutes(app, {
        getDb: async () => db,
        authenticateRequest: vi.fn(async req => {
          const id = req.query.user === "b" ? userB : userA;
          return { id } as Awaited<ReturnType<typeof import("./_core/sdk").sdk.authenticateRequest>>;
        }),
        clientId: "e2e-client", clientSecret: "e2e-secret", redirectUri: "https://notable.test/api/calendar/google/callback",
        isProduction: true,
        encryptToken: token => encryptGoogleToken(token, TEST_SECRET),
        decryptToken: token => decryptGoogleToken(token, TEST_SECRET),
        exchangeCode: vi.fn(async () => ({ accessToken: "e2e-access-token", refreshToken: "e2e-refresh-token", expiresIn: 3600, scope: GOOGLE_CALENDAR_SCOPE })),
      });
      appServer = createServer(app);
      await new Promise<void>(resolve => appServer.listen(0, "127.0.0.1", resolve));
      const address = appServer.address();
      if (!address || typeof address === "string") throw new Error("Could not bind E2E HTTP server");
      appOrigin = `http://127.0.0.1:${address.port}`;
    } catch (error) {
      await pool?.end().catch(() => undefined);
      await testServer?.end().catch(() => undefined);
      await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``).catch(() => undefined);
      throw error;
    }
  }, 60_000);

  beforeEach(async () => {
    await db.delete(taskCalendarEvents);
    await db.delete(googleCalendarConnections);
    await db.delete(tasks);
    await db.delete(users);
    const [a] = await db.insert(users).values({ openId: `e2e-a-${process.pid}-${Date.now()}` }).$returningId();
    const [b] = await db.insert(users).values({ openId: `e2e-b-${process.pid}-${Date.now()}` }).$returningId();
    userA = a.id;
    userB = b.id;
  });

  afterAll(async () => {
    try {
      if (appServer?.listening) await new Promise<void>(resolve => appServer.close(() => resolve()));
      await testServer?.end();
      await pool?.end();
    } finally {
      if (admin) {
        try { await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); }
        finally { await admin.end(); }
      }
    }
  }, 30_000);

  it("callback OAuth válido persiste tokens cifrados apenas para a conta autenticada", async () => {
    const response = await oauthCall("/api/calendar/google/callback?code=good&state=valid-state");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("calendar=connected");
    expect(await countConnections(userA)).toBe(1);
    const [rows] = await testServer.query("SELECT * FROM google_calendar_connections WHERE userId = ?", [userA]) as [Record<string, unknown>[], unknown];
    expect(decryptGoogleToken(String(rows[0]?.accessTokenCiphertext), TEST_SECRET)).toBe("e2e-access-token");
    expect(decryptGoogleToken(String(rows[0]?.refreshTokenCiphertext), TEST_SECRET)).toBe("e2e-refresh-token");
    expect(await countConnections(userB)).toBe(0);
  });

  it("segundo usuário não consegue consultar a conexão da primeira conta", async () => {
    const response = await oauthCall("/api/calendar/google/callback?code=good&state=valid-state&user=b");
    expect(response.headers.get("location")).toContain("calendar=connected");
    const own = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userB));
    expect(own).toHaveLength(1);
    expect(await countConnections(userA)).toBe(0);
  });

  it("state inválido redireciona com erro e não grava conexão", async () => {
    const response = await oauthCall("/api/calendar/google/callback?code=good&state=attacker-state", "valid-state");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("calendar=error");
    expect(await countConnections()).toBe(0);
  });

  it("desconexão revoga e remove tokens do usuário, preservando mapeamento/evento remoto existente", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "mapped e2e", priority: "medium", status: "todo" }).$returningId();
    await createEventMapping(userA, task.id, "remote-event-a");
    const revokeFetch = vi.fn(async () => new Response(null, { status: 200 }));
    await disconnectGoogleCalendar(userA, serviceDeps(revokeFetch as typeof fetch));
    expect(revokeFetch).toHaveBeenCalledOnce();
    expect(await countConnections(userA)).toBe(0);
    const [maps] = await testServer.query("SELECT eventId FROM task_calendar_events WHERE userId = ?", [userA]) as [{ eventId: string }[], unknown];
    expect(maps.map(row => row.eventId)).toEqual(["remote-event-a"]);
  });

  it("resposta Google 204 remove evento e limpa mapeamento", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "remove 204", priority: "medium", status: "todo" }).$returningId();
    await createEventMapping(userA, task.id, "event-204");
    const googleFetch = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(removeTaskFromGoogleCalendar(userA, task.id, serviceDeps(googleFetch as typeof fetch))).resolves.toMatchObject({ success: true, removed: true });
    expect(googleFetch).toHaveBeenCalledOnce();
    const [rows] = await testServer.query("SELECT COUNT(*) AS count FROM task_calendar_events WHERE userId = ? AND taskId = ?", [userA, task.id]) as [{ count: number }[], unknown];
    expect(Number(rows[0]?.count)).toBe(0);
  });

  it("HTTP 410 retorna mensagem clara e preserva mapeamento para consistência", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "remove 410", priority: "medium", status: "todo" }).$returningId();
    await createEventMapping(userA, task.id, "event-410");
    const googleFetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Gone" } }), { status: 410 }));
    await expect(removeTaskFromGoogleCalendar(userA, task.id, serviceDeps(googleFetch as typeof fetch))).rejects.toMatchObject({ message: expect.stringContaining("Tente novamente") });
    const [rows] = await testServer.query("SELECT COUNT(*) AS count FROM task_calendar_events WHERE userId = ? AND taskId = ?", [userA, task.id]) as [{ count: number }[], unknown];
    expect(Number(rows[0]?.count)).toBe(1);
  });
});
