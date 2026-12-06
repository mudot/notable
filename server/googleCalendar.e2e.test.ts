import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { and, count, eq } from "drizzle-orm";
import { users, tasks, googleCalendarConnections, taskCalendarEvents } from "../drizzle/schema";
import { createGoogleOAuthStateTicket, registerGoogleCalendarOAuthRoutes, GOOGLE_OAUTH_STATE_COOKIE } from "./googleCalendarOAuth";
import { encryptGoogleToken, decryptGoogleToken, GOOGLE_CALENDAR_SCOPE, GOOGLE_CALENDAR_SCOPES } from "./googleCalendar";
import { disconnectGoogleCalendar, ensureGoogleCalendarWatch, importGoogleEventAsTask, listExternalGoogleCalendarEvents, removeTaskFromGoogleCalendar, renewExpiringGoogleCalendarWatches, syncEventsFromGoogle, syncTaskToGoogleCalendar, verifyGoogleChannelToken } from "./googleCalendarService";
import { registerGoogleCalendarWebhookRoute } from "./googleCalendarWebhook";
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
    for (const key of ["MANUS_JWT_SECRET", "GOOGLE_OAUTH_STATE_SECRET", "SUPABASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "GOOGLE_CALENDAR_WEBHOOK_URL", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI"]) previousEnv[key] = process.env[key];
    // Existing Calendar token-at-rest encryption still derives its key from this legacy-named secret.
    process.env.MANUS_JWT_SECRET = TEST_SECRET;
    process.env.GOOGLE_OAUTH_STATE_SECRET = "e2e-only-google-oauth-state-secret-32chars";
    process.env.SUPABASE_URL = "https://e2e.supabase.co";
    process.env.GOOGLE_CLIENT_ID = "e2e-client";
    process.env.GOOGLE_CLIENT_SECRET = "e2e-secret";
    process.env.GOOGLE_REDIRECT_URI = "https://notable.test/api/auth/google/callback";
    process.env.GOOGLE_CALENDAR_WEBHOOK_URL = "https://notable.test/api/calendar/webhook";
    process.env.GOOGLE_CALENDAR_CLIENT_ID = "legacy-client-must-not-win";
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "legacy-secret-must-not-win";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://notable.test/legacy-callback-must-not-win";
    db = await createPgliteTestDb();
    const app = express();
    registerGoogleCalendarOAuthRoutes(app);
    registerGoogleCalendarWebhookRoute(app);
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

  it("faz carga inicial completa e persiste o syncToken retornado pelo Google", async () => {
    await createConnection(userA);
    const googleFetch = vi.fn(async () => new Response(JSON.stringify({
      items: [{ id: "external-1", summary: "Revisar proposta", start: { dateTime: "2026-12-08T10:00:00Z" }, end: { dateTime: "2026-12-08T10:45:00Z" } }],
      nextSyncToken: "cursor-inicial",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(syncEventsFromGoogle(userA, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ received: 1, updated: 0 });
    const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(connection?.syncToken).toBe("cursor-inicial");
    expect(await db.select().from(tasks).where(eq(tasks.userId, userA))).toHaveLength(0); // Sem importação automática.
    expect(new URL(String(googleFetch.mock.calls[0]?.[0])).searchParams.get("syncToken")).toBeNull();
  });

  it("reconstrói a lista completa quando o syncToken é invalidado (HTTP 410)", async () => {
    await createConnection(userA);
    await db.update(googleCalendarConnections).set({ syncToken: "cursor-antigo" }).where(eq(googleCalendarConnections.userId, userA));
    const googleFetch = vi.fn(async (input: string | URL | Request) => {
      if (new URL(String(input)).searchParams.has("syncToken")) return new Response(JSON.stringify({ error: { message: "Sync token expired" } }), { status: 410 });
      return new Response(JSON.stringify({ items: [], nextSyncToken: "cursor-novo" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(syncEventsFromGoogle(userA, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ received: 0 });
    expect(googleFetch).toHaveBeenCalledTimes(2);
    const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(connection?.syncToken).toBe("cursor-novo");
  });

  it("importa evento externo como tarefa somente sob ação explícita e de forma idempotente", async () => {
    await createConnection(userA);
    const event = { id: "import-me", summary: "Consulta", description: "Levar exames", start: { dateTime: "2026-12-10T13:00:00Z" }, end: { dateTime: "2026-12-10T13:30:00Z" } };
    const googleFetch = vi.fn(async () => new Response(JSON.stringify(event), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(importGoogleEventAsTask(userA, "import-me", { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ created: true, title: "Consulta" });
    await expect(importGoogleEventAsTask(userA, "import-me", { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ created: false, title: "Consulta" });
    expect(googleFetch).toHaveBeenCalledOnce();
    const rows = await db.select().from(tasks).where(eq(tasks.userId, userA));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Consulta", description: "Levar exames", dueAt: new Date("2026-12-10T13:00:00Z") });
    const [mapping] = await db.select().from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userA));
    expect(mapping).toMatchObject({ eventId: "import-me", syncDirection: "google" });
  });

  it("aplica alteração Google à tarefa vinculada e atualiza snapshot/direção", async () => {
    await createConnection(userA);
    const baseline = new Date("2026-12-01T00:00:00Z");
    await db.update(googleCalendarConnections).set({ syncToken: "cursor-precedente" }).where(eq(googleCalendarConnections.userId, userA));
    const [task] = await db.insert(tasks).values({ userId: userA, title: "Título antigo", description: null, dueAt: new Date("2026-12-08T10:00:00Z"), priority: "medium", status: "todo", updatedAt: baseline }).returning({ id: tasks.id });
    await db.insert(taskCalendarEvents).values({ userId: userA, taskId: task.id, eventId: "mapped-event", syncedTitle: "Título antigo", syncedDescription: null, syncedStartAt: new Date("2026-12-08T10:00:00Z"), syncedEndAt: new Date("2026-12-08T10:30:00Z"), lastSyncedAt: baseline, syncDirection: "google" });
    const googleFetch = vi.fn(async () => new Response(JSON.stringify({
      items: [{ id: "mapped-event", summary: "Título atualizado", description: "Mudança externa", start: { dateTime: "2026-12-08T11:00:00Z" }, end: { dateTime: "2026-12-08T11:40:00Z" } }],
      nextSyncToken: "cursor-atualizado",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(syncEventsFromGoogle(userA, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ received: 1, updated: 1 });
    const [updatedTask] = await db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(updatedTask).toMatchObject({ title: "Título atualizado", description: "Mudança externa", dueAt: new Date("2026-12-08T11:00:00Z") });
    const [mapping] = await db.select().from(taskCalendarEvents).where(eq(taskCalendarEvents.taskId, task.id));
    expect(mapping).toMatchObject({ syncedTitle: "Título atualizado", syncDirection: "google" });
  });

  it("lista eventos externos completos e sinaliza se já foram importados", async () => {
    await createConnection(userA);
    const external = { id: "listed-event", summary: "Evento visível", start: { dateTime: "2026-12-11T09:00:00Z" }, end: { dateTime: "2026-12-11T09:30:00Z" }, htmlLink: "https://calendar.google.com/event" };
    const googleFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/watch")) {
        const requestBody = JSON.parse(String(init?.body)) as { id: string };
        return new Response(JSON.stringify({ id: requestBody.id, resourceId: "resource-list", expiration: String(Date.now() + 7 * 24 * 60 * 60_000) }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.searchParams.has("orderBy")) return new Response(JSON.stringify({ items: [external] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ items: [], nextSyncToken: "cursor-list" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(listExternalGoogleCalendarEvents(userA, { fetchImpl: googleFetch as typeof fetch })).resolves.toMatchObject({ events: [{ id: "listed-event", summary: "Evento visível", alreadyImported: false }] });
    expect(googleFetch).toHaveBeenCalledTimes(3);
  });

  it("marca syncDirection app antes de enviar atualização para o Google", async () => {
    await createConnection(userA);
    const [task] = await db.insert(tasks).values({ userId: userA, title: "Alterada no app", dueAt: new Date("2026-12-12T12:00:00Z"), priority: "medium", status: "todo" }).returning({ id: tasks.id });
    await createEventMapping(userA, task.id, "prewrite-event");
    let directionDuringRequest: string | undefined;
    const googleFetch = vi.fn(async () => {
      const [mapping] = await db.select({ syncDirection: taskCalendarEvents.syncDirection }).from(taskCalendarEvents).where(eq(taskCalendarEvents.taskId, task.id));
      directionDuringRequest = mapping?.syncDirection;
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await syncTaskToGoogleCalendar(userA, task.id, { fetchImpl: googleFetch as typeof fetch });
    expect(directionDuringRequest).toBe("app");
  });

  it("reconhece eco da escrita do app sem criar loop e confirma a direção Google", async () => {
    await createConnection(userA);
    const dueAt = new Date("2026-12-12T12:00:00Z");
    const [task] = await db.insert(tasks).values({ userId: userA, title: "Criada no app", description: "Descrição", dueAt, priority: "medium", status: "todo" }).returning({ id: tasks.id });
    const createFetch = vi.fn(async () => new Response(JSON.stringify({ id: "echo-event" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await syncTaskToGoogleCalendar(userA, task.id, { fetchImpl: createFetch as typeof fetch });
    const incomingFetch = vi.fn(async () => new Response(JSON.stringify({
      items: [{ id: "echo-event", summary: "Criada no app", description: "Descrição", start: { dateTime: dueAt.toISOString() }, end: { dateTime: new Date(dueAt.getTime() + 30 * 60_000).toISOString() } }],
      nextSyncToken: "cursor-echo",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(syncEventsFromGoogle(userA, { fetchImpl: incomingFetch as typeof fetch })).resolves.toMatchObject({ acknowledged: 1, updated: 0 });
    const [mapping] = await db.select().from(taskCalendarEvents).where(eq(taskCalendarEvents.taskId, task.id));
    expect(mapping?.syncDirection).toBe("google");
    expect(createFetch).toHaveBeenCalledOnce();
  });

  it("registra watch com token aleatório, armazena somente hash e pode renová-lo pelo job", async () => {
    await createConnection(userA);
    let issuedToken = "";
    const watchFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: string; token: string };
      issuedToken = body.token;
      return new Response(JSON.stringify({ id: body.id, resourceId: "resource-watch", expiration: String(Date.now() + 7 * 24 * 60 * 60_000) }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(ensureGoogleCalendarWatch(userA, { fetchImpl: watchFetch as typeof fetch })).resolves.toMatchObject({ renewed: true });
    const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(connection?.channelTokenHash).not.toBe(issuedToken);
    expect(verifyGoogleChannelToken(issuedToken, connection?.channelTokenHash)).toBe(true);
    expect(verifyGoogleChannelToken("token-errado", connection?.channelTokenHash)).toBe(false);
    await expect(ensureGoogleCalendarWatch(userA, { fetchImpl: watchFetch as typeof fetch })).resolves.toMatchObject({ renewed: false });
    expect(watchFetch).toHaveBeenCalledOnce();
  });

  it("job diário registra canais ausentes sem duplicar cron no servidor", async () => {
    await createConnection(userA);
    const watchFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: string };
      return new Response(JSON.stringify({ id: body.id, resourceId: "resource-cron", expiration: String(Date.now() + 7 * 24 * 60 * 60_000) }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(renewExpiringGoogleCalendarWatches({ fetchImpl: watchFetch as typeof fetch })).resolves.toEqual({ checked: 1, renewed: 1, failed: 0, needsReconnect: 0 });
    expect(watchFetch).toHaveBeenCalledOnce();
  });

  it("job diário ignora escopo de leitura ausente como precisa reconectar sem falhar", async () => {
    await createConnection(userA);
    await db.update(googleCalendarConnections).set({ scope: GOOGLE_CALENDAR_SCOPE }).where(eq(googleCalendarConnections.userId, userA));
    const watchFetch = vi.fn();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(renewExpiringGoogleCalendarWatches({ fetchImpl: watchFetch as typeof fetch })).resolves.toEqual({ checked: 1, renewed: 0, failed: 0, needsReconnect: 1 });
      expect(watchFetch).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith("[Google Calendar] Conta precisa reconectar para conceder escopo de leitura", { userId: userA, reason: "missing_readonly_scope" });
      const [connection] = await db.select({ scope: googleCalendarConnections.scope }).from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
      expect(connection?.scope).toBe(GOOGLE_CALENDAR_SCOPE);
    } finally {
      warning.mockRestore();
    }
  });

  it("webhook rejeita token inválido e responde 200 antes da sincronização em background", async () => {
    await createConnection(userA);
    let channelId = "";
    let channelToken = "";
    const watchFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: string; token: string };
      channelId = body.id;
      channelToken = body.token;
      return new Response(JSON.stringify({ id: body.id, resourceId: "resource-webhook", expiration: String(Date.now() + 7 * 24 * 60 * 60_000) }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await ensureGoogleCalendarWatch(userA, { fetchImpl: watchFetch as typeof fetch });
    const invalid = await nativeFetch(`${appOrigin}/api/calendar/webhook`, { method: "POST", headers: { "X-Goog-Channel-Id": channelId, "X-Goog-Resource-ID": "resource-webhook", "X-Goog-Channel-Token": "token-inválido" } });
    expect(invalid.status).toBe(401);
    const backgroundFetch = vi.fn(async () => new Response(JSON.stringify({ items: [], nextSyncToken: "cursor-webhook" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", backgroundFetch);
    const valid = await nativeFetch(`${appOrigin}/api/calendar/webhook`, { method: "POST", headers: { "X-Goog-Channel-Id": channelId, "X-Goog-Resource-ID": "resource-webhook", "X-Goog-Channel-Token": channelToken } });
    expect(valid.status).toBe(200);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const [connection] = await db.select({ syncToken: googleCalendarConnections.syncToken }).from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
      if (connection?.syncToken === "cursor-webhook") break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userA));
    expect(connection?.syncToken).toBe("cursor-webhook");
  });
});
