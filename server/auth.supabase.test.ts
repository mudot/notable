import { afterEach, describe, expect, it, vi } from "vitest";
import { sdk } from "./_core/sdk";
import * as db from "./db";
import type { Request } from "express";

const authMocks = vi.hoisted(() => ({ getUser: vi.fn(), createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (...args: unknown[]) => {
    authMocks.createClient(...args);
    return { auth: { getUser: authMocks.getUser } };
  },
}));
vi.mock("./db", () => ({ upsertUser: vi.fn(), getUserByOpenId: vi.fn() }));

const url = "https://project.supabase.co";
const sub = "b35b2410-d22f-48c9-9a0a-1d9a46686521";
const request = (value: string) => ({ headers: { authorization: `Bearer ${value}` } }) as Request;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Supabase Auth access-token verification", () => {
  it("validates the exact Bearer token using a separate anon-key Auth client", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("SUPABASE_ANON_KEY", "server-anon-key-test-only");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "must-not-validate-user-token");
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: sub, email: "person@example.com", user_metadata: { full_name: "Test Person" } } },
      error: null,
    });
    vi.mocked(db.getUserByOpenId).mockResolvedValue({
      id: 7, openId: sub, name: "Test Person", email: "person@example.com", loginMethod: "email", role: "user",
      createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
    });

    const user = await sdk.authenticateRequest(request("opaque-access-token"));
    expect(authMocks.createClient).toHaveBeenCalledWith(url, "server-anon-key-test-only", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect(authMocks.getUser).toHaveBeenCalledWith("opaque-access-token");
    expect(user.openId).toBe(sub);
    expect(db.upsertUser).toHaveBeenCalledWith(expect.objectContaining({
      openId: sub, email: "person@example.com", name: "Test Person", loginMethod: "email",
    }));
  });

  it("rejects tokens that Supabase Auth cannot verify", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("SUPABASE_ANON_KEY", "server-anon-key-test-only");
    authMocks.getUser.mockResolvedValue({ data: { user: null }, error: new Error("invalid signature") });
    await expect(sdk.authenticateRequest(request("invalid-token"))).rejects.toThrow();
    expect(db.upsertUser).not.toHaveBeenCalled();
  });

  it("requires a configured URL and anon key for Auth validation", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("SUPABASE_ANON_KEY", "");
    await expect(sdk.authenticateRequest(request("some-token"))).rejects.toThrow();
    expect(authMocks.getUser).not.toHaveBeenCalled();
  });

  it("requires a bearer token", async () => {
    await expect(sdk.authenticateRequest({ headers: {} } as Request)).rejects.toThrow();
  });
});
