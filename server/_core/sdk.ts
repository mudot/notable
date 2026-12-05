import { ForbiddenError } from "@shared/_core/errors";
import { jwtVerify } from "jose";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

class SDKServer {
  async authenticateRequest(req: Request): Promise<User> {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) throw ForbiddenError("Missing bearer token");
    const token = authorization.slice(7);
    if (!token || !ENV.supabaseUrl || !ENV.supabaseJwtSecret) throw ForbiddenError("Supabase authentication is not configured");
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, new TextEncoder().encode(ENV.supabaseJwtSecret), {
        algorithms: ["HS256"], issuer: `${ENV.supabaseUrl.replace(/\/$/, "")}/auth/v1`, audience: "authenticated",
      }));
    } catch { throw ForbiddenError("Invalid Supabase access token"); }
    const sub = claims.sub;
    if (!nonEmpty(sub)) throw ForbiddenError("Supabase token is missing subject");
    const metadata = claims.user_metadata && typeof claims.user_metadata === "object" ? claims.user_metadata as Record<string, unknown> : {};
    const name = [metadata.full_name, metadata.name, metadata.display_name].find(nonEmpty) ?? null;
    const email = typeof claims.email === "string" ? claims.email : null;
    const signedInAt = new Date();
    await db.upsertUser({ openId: sub, email, name, loginMethod: "email", lastSignedIn: signedInAt });
    const user = await db.getUserByOpenId(sub);
    if (!user) throw ForbiddenError("User not found");
    return user;
  }
}
export type AuthenticatedUser = User;
export const sdk = new SDKServer();
