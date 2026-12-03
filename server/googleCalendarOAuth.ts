import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { googleCalendarConnections } from "../drizzle/schema";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import { sdk } from "./_core/sdk";
import { decryptGoogleToken, encryptGoogleToken, exchangeGoogleAuthorizationCode, GOOGLE_CALENDAR_SCOPE } from "./googleCalendar";

export const GOOGLE_OAUTH_STATE_COOKIE = "__Host-notable_gcal_state";
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };

export function equalOAuthState(state: string, cookieState: string | undefined) {
  if (!cookieState) return false;
  const left = Buffer.from(state);
  const right = Buffer.from(cookieState);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function getGoogleCalendarRedirectUri(req: Request) {
  if (ENV.googleCalendarRedirectUri) return ENV.googleCalendarRedirectUri;
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const protocol = forwardedProto || req.protocol;
  const host = forwardedHost || req.get("host");
  if (!host || /[\s/@]/.test(host)) throw new Error("Não foi possível determinar o endereço público para o callback Google OAuth.");
  if (ENV.isProduction && protocol !== "https") throw new Error("O callback do Google Calendar exige HTTPS em produção.");
  return new URL("/api/calendar/google/callback", `${protocol}://${host}`).toString();
}

function redirectWithResult(res: Response, result: "connected" | "denied" | "error") {
  res.redirect(302, `/?calendar=${result}`);
}

export function registerGoogleCalendarOAuthRoutes(app: Express) {
  app.get("/api/calendar/google/callback", async (req: Request, res: Response) => {
    const clearState = () => res.clearCookie(GOOGLE_OAUTH_STATE_COOKIE, COOKIE_OPTIONS);
    const oauthError = typeof req.query.error === "string" ? req.query.error : undefined;
    if (oauthError) {
      clearState();
      redirectWithResult(res, "denied");
      return;
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const cookieState = parseCookieHeader(req.headers.cookie ?? "")[GOOGLE_OAUTH_STATE_COOKIE];
    if (!code || !equalOAuthState(state, cookieState)) {
      clearState();
      redirectWithResult(res, "error");
      return;
    }
    clearState();

    try {
      const user = await sdk.authenticateRequest(req);
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      if (!ENV.googleCalendarClientId || !ENV.googleCalendarClientSecret) throw new Error("Google Calendar OAuth is not configured");
      const redirectUri = getGoogleCalendarRedirectUri(req);
      const tokens = await exchangeGoogleAuthorizationCode({
        code,
        redirectUri,
        clientId: ENV.googleCalendarClientId,
        clientSecret: ENV.googleCalendarClientSecret,
      });
      if (!tokens.scope.split(/\s+/).includes(GOOGLE_CALENDAR_SCOPE)) {
        redirectWithResult(res, "denied");
        return;
      }
      const [existing] = await db.select().from(googleCalendarConnections)
        .where(eq(googleCalendarConnections.userId, user.id)).limit(1);
      const refreshToken = tokens.refreshToken ?? (existing ? decryptGoogleToken(existing.refreshTokenCiphertext) : undefined);
      if (!refreshToken) {
        redirectWithResult(res, "error");
        return;
      }
      await db.insert(googleCalendarConnections).values({
        userId: user.id,
        accessTokenCiphertext: encryptGoogleToken(tokens.accessToken),
        refreshTokenCiphertext: encryptGoogleToken(refreshToken),
        expiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
        scope: tokens.scope,
      }).onDuplicateKeyUpdate({ set: {
        accessTokenCiphertext: encryptGoogleToken(tokens.accessToken),
        refreshTokenCiphertext: encryptGoogleToken(refreshToken),
        expiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
        scope: tokens.scope,
      } });
      redirectWithResult(res, "connected");
    } catch (error) {
      console.error("[Google Calendar] OAuth callback failed:", error instanceof Error ? error.message : "unknown error");
      redirectWithResult(res, "error");
    }
  });
}
