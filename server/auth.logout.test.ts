import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
describe("auth.logout", () => {
  it("returns success without managing a server-side auth cookie", async () => {
    const ctx: TrpcContext = { user: null, req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"] };
    await expect(appRouter.createCaller(ctx).auth.logout()).resolves.toEqual({ success: true });
  });
});
