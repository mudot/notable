import { describe, expect, it, vi } from "vitest";
import {
  fetchWithSupabaseAuthRetry,
  getActiveSupabaseAccessToken,
  type SupabaseAuthSessionClient,
} from "../client/src/lib/supabaseUploadAuth";

function fakeAuth(
  session: { access_token: string; expires_at?: number } | null,
  refreshed: { access_token: string; expires_at?: number } | null = null,
): SupabaseAuthSessionClient {
  return {
    auth: {
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
      refreshSession: vi.fn(async () => ({ data: { session: refreshed }, error: null })),
    },
  };
}

describe("Supabase Auth token for Scanner uploads", () => {
  it("uses the active session without refreshing", async () => {
    const auth = fakeAuth({ access_token: "jwt-valid", expires_at: 5000 });
    await expect(getActiveSupabaseAccessToken(auth, 1000)).resolves.toBe("jwt-valid");
    expect(auth.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("renews a session that is about to expire", async () => {
    const auth = fakeAuth({ access_token: "jwt-old", expires_at: 1050 }, { access_token: "jwt-refreshed", expires_at: 5000 });
    await expect(getActiveSupabaseAccessToken(auth, 1000)).resolves.toBe("jwt-refreshed");
    expect(auth.auth.refreshSession).toHaveBeenCalledOnce();
  });

  it("rejects an expired session when Supabase cannot renew it", async () => {
    const auth = fakeAuth({ access_token: "jwt-old", expires_at: 1050 });
    await expect(getActiveSupabaseAccessToken(auth, 1000)).rejects.toThrow("não pôde ser renovada");
    expect(auth.auth.refreshSession).toHaveBeenCalledOnce();
  });

  it("rejects a missing session rather than sending an anonymous upload", async () => {
    const auth = fakeAuth(null);
    await expect(getActiveSupabaseAccessToken(auth, 1000)).rejects.toThrow("não está ativa");
  });

  it("sends the current access token as Bearer and does not retry non-401 responses", async () => {
    const auth = fakeAuth({ access_token: "jwt-from-session" });
    const calls: RequestInit[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response("ok", { status: 201 });
    });
    const response = await fetchWithSupabaseAuthRetry(auth, "/api/scans/upload", { method: "POST", body: new FormData() }, fetcher as typeof fetch);
    expect(response.status).toBe(201);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(new Headers(calls[0]?.headers).get("Authorization")).toBe("Bearer jwt-from-session");
    expect(auth.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("refreshes and retries exactly once after a 401 using the new Bearer token", async () => {
    const auth = fakeAuth({ access_token: "jwt-expired" }, { access_token: "jwt-refreshed" });
    const calls: RequestInit[] = [];
    const responses = [
      new Response(JSON.stringify({ error: "expired" }), { status: 401 }),
      new Response(JSON.stringify({ id: "scan-id" }), { status: 201 }),
    ];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return responses.shift()!;
    });
    const response = await fetchWithSupabaseAuthRetry(auth, "/api/scans/upload", { method: "POST", body: new FormData() }, fetcher as typeof fetch);
    expect(response.status).toBe(201);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(auth.auth.refreshSession).toHaveBeenCalledOnce();
    expect(new Headers(calls[0]?.headers).get("Authorization")).toBe("Bearer jwt-expired");
    expect(new Headers(calls[1]?.headers).get("Authorization")).toBe("Bearer jwt-refreshed");
  });

  it("reports a clear error when a 401 cannot be recovered by refreshing", async () => {
    const auth = fakeAuth({ access_token: "jwt-expired" });
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => new Response(null, { status: 401 }));
    await expect(fetchWithSupabaseAuthRetry(auth, "/api/scans/upload", { method: "POST" }, fetcher as typeof fetch))
      .rejects.toThrow("não pôde ser renovada");
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
