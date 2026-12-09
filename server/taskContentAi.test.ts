import { beforeEach, describe, expect, it, vi } from "vitest";
const invokeLLM = vi.hoisted(() => vi.fn());
vi.mock("./_core/llm", () => ({ invokeLLM }));
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const context = (user: TrpcContext["user"]): TrpcContext => ({ user, req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"] });

describe("task.improveContent", () => {
  beforeEach(() => invokeLLM.mockReset());
  it("requires authentication", async () => {
    await expect(appRouter.createCaller(context(null)).task.improveContent({ text: "texto" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(invokeLLM).not.toHaveBeenCalled();
  });
  it("sends no tools and returns the mocked text improvement", async () => {
    invokeLLM.mockResolvedValue({ choices: [{ message: { content: "Texto claro." } }] });
    const user = { id: 1, openId: "test-user", email: "t@example.com", name: "Test", loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } as TrpcContext["user"];
    await expect(appRouter.createCaller(context(user)).task.improveContent({ text: "texto" })).resolves.toEqual({ text: "Texto claro." });
    expect(invokeLLM).toHaveBeenCalledWith(expect.objectContaining({ messages: expect.any(Array) }));
    expect(invokeLLM.mock.calls[0][0]).not.toHaveProperty("tools");
  });
});
