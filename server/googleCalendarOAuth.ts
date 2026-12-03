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

type OAuthDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type GoogleCalendarOAuthDependencies = {
  getDb: () => Promise<OAuthDb | null>;
  authenticateRequest: typeof sdk.authenticateRequest;
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  isProduction: boolean;
  exchangeCode: typeof exchangeGoogleAuthorizationCode;
  encryptToken: typeof encryptGoogleToken;
  decryptToken: typeof decryptGoogleToken;
};

export function registerGoogleCalendarOAuthRoutes(app: Express, overrides: Partial<GoogleCalendarOAuthDependencies> = {}) {
  // Guard contra uso acidental de overrides em produção; ver dívida técnica registrada na 5.2.
  if (process.env.NODE_ENV === "production" && overrides && Object.keys(overrides).length > 0) {
    throw new Error("Overrides de dependência não são permitidos em produção");
  }
  const deps: GoogleCalendarOAuthDependencies = {
    getDb, authenticateRequest: sdk.authenticateRequest,
    clientId: ENV.googleCalendarClientId, clientSecret: ENV.googleCalendarClientSecret,
    redirectUri: ENV.googleCalendarRedirectUri, isProduction: ENV.isProduction,
    exchangeCode: exchangeGoogleAuthorizationCode, encryptToken: encryptGoogleToken, decryptToken: decryptGoogleToken,
    ...overrides,
  };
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
      const user = await deps.authenticateRequest(req);
      const db = await deps.getDb();
      if (!db) throw new Error("database unavailable");
      if (!deps.clientId || !deps.clientSecret) throw new Error("Google Calendar OAuth is not configured");
      const redirectUri = deps.redirectUri ?? getGoogleCalendarRedirectUri(req);
      const tokens = await deps.exchangeCode({
        code,
        redirectUri,
        clientId: deps.clientId,
        clientSecret: deps.clientSecret,
      });
      if (!tokens.scope.split(/\s+/).includes(GOOGLE_CALENDAR_SCOPE)) {
        redirectWithResult(res, "denied");
        return;
      }
      const [existing] = await db.select().from(googleCalendarConnections)
        .where(eq(googleCalendarConnections.userId, user.id)).limit(1);
      const refreshToken = tokens.refreshToken ?? (existing ? deps.decryptToken(existing.refreshTokenCiphertext) : undefined);
      if (!refreshToken) {
        redirectWithResult(res, "error");
        return;
      }
      await db.insert(googleCalendarConnections).values({
        userId: user.id,
        accessTokenCiphertext: deps.encryptToken(tokens.accessToken),
        refreshTokenCiphertext: deps.encryptToken(refreshToken),
        expiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
        scope: tokens.scope,
      }).onDuplicateKeyUpdate({ set: {
        accessTokenCiphertext: deps.encryptToken(tokens.accessToken),
        refreshTokenCiphertext: deps.encryptToken(refreshToken),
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
