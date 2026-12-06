import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { and, count, eq } from "drizzle-orm";
import { users, tasks, googleCalendarConnections, taskCalendarEvents } from "../drizzle/schema";
import { createGoogleOAuthStateTicket, registerGoogleCalendarOAuthRoutes, GOOGLE_OAUTH_STATE_COOKIE } from "./googleCalendarOAuth";
import { encryptGoogleToken, decryptGoogleToken, GOOGLE_CALENDAR_SCOPE, GOOGLE_CALENDAR_SCOPES } from "./googleCalendar";
import { disconnectGoogleCalendar, removeTaskFromGoogleCalendar, syncTaskToGoogleCalendar } from "./googleCalendarService";
import { closeDbForTests } from "./db";
import { createPgliteTestDb } from "./testDb";

const describeE2E = describe;
const TEST_SECRET = "e2e-only-token-key";

describeE2E("Google Calendar E2E (PGlite em memória; fetch Google mockado)", () => {
  let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
  let appServer: Server;
  let appOrigin: string;
  let userA: number;
  let userB: number;
  let openIdA: string;
  let openIdB: string;
  let previousEnv: Record<string, string | undefined> = {};
  const nativeFetch = globalThis.fetch;
  let grantedScope = GOOGLE_CALENDAR_SCOPES.join(" ");
  let tokenExchangeForms: URLSearchParams[] = [];


  async function countConnections(userId?: number) {
    const query = db.select({ value: count() }).from(googleCalendarConnections);
    const [row] = userId === undefined ? await query : await query.where(eq(googleCalendarConnections.userId, userId));
    return Number(row?.value ?? 0);
  }

  async function createConnection(userId: number) {
    await db.insert(googleCalendarConnections).values({
      userId,
      accessTokenCiphertext: encryptGoogleToken("access", TEST_SECRET),
      refreshTokenCiphertext: encryptGoogleToken("refresh", TEST_SECRET),
      expiresAt: new Date(Date.now() + 3_600_000),
      scope: GOOGLE_CALENDAR_SCOPES.join(" "),
    });
  }

  async function createEventMapping(userId: number, taskId: number, eventId: string) {
    await db.insert(taskCalendarEvents).values({
      userId, taskId, eventId, syncedTitle: "E2E task", syncedDescription: null,
      syncedStartAt: new Date("2026-12-04T10:00:00Z"), syncedEndAt: new Date("2026-12-04T10:30:00Z"),
    });
  }

  async function oauthCall(path: string, stateCookie = "valid-state", openId = openIdA) {
    const ticket = await createGoogleOAuthStateTicket(stateCookie, openId);
    return nativeFetch(`${appOrigin}${path}`, { redirect: "manual", headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE}=${ticket}` } });
  }

  beforeAll(async () => {
    for (const key of ["MANUS_JWT_SECRET", "GOOGLE_OAUTH_STATE_SECRET", "SUPABASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI"]) previousEnv[key] = process.env[key];
    // Existing Calendar token-at-rest encryption still derives its key from this legacy-named secret.
    process.env.MANUS_JWT_SECRET = TEST_SECRET;
    process.env.GOOGLE_OAUTH_STATE_SECRET = "e2e-only-google-oauth-state-secret-32chars";
    process.env.SUPABASE_URL = "https://e2e.supabase.co";
    process.env.GOOGLE_CLIENT_ID = "e2e-client";
    process.env.GOOGLE_CLIENT_SECRET = "e2e-secret";
    process.env.GOOGLE_REDIRECT_URI = "https://notable.test/api/auth/google/callback";
    process.env.GOOGLE_CALENDAR_CLIENT_ID = "legacy-client-must-not-win";
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "legacy-secret-must-not-win";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://notable.test/legacy-callback-must-not-win";
    db = await createPgliteTestDb();
    const app = express();
    registerGoogleCalendarOAuthRoutes(app);
    appServer = createServer(app);
    await new Promise<void>(resolve => appServer.listen(0, "127.0.0.1", resolve));
    const address = appServer.address();
    if (!address || typeof address === "string") throw new Error("Could not bind E2E HTTP server");
    appOrigin = `http://127.0.0.1:${address.port}`;
  }, 60_000);

  beforeEach(async () => {
    grantedScope = GOOGLE_CALENDAR_SCOPES.join(" ");
    tokenExchangeForms = [];
    await db.delete(taskCalendarEvents);
    await db.delete(googleCalendarConnections);
    await db.delete(tasks);
    await db.delete(users);
    openIdA = `e2e-a-${process.pid}-${Date.now()}`; openIdB = `e2e-b-${process.pid}-${Date.now()}`;
    const [a] = await db.insert(users).values({ openId: openIdA }).returning({ id: users.id });
    const [b] = await db.insert(users).values({ openId: openIdB }).returning({ id: users.id });
    userA = a.id;
    userB = b.id;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("oauth2.googleapis.com/token")) {
        tokenExchangeForms.push(new URLSearchParams(String(init?.body ?? "")));
        return new Response(JSON.stringify({ access_token: "e2e-access-token", refresh_token: "e2e-refresh-token", expires_in: 3600, scope: grantedScope }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 204 });
    }));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    try {
      if (appServer?.listening) await new Promise<void>(resolve => appServer.close(() => resolve()));
      await closeDbForTests().catch(() => undefined);
    } finally {
      for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  }, 30_000);

  it("callback OAuth válido persiste tokens cifrados apenas para a conta autenticada", async () => {
    const response = await oauthCall("/api/auth/google/callback?code=good&state=valid-state");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("calendar=connected");
    expect(tokenExchangeForms[0]?.get("client_id")).toBe("e2e-client");
    expect(tokenExchangeForms[0]?.get("client_secret")).toBe("e2e-secret");
    expect(tokenExchangeForms[0]?.get("redirect_uri")).toBe("https://notable.test/api/auth/google/callback");
    expect(await countConnections(userA)).toBe(1);
    const [row] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(decryptGoogleToken(String(row?.accessTokenCiphertext), TEST_SECRET)).toBe("e2e-access-token");
    expect(decryptGoogleToken(String(row?.refreshTokenCiphertext), TEST_SECRET)).toBe("e2e-refresh-token");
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

  it("não grava tokens se o usuário não conceder ambos os escopos", async () => {
    grantedScope = GOOGLE_CALENDAR_SCOPE;
    const response = await oauthCall("/api/calendar/google/callback?code=good&state=valid-state");
    expect(response.headers.get("location")).toContain("calendar=denied");
    expect(await countConnections()).toBe(0);
  });

  it("renova token expirado antes de chamar Calendar API e persiste o novo access token cifrado", async () => {
    await createConnection(userA);
    await db.update(googleCalendarConnections).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(googleCalendarConnections.userId, userA));
    const [task] = await db.insert(tasks).values({ userId: userA, title: "proactive refresh", dueAt: new Date("2026-12-08T10:00:00Z"), priority: "medium", status: "todo" }).returning({ id: tasks.id });
    const authHeaders: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "refreshed-access", expires_in: 3600 }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      authHeaders.push(String(new Headers(init?.headers).get("Authorization")));
      return new Response(JSON.stringify({ id: "refreshed-event" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(syncTaskToGoogleCalendar(userA, task.id, { fetchImpl: fetchImpl as typeof fetch })).resolves.toMatchObject({ success: true, eventId: "refreshed-event" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(authHeaders).toEqual(["Bearer refreshed-access"]);
    const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(decryptGoogleToken(String(connection?.accessTokenCiphertext), TEST_SECRET)).toBe("refreshed-access");
    expect(connection?.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("desconexão revoga e remove tokens do usuário, preservando mapeamento/evento remoto existente", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "mapped e2e", priority: "medium", status: "todo" }).returning({ id: tasks.id });
    await createEventMapping(userA, task.id, "remote-event-a");
    const revokeFetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", revokeFetch);
    await disconnectGoogleCalendar(userA);
    expect(revokeFetch).toHaveBeenCalledOnce();
    expect(await countConnections(userA)).toBe(0);
    const maps = await db.select({ eventId: taskCalendarEvents.eventId }).from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userA));
    expect(maps.map(row => row.eventId)).toEqual(["remote-event-a"]);
  });

  it("resposta Google 204 remove evento e limpa mapeamento", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "remove 204", priority: "medium", status: "todo" }).returning({ id: tasks.id });
    await createEventMapping(userA, task.id, "event-204");
    const googleFetch = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(removeTaskFromGoogleCalendar(userA, task.id, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ success: true, removed: true });
    expect(googleFetch).toHaveBeenCalledOnce();
    const rows = await db.select({ value: count() }).from(taskCalendarEvents).where(and(eq(taskCalendarEvents.userId, userA), eq(taskCalendarEvents.taskId, task.id)));
    expect(Number(rows[0]?.value)).toBe(0);
  });

  it("HTTP 410 retorna mensagem clara e preserva mapeamento para consistência", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "remove 410", priority: "medium", status: "todo" }).returning({ id: tasks.id });
    await createEventMapping(userA, task.id, "event-410");
    const googleFetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Gone" } }), { status: 410 }));
    await expect(removeTaskFromGoogleCalendar(userA, task.id, { fetchImpl: googleFetch as typeof fetch })).rejects.toMatchObject({ message: expect.stringContaining("Tente novamente") });
    const rows = await db.select({ value: count() }).from(taskCalendarEvents).where(and(eq(taskCalendarEvents.userId, userA), eq(taskCalendarEvents.taskId, task.id)));
    expect(Number(rows[0]?.value)).toBe(1);
  });
});
