import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseAuthSessionClient } from "../client/src/lib/supabaseUploadAuth";
import { getSupabaseTrpcHeaders } from "../client/src/lib/supabaseUploadAuth";

function makeClient(session: { access_token: string; expires_at?: number } | null) {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session }, error: null }),
      refreshSession: vi.fn(),
    },
  } satisfies SupabaseAuthSessionClient;
}

afterEach(() => vi.clearAllMocks());

describe("Supabase Authorization headers for tRPC", () => {
  it("adds the current session access token to the Bearer header", async () => {
    const client = makeClient({ access_token: "current-access-token", expires_at: 2_000 });

    await expect(getSupabaseTrpcHeaders(client, 1_000)).resolves.toEqual({
      Authorization: "Bearer current-access-token",
    });
    expect(client.auth.getSession).toHaveBeenCalledOnce();
    expect(client.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("returns no Authorization header for public requests without a session", async () => {
    const client = makeClient(null);

    await expect(getSupabaseTrpcHeaders(client, 1_000)).resolves.toEqual({});
    expect(client.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("refreshes a token expiring within one minute before attaching it", async () => {
    const client = makeClient({ access_token: "old-token", expires_at: 1_030 });
    client.auth.refreshSession.mockResolvedValue({
      data: { session: { access_token: "refreshed-token", expires_at: 2_000 } },
      error: null,
    });

    await expect(getSupabaseTrpcHeaders(client, 1_000)).resolves.toEqual({
      Authorization: "Bearer refreshed-token",
    });
    expect(client.auth.refreshSession).toHaveBeenCalledOnce();
  });

  it("does not send an expired token when session refresh fails", async () => {
    const client = makeClient({ access_token: "old-token", expires_at: 1_030 });
    client.auth.refreshSession.mockResolvedValue({ data: { session: null }, error: new Error("refresh failed") });

    await expect(getSupabaseTrpcHeaders(client, 1_000)).rejects.toThrow("não pôde ser renovada");
  });
});
