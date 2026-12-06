import { timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { eq } from "drizzle-orm";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { googleCalendarConnections } from "../drizzle/schema";
import { getDb, getUserByOpenId } from "./db";
import { ENV } from "./_core/env";
import { decryptGoogleToken, encryptGoogleToken, exchangeGoogleAuthorizationCode, GOOGLE_CALENDAR_SCOPES } from "./googleCalendar";

export const GOOGLE_OAUTH_STATE_COOKIE = "__Host-notable_gcal_state";
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
const GOOGLE_OAUTH_STATE_ISSUER = "notable-google-calendar";
const GOOGLE_OAUTH_STATE_AUDIENCE = "google-calendar-callback";
function stateKey() {
  if (Buffer.byteLength(ENV.googleOAuthStateSecret, "utf8") < 32) {
    throw new Error("Google OAuth state secret must contain at least 32 bytes");
  }
  return new TextEncoder().encode(ENV.googleOAuthStateSecret);
}
export async function createGoogleOAuthStateTicket(state: string, openId: string) {
  return new SignJWT({ state, sub: openId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(GOOGLE_OAUTH_STATE_ISSUER).setAudience(GOOGLE_OAUTH_STATE_AUDIENCE)
    .setIssuedAt().setExpirationTime("10m").sign(stateKey());
}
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
  return new URL("/api/auth/google/callback", `${protocol}://${host}`).toString();
}
function redirectWithResult(res: Response, result: "connected" | "denied" | "error") { res.redirect(302, `/?calendar=${result}`); }
export function registerGoogleCalendarOAuthRoutes(app: Express) {
  app.get(["/api/auth/google/callback", "/api/calendar/google/callback"], async (req: Request, res: Response) => {
    const clearState = () => res.clearCookie(GOOGLE_OAUTH_STATE_COOKIE, COOKIE_OPTIONS);
    if (typeof req.query.error === "string") { clearState(); redirectWithResult(res, "denied"); return; }
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const stateTicket = parseCookieHeader(req.headers.cookie ?? "")[GOOGLE_OAUTH_STATE_COOKIE];
    let identity: { state: string; openId: string } | undefined;
    try {
      if (stateTicket) {
        const { payload } = await jwtVerify(stateTicket, stateKey(), { algorithms: ["HS256"], issuer: GOOGLE_OAUTH_STATE_ISSUER, audience: GOOGLE_OAUTH_STATE_AUDIENCE });
        if (typeof payload.state === "string" && typeof payload.sub === "string") identity = { state: payload.state, openId: payload.sub };
      }
    } catch { /* Invalid, expired, or misconfigured tickets fail closed below. */ }
    if (!code || !identity || !equalOAuthState(state, identity.state)) { clearState(); redirectWithResult(res, "error"); return; }
    clearState();
    try {
      const user = await getUserByOpenId(identity.openId);
      if (!user) throw new Error("OAuth initiator no longer exists");
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      if (!ENV.googleCalendarClientId || !ENV.googleCalendarClientSecret) throw new Error("Google Calendar OAuth is not configured");
      const redirectUri = getGoogleCalendarRedirectUri(req);
      const tokens = await exchangeGoogleAuthorizationCode({ code, redirectUri, clientId: ENV.googleCalendarClientId, clientSecret: ENV.googleCalendarClientSecret });
      const grantedScopes = new Set(tokens.scope.split(/\s+/));
      if (!GOOGLE_CALENDAR_SCOPES.every(scope => grantedScopes.has(scope))) { redirectWithResult(res, "denied"); return; }
      const [existing] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, user.id)).limit(1);
      const refreshToken = tokens.refreshToken ?? (existing ? decryptGoogleToken(existing.refreshTokenCiphertext) : undefined);
      if (!refreshToken) { redirectWithResult(res, "error"); return; }
      await db.insert(googleCalendarConnections).values({ userId: user.id, accessTokenCiphertext: encryptGoogleToken(tokens.accessToken), refreshTokenCiphertext: encryptGoogleToken(refreshToken), expiresAt: new Date(Date.now() + tokens.expiresIn * 1000), scope: tokens.scope }).onConflictDoUpdate({ target: googleCalendarConnections.userId, set: { accessTokenCiphertext: encryptGoogleToken(tokens.accessToken), refreshTokenCiphertext: encryptGoogleToken(refreshToken), expiresAt: new Date(Date.now() + tokens.expiresIn * 1000), scope: tokens.scope } });
      redirectWithResult(res, "connected");
    } catch (error) {
      console.error("[Google Calendar] OAuth callback failed:", error instanceof Error ? error.message : "unknown error");
      redirectWithResult(res, "error");
    }
  });
}
