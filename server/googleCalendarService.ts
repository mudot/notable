import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { googleCalendarConnections, taskCalendarEvents, tasks } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { decryptGoogleToken, encryptGoogleToken, createTaskEventMapping, createTaskEventSnapshot, GoogleCalendarError, refreshGoogleAccessToken, withGoogleTokenRefresh } from "./googleCalendar";
import { getDb } from "./db";

const GOOGLE_API = "https://www.googleapis.com/calendar/v3";

export type GoogleCalendarServiceDependencies = {
  getDb: typeof getDb;
  fetchImpl: typeof fetch;
  clientId: string;
  clientSecret: string;
  decryptToken: typeof decryptGoogleToken;
  encryptToken: typeof encryptGoogleToken;
  refreshToken: typeof refreshGoogleAccessToken;
};
const defaultDependencies: GoogleCalendarServiceDependencies = {
  getDb, fetchImpl: fetch, clientId: ENV.googleCalendarClientId, clientSecret: ENV.googleCalendarClientSecret,
  decryptToken: decryptGoogleToken, encryptToken: encryptGoogleToken, refreshToken: refreshGoogleAccessToken,
};
function serviceDependencies(overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  // Guard contra uso acidental de overrides em produção; ver dívida técnica registrada na 5.2.
  if (process.env.NODE_ENV === "production" && overrides && Object.keys(overrides).length > 0) {
    throw new Error("Overrides de dependência não são permitidos em produção");
  }
  return { ...defaultDependencies, ...overrides };
}
async function database(deps: GoogleCalendarServiceDependencies) {
  const db = await deps.getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

function asTrpcError(error: unknown): never {
  if (error instanceof GoogleCalendarError) {
    const code = error.code === "TOKEN_EXPIRED" ? "UNAUTHORIZED" : error.code === "NOT_CONFIGURED" ? "PRECONDITION_FAILED" : "BAD_GATEWAY";
    throw new TRPCError({ code, message: error.message });
  }
  throw error;
}

async function connectionFor(userId: number, deps: GoogleCalendarServiceDependencies) {
  const db = await database(deps);
  const [connection] = await db.select().from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Conecte seu Google Calendar nas configurações antes de enviar tarefas." });
  if (!deps.clientId || !deps.clientSecret) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A integração do Google Calendar ainda não está configurada no servidor." });
  }
  return { db, connection };
}

async function authorizedGoogleRequest(userId: number, url: string, init: RequestInit, deps: GoogleCalendarServiceDependencies) {
  const { db, connection } = await connectionFor(userId, deps);
  let accessToken: string;
  let refreshToken: string;
  try {
    accessToken = deps.decryptToken(connection.accessTokenCiphertext);
    refreshToken = deps.decryptToken(connection.refreshTokenCiphertext);
  } catch (error) { return asTrpcError(error); }

  try {
    return await withGoogleTokenRefresh({
      accessToken,
      refresh: async () => {
        const refreshed = await deps.refreshToken({
          refreshToken,
          clientId: deps.clientId,
          clientSecret: deps.clientSecret,
        });
        return { accessToken: refreshed.accessToken, expiresIn: refreshed.expiresIn };
      },
      onRefresh: async refreshed => {
        await db.update(googleCalendarConnections).set({
          accessTokenCiphertext: deps.encryptToken(refreshed.accessToken),
          expiresAt: new Date(Date.now() + refreshed.expiresIn * 1000),
        }).where(eq(googleCalendarConnections.userId, userId));
      },
      request: token => deps.fetchImpl(url, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bearer ${token}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
      }),
    });
  } catch (error) { return asTrpcError(error); }
}

export async function getCalendarConnectionStatus(userId: number, overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  const deps = serviceDependencies(overrides);
  const db = await database(deps);
  const [connection] = await db.select({ userId: googleCalendarConnections.userId })
    .from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  return { connected: Boolean(connection) };
}

export async function listCalendarMappings(userId: number, overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  const deps = serviceDependencies(overrides);
  const db = await database(deps);
  return db.select({
    taskId: taskCalendarEvents.taskId,
    eventId: taskCalendarEvents.eventId,
    syncedTitle: taskCalendarEvents.syncedTitle,
    syncedDescription: taskCalendarEvents.syncedDescription,
    syncedStartAt: taskCalendarEvents.syncedStartAt,
    syncedEndAt: taskCalendarEvents.syncedEndAt,
  }).from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userId));
}

export async function syncTaskToGoogleCalendar(userId: number, taskId: number, overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  const deps = serviceDependencies(overrides);
  const db = await database(deps);
  const [task] = await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
  let snapshot;
  try { snapshot = createTaskEventSnapshot(task); } catch (error) { return asTrpcError(error); }
  const [mapping] = await db.select().from(taskCalendarEvents)
    .where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  const body = JSON.stringify({
    summary: snapshot.title,
    description: snapshot.description ?? undefined,
    start: { dateTime: snapshot.startAt.toISOString() },
    end: { dateTime: snapshot.endAt.toISOString() },
  });
  const url = mapping
    ? `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}`
    : `${GOOGLE_API}/calendars/primary/events`;
  const result = await authorizedGoogleRequest(userId, url, {
    method: mapping ? "PATCH" : "POST",
    body,
  }, deps);
  if (!result) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou um evento." });
  const payload = await result.response.json().catch(() => ({})) as { id?: string };
  const eventId = mapping?.eventId ?? payload.id;
  if (!eventId) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou o identificador do evento." });
  const values = createTaskEventMapping({ ...snapshot, eventId });
  await db.insert(taskCalendarEvents).values(values).onDuplicateKeyUpdate({ set: values });
  return { success: true, eventId, updated: Boolean(mapping) };
}

export async function removeTaskFromGoogleCalendar(userId: number, taskId: number, overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  const deps = serviceDependencies(overrides);
  const db = await database(deps);
  const [mapping] = await db.select().from(taskCalendarEvents)
    .where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  if (!mapping) return { success: true, removed: false };
  const result = await authorizedGoogleRequest(
    userId,
    `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}`,
    { method: "DELETE" }, deps,
  );
  if (!result) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não concluiu a remoção." });
  await db.delete(taskCalendarEvents).where(and(eq(taskCalendarEvents.id, mapping.id), eq(taskCalendarEvents.userId, userId)));
  return { success: true, removed: true };
}

export async function disconnectGoogleCalendar(userId: number, overrides: Partial<GoogleCalendarServiceDependencies> = {}) {
  const deps = serviceDependencies(overrides);
  const db = await database(deps);
  const [connection] = await db.select().from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) return { success: true };
  let token = "";
  try { token = deps.decryptToken(connection.refreshTokenCiphertext); } catch { /* a revoked/corrupt token is still removable locally */ }
  if (token) {
    try {
      await deps.fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    } catch { /* removal from the app must remain possible during a Google outage */ }
  }
  await db.delete(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId));
  return { success: true };
}
