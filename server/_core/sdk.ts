import { ForbiddenError } from "@shared/_core/errors";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getSupabaseJwks(projectUrl: string) {
  const baseUrl = projectUrl.replace(/\/+$/, "");
  const jwksUrl = `${baseUrl}/auth/v1/.well-known/jwks.json`;
  let jwks = jwksByUrl.get(jwksUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUrl));
    jwksByUrl.set(jwksUrl, jwks);
  }
  return { jwks, issuer: `${baseUrl}/auth/v1` };
}

class SDKServer {
  async authenticateRequest(req: Request): Promise<User> {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) throw ForbiddenError("Missing bearer token");
    const token = authorization.slice(7).trim();
    if (!token || !ENV.supabaseUrl) {
      throw ForbiddenError("Supabase authentication is not configured");
    }

    let payload: Record<string, unknown>;
    try {
      const { jwks, issuer } = getSupabaseJwks(ENV.supabaseUrl);
      const result = await jwtVerify(token, jwks, {
        algorithms: ["ES256"],
        issuer,
        audience: "authenticated",
      });
      payload = result.payload as Record<string, unknown>;
    } catch (error) {
      // Keep diagnostics strictly metadata-only; never log a JWT or error body.
      console.warn("[supabase-auth] JWKS verification rejected access token", {
        errorType: error instanceof Error ? error.name : "unknown",
      });
      throw ForbiddenError("Invalid Supabase access token");
    }

    const subject = payload.sub;
    if (!nonEmpty(subject)) throw ForbiddenError("Invalid Supabase access token");

    const metadata = payload.user_metadata && typeof payload.user_metadata === "object"
      ? payload.user_metadata as Record<string, unknown>
      : {};
    const name = [metadata.full_name, metadata.name, metadata.display_name].find(nonEmpty) ?? null;
    await db.upsertUser({
      openId: subject,
      email: nonEmpty(payload.email) ? payload.email : null,
      name,
      loginMethod: "email",
      lastSignedIn: new Date(),
    });
    const user = await db.getUserByOpenId(subject);
    if (!user) throw ForbiddenError("User not found");
    return user;
  }
}

export type AuthenticatedUser = User;
export const sdk = new SDKServer();
