import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { googleCalendarConnections, taskCalendarEvents, tasks } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { decryptGoogleToken, encryptGoogleToken, createTaskEventMapping, createTaskEventSnapshot, GoogleCalendarError, refreshGoogleAccessToken, withGoogleTokenRefresh } from "./googleCalendar";
import { getDb } from "./db";

const GOOGLE_API = "https://www.googleapis.com/calendar/v3";
type FetchIO = { fetchImpl?: typeof fetch };
const ioFetch = (io?: FetchIO) => io?.fetchImpl ?? globalThis.fetch;

async function database() {
  const db = await getDb();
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
async function connectionFor(userId: number) {
  const db = await database();
  const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Conecte seu Google Calendar nas configurações antes de enviar tarefas." });
  if (!ENV.googleCalendarClientId || !ENV.googleCalendarClientSecret) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A integração do Google Calendar ainda não está configurada no servidor." });
  return { db, connection };
}
async function authorizedGoogleRequest(userId: number, url: string, init: RequestInit, fetchImpl: typeof fetch) {
  const { db, connection } = await connectionFor(userId);
  let accessToken: string;
  let refreshToken: string;
  try {
    accessToken = decryptGoogleToken(connection.accessTokenCiphertext);
    refreshToken = decryptGoogleToken(connection.refreshTokenCiphertext);
  } catch (error) { return asTrpcError(error); }
  try {
    const refresh = async () => {
      const refreshed = await refreshGoogleAccessToken({ refreshToken, clientId: ENV.googleCalendarClientId, clientSecret: ENV.googleCalendarClientSecret, fetchImpl });
      return { accessToken: refreshed.accessToken, expiresIn: refreshed.expiresIn };
    };
    const persistRefresh = async (refreshed: { accessToken: string; expiresIn: number }) => {
      await db.update(googleCalendarConnections).set({ accessTokenCiphertext: encryptGoogleToken(refreshed.accessToken), expiresAt: new Date(Date.now() + refreshed.expiresIn * 1000) }).where(eq(googleCalendarConnections.userId, userId));
    };
    if (connection.expiresAt.getTime() <= Date.now() + 30_000) {
      let refreshed: { accessToken: string; expiresIn: number };
      try { refreshed = await refresh(); }
      catch { throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão do Google expirou. Reconecte o Google Calendar nas configurações." }); }
      accessToken = refreshed.accessToken;
      await persistRefresh(refreshed);
    }
    return await withGoogleTokenRefresh({
      accessToken,
      refresh,
      onRefresh: persistRefresh,
      request: token => fetchImpl(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) } }),
    });
  } catch (error) { return asTrpcError(error); }
}

export async function getCalendarConnectionStatus(userId: number) {
  const db = await database();
  const [connection] = await db.select({ userId: googleCalendarConnections.userId }).from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  return { connected: Boolean(connection) };
}
export async function listCalendarMappings(userId: number) {
  const db = await database();
  return db.select({ taskId: taskCalendarEvents.taskId, eventId: taskCalendarEvents.eventId, syncedTitle: taskCalendarEvents.syncedTitle, syncedDescription: taskCalendarEvents.syncedDescription, syncedStartAt: taskCalendarEvents.syncedStartAt, syncedEndAt: taskCalendarEvents.syncedEndAt }).from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userId));
}
export async function syncTaskToGoogleCalendar(userId: number, taskId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [task] = await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
  let snapshot;
  try { snapshot = createTaskEventSnapshot(task); } catch (error) { return asTrpcError(error); }
  const [mapping] = await db.select().from(taskCalendarEvents).where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  const body = JSON.stringify({ summary: snapshot.title, description: snapshot.description ?? undefined, start: { dateTime: snapshot.startAt.toISOString() }, end: { dateTime: snapshot.endAt.toISOString() } });
  const url = mapping ? `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}` : `${GOOGLE_API}/calendars/primary/events`;
  const result = await authorizedGoogleRequest(userId, url, { method: mapping ? "PATCH" : "POST", body }, fetchImpl);
  if (!result) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou um evento." });
  const payload = await result.response.json().catch(() => ({})) as { id?: string };
  const eventId = mapping?.eventId ?? payload.id;
  if (!eventId) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou o identificador do evento." });
  const values = createTaskEventMapping({ ...snapshot, eventId });
  await db.insert(taskCalendarEvents).values(values).onConflictDoUpdate({ target: [taskCalendarEvents.userId, taskCalendarEvents.taskId], set: values });
  return { success: true, eventId, updated: Boolean(mapping) };
}
export async function removeTaskFromGoogleCalendar(userId: number, taskId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [mapping] = await db.select().from(taskCalendarEvents).where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  if (!mapping) return { success: true, removed: false };
  const result = await authorizedGoogleRequest(userId, `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}`, { method: "DELETE" }, fetchImpl);
  if (!result) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não concluiu a remoção." });
  await db.delete(taskCalendarEvents).where(and(eq(taskCalendarEvents.id, mapping.id), eq(taskCalendarEvents.userId, userId)));
  return { success: true, removed: true };
}
export async function disconnectGoogleCalendar(userId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) return { success: true };
  let token = "";
  try { token = decryptGoogleToken(connection.refreshTokenCiphertext); } catch { /* ainda é possível remover um token revogado localmente */ }
  if (token) try { await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }); } catch { /* remoção local deve continuar possível durante indisponibilidade do Google */ }
  await db.delete(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId));
  return { success: true };
}
