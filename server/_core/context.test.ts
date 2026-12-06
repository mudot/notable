import { TRPCError } from "@trpc/server";
import { ForbiddenError } from "../../shared/_core/errors";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createContext } from "./context";
import { sdk } from "./sdk";

vi.mock("./sdk", () => ({ sdk: { authenticateRequest: vi.fn() } }));

function contextOptions(authorization?: string) {
  return {
    req: { headers: authorization ? { authorization } : {} },
    res: {},
  } as unknown as CreateExpressContextOptions;
}

afterEach(() => vi.clearAllMocks());

describe("tRPC context authentication", () => {
  it("returns an anonymous context without calling Supabase when no Bearer token is present", async () => {
    const context = await createContext(contextOptions());

    expect(context.user).toBeNull();
    expect(sdk.authenticateRequest).not.toHaveBeenCalled();
  });

  it("keeps invalid credentials anonymous so protected procedures can return UNAUTHORIZED", async () => {
    vi.mocked(sdk.authenticateRequest).mockRejectedValue(ForbiddenError("Invalid token"));

    const context = await createContext(contextOptions("Bearer invalid-token"));

    expect(context.user).toBeNull();
    expect(sdk.authenticateRequest).toHaveBeenCalledOnce();
  });

  it("does not disguise user-sync/database failures as an anonymous session", async () => {
    const accessToken = "secret-token-value-that-must-never-be-logged";
    const failure = new Error(`fetch failed for Bearer ${accessToken}`);
    failure.stack = `Error: fetch failed for Bearer ${accessToken}\n    at authenticateRequest (server/_core/sdk.ts:24:30)`;
    vi.mocked(sdk.authenticateRequest).mockRejectedValue(failure);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(createContext(contextOptions("Bearer valid-token"))).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível carregar os dados da conta.",
    } satisfies Partial<TRPCError>);

    expect(log).toHaveBeenCalledWith("[auth-context] failed to resolve authenticated user", expect.objectContaining({
      message: "fetch failed for Bearer [REDACTED]",
      stack: expect.stringContaining("at authenticateRequest (server/_core/sdk.ts:24:30)"),
    }));
    expect(JSON.stringify(log.mock.calls)).not.toContain(accessToken);
  });
});
