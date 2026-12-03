import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
import { eq } from "drizzle-orm";
import { users, tasks, googleCalendarConnections, taskCalendarEvents } from "../drizzle/schema";
import { registerGoogleCalendarOAuthRoutes, GOOGLE_OAUTH_STATE_COOKIE } from "./googleCalendarOAuth";
import { COOKIE_NAME } from "../shared/const";
import { sdk } from "./_core/sdk";
import { encryptGoogleToken, decryptGoogleToken, GOOGLE_CALENDAR_SCOPE } from "./googleCalendar";
import { disconnectGoogleCalendar, removeTaskFromGoogleCalendar } from "./googleCalendarService";
import { closeDbForTests, getDb } from "./db";

const adminUrl = process.env.GCAL_E2E_ADMIN_URL;
const enabled = Boolean(adminUrl);
const describeE2E = enabled ? describe : describe.skip;
const TEST_SECRET = "e2e-only-token-key";

describeE2E("Google Calendar E2E (MariaDB efêmero; fetch Google mockado)", () => {
  let databaseName = `notable_calendar_e2e_${process.pid}_${Date.now()}`;
  let admin: mysql.Connection;
  let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  let appServer: Server;
  let appOrigin: string;
  let userA: number;
  let userB: number;
  let openIdA: string;
  let openIdB: string;
  let previousEnv: Record<string, string | undefined> = {};
  const nativeFetch = globalThis.fetch;
  let testServer: mysql.Connection;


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

  async function oauthCall(path: string, stateCookie = "valid-state", openId = openIdA) {
    const session = await sdk.createSessionToken(openId);
    return nativeFetch(`${appOrigin}${path}`, { redirect: "manual", headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE}=${stateCookie}; ${COOKIE_NAME}=${session}` } });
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
      for (const key of ["DATABASE_URL", "DEV_DATABASE_URL", "MANUS_JWT_SECRET", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI"]) previousEnv[key] = process.env[key];
      process.env.DATABASE_URL = testUrl;
      process.env.DEV_DATABASE_URL = testUrl;
      process.env.MANUS_JWT_SECRET = TEST_SECRET;
      process.env.GOOGLE_CALENDAR_CLIENT_ID = "e2e-client";
      process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "e2e-secret";
      process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://notable.test/api/calendar/google/callback";
      execFileSync("pnpm", ["run", "db:migrate:dev", "--", "--confirm-dev"], {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: testUrl, DEV_DATABASE_URL: testUrl },
        stdio: "pipe",
      });
      db = (await getDb())!;
      testServer = await mysql.createConnection(testUrl);

      const app = express();
      registerGoogleCalendarOAuthRoutes(app);
      appServer = createServer(app);
      await new Promise<void>(resolve => appServer.listen(0, "127.0.0.1", resolve));
      const address = appServer.address();
      if (!address || typeof address === "string") throw new Error("Could not bind E2E HTTP server");
      appOrigin = `http://127.0.0.1:${address.port}`;
    } catch (error) {
      await closeDbForTests().catch(() => undefined);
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
    openIdA = `e2e-a-${process.pid}-${Date.now()}`; openIdB = `e2e-b-${process.pid}-${Date.now()}`;
    const [a] = await db.insert(users).values({ openId: openIdA }).$returningId();
    const [b] = await db.insert(users).values({ openId: openIdB }).$returningId();
    userA = a.id;
    userB = b.id;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("oauth2.googleapis.com/token")
      ? new Response(JSON.stringify({ access_token: "e2e-access-token", refresh_token: "e2e-refresh-token", expires_in: 3600, scope: GOOGLE_CALENDAR_SCOPE }), { status: 200, headers: { "Content-Type": "application/json" } })
      : new Response(null, { status: 204 })));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    try {
      if (appServer?.listening) await new Promise<void>(resolve => appServer.close(() => resolve()));
      await testServer?.end();
      await closeDbForTests().catch(() => undefined);
    } finally {
      if (admin) {
        try { await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); }
        finally { await admin.end(); }
      }
      for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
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
    const response = await oauthCall("/api/calendar/google/callback?code=good&state=valid-state", "valid-state", openIdB);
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
    vi.stubGlobal("fetch", revokeFetch);
    await disconnectGoogleCalendar(userA);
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
    await expect(removeTaskFromGoogleCalendar(userA, task.id, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ success: true, removed: true });
    expect(googleFetch).toHaveBeenCalledOnce();
    const [rows] = await testServer.query("SELECT COUNT(*) AS count FROM task_calendar_events WHERE userId = ? AND taskId = ?", [userA, task.id]) as [{ count: number }[], unknown];
    expect(Number(rows[0]?.count)).toBe(0);
  });

  it("HTTP 410 retorna mensagem clara e preserva mapeamento para consistência", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "remove 410", priority: "medium", status: "todo" }).$returningId();
    await createEventMapping(userA, task.id, "event-410");
    const googleFetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Gone" } }), { status: 410 }));
    await expect(removeTaskFromGoogleCalendar(userA, task.id, { fetchImpl: googleFetch as typeof fetch })).rejects.toMatchObject({ message: expect.stringContaining("Tente novamente") });
    const [rows] = await testServer.query("SELECT COUNT(*) AS count FROM task_calendar_events WHERE userId = ? AND taskId = ?", [userA, task.id]) as [{ count: number }[], unknown];
    expect(Number(rows[0]?.count)).toBe(1);
  });
});
