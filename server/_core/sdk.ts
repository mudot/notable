import { ForbiddenError } from "@shared/_core/errors";
import { createClient } from "@supabase/supabase-js";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

class SDKServer {
  async authenticateRequest(req: Request): Promise<User> {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) throw ForbiddenError("Missing bearer token");
    const token = authorization.slice(7).trim();
    if (!token || !ENV.supabaseUrl || !ENV.supabaseServiceRoleKey) {
      throw ForbiddenError("Supabase authentication is not configured");
    }

    // Let Supabase Auth validate the access token against the project's active signing keys.
    const authClient = createClient(ENV.supabaseUrl, ENV.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.getUser(token);
    const verified = data.user;
    if (error || !verified?.id) throw ForbiddenError("Invalid Supabase access token");

    const metadata = verified.user_metadata && typeof verified.user_metadata === "object"
      ? verified.user_metadata as Record<string, unknown>
      : {};
    const name = [metadata.full_name, metadata.name, metadata.display_name].find(nonEmpty) ?? null;
    const signedInAt = new Date();
    await db.upsertUser({
      openId: verified.id,
      email: verified.email ?? null,
      name,
      loginMethod: "email",
      lastSignedIn: signedInAt,
    });
    const user = await db.getUserByOpenId(verified.id);
    if (!user) throw ForbiddenError("User not found");
    return user;
  }
}

export type AuthenticatedUser = User;
export const sdk = new SDKServer();
