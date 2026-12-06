import { ForbiddenError } from "@shared/_core/errors";
import { createClient } from "@supabase/supabase-js";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function sanitizeAuthDiagnostic(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[JWT REDACTED]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g, "[SUPABASE KEY REDACTED]")
    .replace(/[A-Za-z0-9_-]{80,}/g, "[LONG VALUE REDACTED]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[EMAIL REDACTED]")
    .slice(0, 300);
}

let authEnvCheckLogged = false;

class SDKServer {
  async authenticateRequest(req: Request): Promise<User> {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) throw ForbiddenError("Missing bearer token");
    const token = authorization.slice(7).trim();
    if (!authEnvCheckLogged) {
      console.log("Env check:", {
        url: Boolean(process.env.SUPABASE_URL),
        key: Boolean(process.env.SUPABASE_ANON_KEY),
      });
      authEnvCheckLogged = true;
    }
    if (!token || !ENV.supabaseUrl || !ENV.supabaseAnonKey) {
      throw ForbiddenError("Supabase authentication is not configured");
    }

    // Request-scoped Auth client: getUser validates the supplied token with Supabase Auth.
    // This key may be the legacy anon key or a newer sb_publishable_ key; never use service role here.
    const authClient = createClient(ENV.supabaseUrl, ENV.supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data, error } = await authClient.auth.getUser(token);
    const verified = data.user;
    if (error || !verified?.id) {
      // Log only bounded, sanitized fields; never serialize the SDK error object or JWT.
      console.error("[supabase-auth] getUser rejected access token", {
        status: error?.status ?? null,
        errorType: error?.name ?? null,
        code: sanitizeAuthDiagnostic(error?.code),
        message: sanitizeAuthDiagnostic(error?.message),
      });
      throw ForbiddenError("Invalid Supabase access token");
    }

    const metadata = verified.user_metadata && typeof verified.user_metadata === "object"
      ? verified.user_metadata as Record<string, unknown>
      : {};
    const name = [metadata.full_name, metadata.name, metadata.display_name].find(nonEmpty) ?? null;
    await db.upsertUser({
      openId: verified.id,
      email: verified.email ?? null,
      name,
      loginMethod: "email",
      lastSignedIn: new Date(),
    });
    const user = await db.getUserByOpenId(verified.id);
    if (!user) throw new Error("Authenticated Supabase user could not be synchronized to the application database");
    return user;
  }
}

export type AuthenticatedUser = User;
export const sdk = new SDKServer();
