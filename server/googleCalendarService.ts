import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { googleCalendarConnections, taskCalendarEvents, tasks } from "../drizzle/schema";
import { ENV } from "./_core/env";
import {
  decryptGoogleToken,
  encryptGoogleToken,
  createTaskEventMapping,
  createTaskEventSnapshot,
  GoogleCalendarError,
  GOOGLE_CALENDAR_READONLY_SCOPE,
  refreshGoogleAccessToken,
  withGoogleTokenRefresh,
} from "./googleCalendar";
import { getDb } from "./db";

const GOOGLE_API = "https://www.googleapis.com/calendar/v3";
const CHANNEL_RENEWAL_WINDOW_MS = 48 * 60 * 60 * 1000;
type FetchIO = { fetchImpl?: typeof fetch };
type CalendarEventResource = {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  updated?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
};
type CalendarEventPage = { items?: CalendarEventResource[]; nextPageToken?: string; nextSyncToken?: string };
export type ExternalGoogleCalendarEvent = {
  id: string;
  summary: string;
  description: string | null;
  startAt: string;
  endAt: string | null;
  htmlLink: string | null;
  alreadyImported: boolean;
};
const ioFetch = (io?: FetchIO) => io?.fetchImpl ?? globalThis.fetch;

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}
function asTrpcError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof GoogleCalendarError) {
    const code = error.code === "TOKEN_EXPIRED" ? "UNAUTHORIZED" : error.code === "NOT_CONFIGURED" ? "PRECONDITION_FAILED" : error.code === "PERMISSION" ? "FORBIDDEN" : "BAD_GATEWAY";
    throw new TRPCError({ code, message: error.message });
  }
  throw error;
}
async function connectionFor(userId: number, requireReadScope = false) {
  const db = await database();
  const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Conecte seu Google Calendar nas configurações antes de sincronizar." });
  if (!ENV.googleCalendarClientId || !ENV.googleCalendarClientSecret) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A integração do Google Calendar ainda não está configurada no servidor." });
  if (requireReadScope && !connection.scope.split(/\s+/).includes(GOOGLE_CALENDAR_READONLY_SCOPE)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Reconecte sua conta Google para conceder a permissão de leitura de eventos do calendário." });
  }
  return { db, connection };
}
async function authorizedGoogleRequest(userId: number, url: string, init: RequestInit, fetchImpl: typeof fetch, acceptedStatuses: number[] = []) {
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
      acceptedStatuses,
      request: token => fetchImpl(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) } }),
    });
  } catch (error) { return asTrpcError(error); }
}
function eventDate(value: CalendarEventResource["start"] | CalendarEventResource["end"]): Date | null {
  if (!value) return null;
  const raw = value.dateTime ?? (value.date ? `${value.date}T00:00:00.000Z` : null);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
}
function eventTitle(event: CalendarEventResource) {
  return (event.summary?.trim() || "Evento sem título").slice(0, 240);
}
function eventSnapshot(event: CalendarEventResource) {
  const startAt = eventDate(event.start);
  const endAt = eventDate(event.end) ?? (startAt ? new Date(startAt.getTime() + 30 * 60_000) : null);
  if (!event.id || !startAt || !endAt) return null;
  return { eventId: event.id, title: eventTitle(event), description: event.description?.trim() || null, startAt, endAt };
}
function sameSnapshot(event: NonNullable<ReturnType<typeof eventSnapshot>>, mapping: { syncedTitle: string; syncedDescription: string | null; syncedStartAt: Date; syncedEndAt: Date }) {
  return event.title === mapping.syncedTitle
    && event.description === mapping.syncedDescription
    && event.startAt.getTime() === mapping.syncedStartAt.getTime()
    && event.endAt.getTime() === mapping.syncedEndAt.getTime();
}
function eventListUrl(params: Record<string, string>) {
  const url = new URL(`${GOOGLE_API}/calendars/primary/events`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
async function fetchSyncPages(userId: number, syncToken: string | null, fetchImpl: typeof fetch) {
  const items: CalendarEventResource[] = [];
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const params: Record<string, string> = { showDeleted: "true", singleEvents: "true", maxResults: "2500" };
    if (syncToken) params.syncToken = syncToken;
    if (pageToken) params.pageToken = pageToken;
    const result = await authorizedGoogleRequest(userId, eventListUrl(params), { method: "GET" }, fetchImpl, [410]);
    if (result.response.status === 410) return { expired: true as const, items: [], nextSyncToken: null };
    const body = await result.response.json().catch(() => ({})) as CalendarEventPage;
    if (Array.isArray(body.items)) items.push(...body.items);
    if (body.nextPageToken) { pageToken = body.nextPageToken; continue; }
    nextSyncToken = body.nextSyncToken;
    break;
  }
  if (!nextSyncToken) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou um cursor de sincronização." });
  return { expired: false as const, items, nextSyncToken };
}
async function applyRemoteEvents(userId: number, events: CalendarEventResource[]) {
  const db = await database();
  const ids = [...new Set(events.map(event => event.id).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return { updated: 0, acknowledged: 0, removed: 0 };
  const mappings = await db.select().from(taskCalendarEvents).where(and(eq(taskCalendarEvents.userId, userId), inArray(taskCalendarEvents.eventId, ids)));
  const mappingByEventId = new Map(mappings.map(mapping => [mapping.eventId, mapping]));
  const taskIds = mappings.map(mapping => mapping.taskId);
  const localTasks = taskIds.length ? await db.select().from(tasks).where(and(eq(tasks.userId, userId), inArray(tasks.id, taskIds))) : [];
  const taskById = new Map(localTasks.map(task => [task.id, task]));
  let updated = 0;
  let acknowledged = 0;
  let removed = 0;
  const now = new Date();
  for (const event of events) {
    if (!event.id) continue;
    const mapping = mappingByEventId.get(event.id);
    if (!mapping) continue; // Eventos externos são exibidos e importados explicitamente pela UI.
    if (event.status === "cancelled") {
      await db.delete(taskCalendarEvents).where(and(eq(taskCalendarEvents.id, mapping.id), eq(taskCalendarEvents.userId, userId)));
      removed += 1; // Mantém a tarefa do app; a exclusão remota não apaga dados locais.
      continue;
    }
    const snapshot = eventSnapshot(event);
    if (!snapshot) continue;
    if (sameSnapshot(snapshot, mapping)) {
      if (mapping.syncDirection === "app") {
        await db.update(taskCalendarEvents).set({ syncDirection: "google", lastSyncedAt: now }).where(eq(taskCalendarEvents.id, mapping.id));
        acknowledged += 1; // Eco da escrita do app: confirma sem escrever novamente na API.
      }
      continue;
    }
    const task = taskById.get(mapping.taskId);
    // Se a tarefa foi alterada localmente desde o último sync, preserva o app e registra a versão Google como base para uma próxima reconciliação.
    if (task?.updatedAt && task.updatedAt.getTime() > mapping.lastSyncedAt.getTime()) {
      await db.update(taskCalendarEvents).set({ syncedTitle: snapshot.title, syncedDescription: snapshot.description, syncedStartAt: snapshot.startAt, syncedEndAt: snapshot.endAt, syncDirection: "google", lastSyncedAt: now }).where(eq(taskCalendarEvents.id, mapping.id));
      continue;
    }
    if (task) {
      await db.update(tasks).set({ title: snapshot.title, description: snapshot.description, dueAt: snapshot.startAt, updatedAt: now }).where(and(eq(tasks.id, task.id), eq(tasks.userId, userId)));
      updated += 1;
    }
    await db.update(taskCalendarEvents).set({ syncedTitle: snapshot.title, syncedDescription: snapshot.description, syncedStartAt: snapshot.startAt, syncedEndAt: snapshot.endAt, syncDirection: "google", lastSyncedAt: now }).where(eq(taskCalendarEvents.id, mapping.id));
  }
  return { updated, acknowledged, removed };
}
export async function getCalendarConnectionStatus(userId: number) {
  const db = await database();
  const [connection] = await db.select({ userId: googleCalendarConnections.userId }).from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  return { connected: Boolean(connection) };
}
export async function listCalendarMappings(userId: number) {
  const db = await database();
  return db.select({ taskId: taskCalendarEvents.taskId, eventId: taskCalendarEvents.eventId, syncedTitle: taskCalendarEvents.syncedTitle, syncedDescription: taskCalendarEvents.syncedDescription, syncedStartAt: taskCalendarEvents.syncedStartAt, syncedEndAt: taskCalendarEvents.syncedEndAt, lastSyncedAt: taskCalendarEvents.lastSyncedAt, syncDirection: taskCalendarEvents.syncDirection }).from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userId));
}
export async function syncEventsFromGoogle(userId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const { db, connection } = await connectionFor(userId, true);
  let syncToken = connection.syncToken;
  let batch = await fetchSyncPages(userId, syncToken, fetchImpl);
  if (batch.expired && syncToken) {
    syncToken = null;
    await db.update(googleCalendarConnections).set({ syncToken: null }).where(eq(googleCalendarConnections.userId, userId));
    batch = await fetchSyncPages(userId, null, fetchImpl); // 410: descarta cursor antigo e reconstrói a lista completa.
  }
  if (batch.expired) throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível reiniciar a sincronização do Google Calendar." });
  const changes = await applyRemoteEvents(userId, batch.items);
  await db.update(googleCalendarConnections).set({ syncToken: batch.nextSyncToken }).where(eq(googleCalendarConnections.userId, userId));
  return { received: batch.items.length, ...changes };
}

function webhookAddress() {
  const configured = ENV.googleCalendarWebhookUrl.trim();
  const redirect = ENV.googleCalendarRedirectUri.trim();
  if (!configured && !redirect) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure GOOGLE_CALENDAR_WEBHOOK_URL ou GOOGLE_REDIRECT_URI para registrar as notificações do Calendar." });
  let address: URL;
  try { address = configured ? new URL(configured) : new URL("/api/calendar/webhook", redirect); }
  catch { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A URL pública do webhook do Google Calendar é inválida." }); }
  if (address.protocol !== "https:") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O webhook do Google Calendar precisa usar HTTPS público." });
  return address.toString();
}
function hashChannelToken(token: string) { return createHash("sha256").update(token).digest("hex"); }
export function verifyGoogleChannelToken(token: string, expectedHash: string | null | undefined) {
  if (!token || !expectedHash || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
  const actual = Buffer.from(hashChannelToken(token), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export async function ensureGoogleCalendarWatch(userId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const { db, connection } = await connectionFor(userId, true);
  if (connection.channelId && connection.resourceId && connection.channelTokenHash && connection.channelExpiresAt && connection.channelExpiresAt.getTime() > Date.now() + CHANNEL_RENEWAL_WINDOW_MS) {
    return { renewed: false, expiresAt: connection.channelExpiresAt };
  }
  const oldChannel = connection.channelId && connection.resourceId ? { id: connection.channelId, resourceId: connection.resourceId } : null;
  const channelId = randomUUID();
  const channelToken = randomBytes(32).toString("base64url");
  const result = await authorizedGoogleRequest(userId, `${GOOGLE_API}/calendars/primary/events/watch`, {
    method: "POST",
    body: JSON.stringify({ id: channelId, type: "web_hook", address: webhookAddress(), token: channelToken }),
  }, fetchImpl);
  const body = await result.response.json().catch(() => ({})) as { id?: string; resourceId?: string; expiration?: string | number };
  const expirationMs = Number(body.expiration);
  if (body.id !== channelId || !body.resourceId || !Number.isFinite(expirationMs) || expirationMs <= Date.now()) {
    throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar retornou dados incompletos ao registrar o canal de notificações." });
  }
  await db.update(googleCalendarConnections).set({ channelId, resourceId: body.resourceId, channelExpiresAt: new Date(expirationMs), channelTokenHash: hashChannelToken(channelToken) }).where(eq(googleCalendarConnections.userId, userId));
  if (oldChannel) {
    try {
      await authorizedGoogleRequest(userId, `${GOOGLE_API}/channels/stop`, { method: "POST", body: JSON.stringify(oldChannel) }, fetchImpl, [404]);
    } catch { /* A renovação ativa deve prosseguir mesmo se o canal anterior já tiver expirado. */ }
  }
  return { renewed: true, expiresAt: new Date(expirationMs) };
}
export async function renewExpiringGoogleCalendarWatches(io?: FetchIO) {
  const db = await database();
  const threshold = new Date(Date.now() + CHANNEL_RENEWAL_WINDOW_MS);
  const rows = await db.select({ userId: googleCalendarConnections.userId, scope: googleCalendarConnections.scope }).from(googleCalendarConnections).where(or(isNull(googleCalendarConnections.channelExpiresAt), lte(googleCalendarConnections.channelExpiresAt, threshold)));
  let renewed = 0;
  let failed = 0;
  let needsReconnect = 0;
  for (const row of rows) {
    if (!row.scope.split(/\s+/).includes(GOOGLE_CALENDAR_READONLY_SCOPE)) {
      needsReconnect += 1;
      console.warn("[Google Calendar] Conta precisa reconectar para conceder escopo de leitura", { userId: row.userId, reason: "missing_readonly_scope" });
      continue;
    }
    try {
      const result = await ensureGoogleCalendarWatch(row.userId, io);
      if (result.renewed) renewed += 1;
    } catch (error) {
      if (error instanceof TRPCError && (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED")) {
        needsReconnect += 1;
        console.warn("[Google Calendar] Conta precisa reconectar após falha de permissão", { userId: row.userId, code: error.code });
        continue;
      }
      failed += 1;
      console.error("[Google Calendar] Falha ao renovar canal watch", { error: error instanceof Error ? error.message : "erro desconhecido" });
    }
  }
  return { checked: rows.length, renewed, failed, needsReconnect };
}

export async function listExternalGoogleCalendarEvents(userId: number, io?: FetchIO): Promise<{ events: ExternalGoogleCalendarEvent[] }> {
  const fetchImpl = ioFetch(io);
  await syncEventsFromGoogle(userId, { fetchImpl });
  await ensureGoogleCalendarWatch(userId, { fetchImpl });
  const now = new Date();
  const timeMin = new Date(now.getTime() - 30 * 24 * 60 * 60_000).toISOString();
  const timeMax = new Date(now.getTime() + 365 * 24 * 60 * 60_000).toISOString();
  const items: CalendarEventResource[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const params: Record<string, string> = { singleEvents: "true", showDeleted: "false", orderBy: "startTime", maxResults: "250", timeMin, timeMax };
    if (pageToken) params.pageToken = pageToken;
    const result = await authorizedGoogleRequest(userId, eventListUrl(params), { method: "GET" }, fetchImpl);
    const body = await result.response.json().catch(() => ({})) as CalendarEventPage;
    if (Array.isArray(body.items)) items.push(...body.items);
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  const db = await database();
  const importedRows = await db.select({ eventId: taskCalendarEvents.eventId }).from(taskCalendarEvents).where(eq(taskCalendarEvents.userId, userId));
  const imported = new Set(importedRows.map(row => row.eventId));
  const events = items.flatMap(event => {
    const snapshot = eventSnapshot(event);
    if (!snapshot) return [];
    return [{ id: snapshot.eventId, summary: snapshot.title, description: snapshot.description, startAt: snapshot.startAt.toISOString(), endAt: snapshot.endAt.toISOString(), htmlLink: event.htmlLink ?? null, alreadyImported: imported.has(snapshot.eventId) }];
  });
  return { events };
}

export async function importGoogleEventAsTask(userId: number, eventId: string, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const { db } = await connectionFor(userId, true);
  const [existing] = await db.select({ taskId: taskCalendarEvents.taskId, title: taskCalendarEvents.syncedTitle }).from(taskCalendarEvents).where(and(eq(taskCalendarEvents.userId, userId), eq(taskCalendarEvents.eventId, eventId))).limit(1);
  if (existing) return { taskId: existing.taskId, created: false as const, title: existing.title };
  const response = await authorizedGoogleRequest(userId, `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(eventId)}`, { method: "GET" }, fetchImpl, [404]);
  if (response.response.status === 404) throw new TRPCError({ code: "NOT_FOUND", message: "O evento não existe mais no Google Calendar." });
  const event = await response.response.json().catch(() => ({})) as CalendarEventResource;
  if (event.status === "cancelled") throw new TRPCError({ code: "NOT_FOUND", message: "O evento foi removido do Google Calendar." });
  const snapshot = eventSnapshot({ ...event, id: event.id ?? eventId });
  if (!snapshot) throw new TRPCError({ code: "BAD_REQUEST", message: "O evento não possui uma data válida para importar como tarefa." });
  const now = new Date();
  const taskId = await db.transaction(async tx => {
    const [task] = await tx.insert(tasks).values({ userId, title: snapshot.title, description: snapshot.description, dueAt: snapshot.startAt, priority: "medium", status: "todo", updatedAt: now }).returning({ id: tasks.id });
    const values = { userId, taskId: task.id, eventId: snapshot.eventId, syncedTitle: snapshot.title, syncedDescription: snapshot.description, syncedStartAt: snapshot.startAt, syncedEndAt: snapshot.endAt, lastSyncedAt: now, syncDirection: "google" as const };
    const [mapping] = await tx.insert(taskCalendarEvents).values(values).onConflictDoNothing().returning({ taskId: taskCalendarEvents.taskId });
    if (mapping) return task.id;
    await tx.delete(tasks).where(and(eq(tasks.id, task.id), eq(tasks.userId, userId)));
    const [raced] = await tx.select({ taskId: taskCalendarEvents.taskId }).from(taskCalendarEvents).where(and(eq(taskCalendarEvents.userId, userId), eq(taskCalendarEvents.eventId, snapshot.eventId))).limit(1);
    if (!raced) throw new TRPCError({ code: "CONFLICT", message: "Não foi possível concluir a importação do evento." });
    return raced.taskId;
  });
  return { taskId, created: true as const, title: snapshot.title };
}

export async function syncTaskToGoogleCalendar(userId: number, taskId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [task] = await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
  let snapshot;
  try { snapshot = createTaskEventSnapshot(task); } catch (error) { return asTrpcError(error); }
  const [mapping] = await db.select().from(taskCalendarEvents).where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  if (mapping) {
    // Anuncia a origem local antes da escrita remota para que um push rápido do Google seja reconhecido como eco.
    await db.update(taskCalendarEvents).set({ syncDirection: "app" }).where(and(eq(taskCalendarEvents.id, mapping.id), eq(taskCalendarEvents.userId, userId)));
  }
  const body = JSON.stringify({ summary: snapshot.title, description: snapshot.description ?? undefined, start: { dateTime: snapshot.startAt.toISOString() }, end: { dateTime: snapshot.endAt.toISOString() } });
  let result = await authorizedGoogleRequest(userId, mapping ? `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}` : `${GOOGLE_API}/calendars/primary/events`, { method: mapping ? "PATCH" : "POST", body }, fetchImpl, mapping ? [404] : []);
  let reusedEventId: string | undefined = mapping ? mapping.eventId : undefined;
  let wasUpdated = Boolean(mapping);
  if (mapping && result.response.status === 404) {
    result = await authorizedGoogleRequest(userId, `${GOOGLE_API}/calendars/primary/events`, { method: "POST", body }, fetchImpl);
    reusedEventId = undefined;
    wasUpdated = false;
  }
  const payload = await result.response.json().catch(() => ({})) as { id?: string };
  const eventId = reusedEventId ?? payload.id;
  if (!eventId) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Google Calendar não retornou o identificador do evento." });
  const values = { ...createTaskEventMapping({ ...snapshot, eventId }), lastSyncedAt: new Date(), syncDirection: "app" as const };
  await db.insert(taskCalendarEvents).values(values).onConflictDoUpdate({ target: [taskCalendarEvents.userId, taskCalendarEvents.taskId], set: values });
  return { success: true, eventId, updated: wasUpdated };
}
export async function removeTaskFromGoogleCalendar(userId: number, taskId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [mapping] = await db.select().from(taskCalendarEvents).where(and(eq(taskCalendarEvents.taskId, taskId), eq(taskCalendarEvents.userId, userId))).limit(1);
  if (!mapping) return { success: true, removed: false };
  const result = await authorizedGoogleRequest(userId, `${GOOGLE_API}/calendars/primary/events/${encodeURIComponent(mapping.eventId)}`, { method: "DELETE" }, fetchImpl, [404]);
  await db.delete(taskCalendarEvents).where(and(eq(taskCalendarEvents.id, mapping.id), eq(taskCalendarEvents.userId, userId)));
  return { success: true, removed: true };
}
export async function disconnectGoogleCalendar(userId: number, io?: FetchIO) {
  const fetchImpl = ioFetch(io);
  const db = await database();
  const [connection] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId)).limit(1);
  if (!connection) return { success: true };
  if (connection.channelId && connection.resourceId) {
    try { await authorizedGoogleRequest(userId, `${GOOGLE_API}/channels/stop`, { method: "POST", body: JSON.stringify({ id: connection.channelId, resourceId: connection.resourceId }) }, fetchImpl, [404]); }
    catch { /* A limpeza local não depende da disponibilidade do endpoint de canais. */ }
  }
  let token = "";
  try { token = decryptGoogleToken(connection.refreshTokenCiphertext); } catch { /* ainda é possível remover um token revogado localmente */ }
  if (token) try { await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }); } catch { /* remoção local deve continuar possível durante indisponibilidade do Google */ }
  await db.delete(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId));
  return { success: true };
}
