import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { TRPCError } from "@trpc/server";
import { HttpError } from "../../shared/_core/errors";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";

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
        console.error("[auth-context] failed to resolve authenticated user", {
          errorType: error instanceof Error ? error.name : typeof error,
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
