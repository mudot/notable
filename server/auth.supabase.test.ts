import { afterEach, describe, expect, it, vi } from "vitest";
import { sdk } from "./_core/sdk";
import * as db from "./db";
import type { Request } from "express";

const authMocks = vi.hoisted(() => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(),
  remoteJwks: vi.fn(),
}));
vi.mock("jose", () => ({
  jwtVerify: (...args: unknown[]) => authMocks.jwtVerify(...args),
  createRemoteJWKSet: (...args: unknown[]) => {
    authMocks.createRemoteJWKSet(...args);
    return authMocks.remoteJwks;
  },
}));
vi.mock("./db", () => ({ upsertUser: vi.fn(), getUserByOpenId: vi.fn() }));

const url = "https://project.supabase.co";
const sub = "b35b2410-d22f-48c9-9a0a-1d9a46686521";
const request = (value: string) => ({ headers: { authorization: `Bearer ${value}` } }) as Request;

function mockVerifiedPayload(overrides: Record<string, unknown> = {}) {
  authMocks.jwtVerify.mockResolvedValue({
    payload: {
      sub,
      email: "person@example.com",
      user_metadata: { full_name: "Test Person" },
      ...overrides,
    },
  });
  vi.mocked(db.getUserByOpenId).mockResolvedValue({
    id: 7, openId: sub, name: "Test Person", email: "person@example.com", loginMethod: "email", role: "user",
    createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Supabase Auth access-token verification", () => {
  it("verifies an ES256 Bearer token against the project JWKS and synchronizes its subject", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("SUPABASE_JWT_SECRET", "must-not-be-used-for-user-token-validation");
    mockVerifiedPayload();

    const user = await sdk.authenticateRequest(request("signed-es256-access-token"));

    expect(authMocks.createRemoteJWKSet).toHaveBeenCalledWith(
      new URL(`${url}/auth/v1/.well-known/jwks.json`),
    );
    expect(authMocks.jwtVerify).toHaveBeenCalledWith(
      "signed-es256-access-token",
      authMocks.remoteJwks,
      { algorithms: ["ES256"], issuer: `${url}/auth/v1`, audience: "authenticated" },
    );
    expect(db.upsertUser).toHaveBeenCalledWith(expect.objectContaining({
      openId: sub, email: "person@example.com", name: "Test Person", loginMethod: "email",
    }));
    expect(user.openId).toBe(sub);
  });

  it("rejects a token when signature or registered claims fail verification", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    authMocks.jwtVerify.mockRejectedValue(new Error("signature verification failed"));

    await expect(sdk.authenticateRequest(request("invalid-token"))).rejects.toThrow();
    expect(db.upsertUser).not.toHaveBeenCalled();
  });

  it("rejects a verified token without a subject", async () => {
    vi.stubEnv("SUPABASE_URL", url);
    mockVerifiedPayload({ sub: undefined });

    await expect(sdk.authenticateRequest(request("token-without-sub"))).rejects.toThrow();
    expect(db.upsertUser).not.toHaveBeenCalled();
  });

  it("requires a configured Supabase URL", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    await expect(sdk.authenticateRequest(request("some-token"))).rejects.toThrow();
    expect(authMocks.jwtVerify).not.toHaveBeenCalled();
  });

  it("requires a bearer token", async () => {
    await expect(sdk.authenticateRequest({ headers: {} } as Request)).rejects.toThrow();
  });
});
