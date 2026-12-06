import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { TRPCError } from "@trpc/server";
import { HttpError } from "../../shared/_core/errors";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";

function sanitizeAuthContextDiagnostic(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[JWT REDACTED]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g, "[SUPABASE KEY REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^/\s@]+@/gi, "$1[DB CREDENTIALS REDACTED]@")
    .replace(/([?&](?:access_token|refresh_token|token|apikey|api_key|password|secret)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/[A-Za-z0-9_-]{80,}/g, "[LONG VALUE REDACTED]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[EMAIL REDACTED]")
    .slice(0, 2_000);
}

if (process.env.NODE_ENV !== "test") {
  console.log("[auth-context] URL configurada:", process.env.SUPABASE_URL ? "OK" : "AUSENTE");
  console.log("[auth-context] Chave configurada:", process.env.SUPABASE_ANON_KEY ? "OK" : "AUSENTE");
}

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  const authorization = opts.req.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    try {
      user = await sdk.authenticateRequest(opts.req);
    } catch (error) {
      // Invalid credentials remain anonymous; protected procedures reject them.
      // Infrastructure/synchronization failures must not masquerade as login failures.
      if (error instanceof HttpError && error.statusCode === 403) {
        user = null;
      } else {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null;
        console.error("[auth-context] failed to resolve authenticated user", {
          errorType: error instanceof Error ? error.name : typeof error,
          message: sanitizeAuthContextDiagnostic(error instanceof Error ? error.message : error),
          stack: sanitizeAuthContextDiagnostic(error instanceof Error ? error.stack : null),
          causeType: cause?.name ?? null,
          causeMessage: sanitizeAuthContextDiagnostic(cause?.message),
          causeStack: sanitizeAuthContextDiagnostic(cause?.stack),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível carregar os dados da conta.",
          cause: error,
        });
      }
    }
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
