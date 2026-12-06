import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { googleCalendarConnections } from "../drizzle/schema";
import { getDb } from "./db";
import { syncEventsFromGoogle, verifyGoogleChannelToken } from "./googleCalendarService";

const syncingUsers = new Map<number, { pending: boolean }>();

async function handleWebhook(request: Request, response: Response) {
  const channelId = request.get("X-Goog-Channel-Id") ?? "";
  const resourceId = request.get("X-Goog-Resource-ID") ?? "";
  const channelToken = request.get("X-Goog-Channel-Token") ?? "";
  const db = await getDb();
  if (!db || !channelId || !resourceId || !channelToken) {
    response.sendStatus(401);
    return;
  }
  const [connection] = await db.select({ userId: googleCalendarConnections.userId, resourceId: googleCalendarConnections.resourceId, channelTokenHash: googleCalendarConnections.channelTokenHash, channelExpiresAt: googleCalendarConnections.channelExpiresAt })
    .from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.channelId, channelId))
    .limit(1);
  if (!connection
    || connection.resourceId !== resourceId
    || !connection.channelExpiresAt
    || connection.channelExpiresAt.getTime() <= Date.now()
    || !verifyGoogleChannelToken(channelToken, connection.channelTokenHash)) {
    response.sendStatus(401);
    return;
  }

  // Responde antes de iniciar qualquer chamada ao Google; notificações repetidas por usuário são coalescidas.
  response.sendStatus(200);
  const activeSync = syncingUsers.get(connection.userId);
  if (activeSync) { activeSync.pending = true; return; }
  const state = { pending: false };
  syncingUsers.set(connection.userId, state);
  setImmediate(() => {
    void (async () => {
      do {
        state.pending = false;
        try { await syncEventsFromGoogle(connection.userId); }
        catch (error) {
          console.error("[Google Calendar webhook] Sync em background falhou", {
            userId: connection.userId,
            errorType: error instanceof Error ? error.name : "UnknownError",
          });
        }
      } while (state.pending);
      if (syncingUsers.get(connection.userId) === state) syncingUsers.delete(connection.userId);
    })();
  });
}

export function registerGoogleCalendarWebhookRoute(app: Express) {
  app.post("/api/calendar/webhook", (request, response) => {
    void handleWebhook(request, response).catch(error => {
      console.error("[Google Calendar webhook] Falha ao validar notificação", { errorType: error instanceof Error ? error.name : "UnknownError" });
      if (!response.headersSent) response.sendStatus(500);
    });
  });
}
