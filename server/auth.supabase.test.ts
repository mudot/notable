import { afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { sdk } from "./_core/sdk";
import * as db from "./db";
import type { Request } from "express";
vi.mock("./db", () => ({ upsertUser: vi.fn(), getUserByOpenId: vi.fn() }));
const secret = "unit-test-supabase-jwt-secret-at-least-32-characters";
const url = "https://project.supabase.co";
async function token(claims: Record<string, unknown> = {}) {
  return new SignJWT({ email: "person@example.com", user_metadata: { full_name: "Test Person" }, ...claims })
    .setProtectedHeader({ alg: "HS256" }).setSubject("b35b2410-d22f-48c9-9a0a-1d9a46686521")
    .setIssuer(`${url}/auth/v1`).setAudience(typeof claims.aud === "string" ? claims.aud : "authenticated").setIssuedAt().setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));
}
const request = (value: string) => ({ headers: { authorization: `Bearer ${value}` } }) as Request;
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
describe("Supabase JWT authentication", () => {
  it("verifies claims and upserts the Supabase subject as openId", async () => {
    vi.stubEnv("SUPABASE_URL", url); vi.stubEnv("SUPABASE_JWT_SECRET", secret);
    vi.mocked(db.getUserByOpenId).mockResolvedValue({ id: 7, openId: "b35b2410-d22f-48c9-9a0a-1d9a46686521", name: "Test Person", email: "person@example.com", loginMethod: "email", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() });
    const user = await sdk.authenticateRequest(request(await token()));
    expect(user.openId).toBe("b35b2410-d22f-48c9-9a0a-1d9a46686521");
    expect(db.upsertUser).toHaveBeenCalledWith(expect.objectContaining({ openId: user.openId, email: "person@example.com", name: "Test Person", loginMethod: "email" }));
  });
  it("rejects a token with the wrong audience", async () => {
    vi.stubEnv("SUPABASE_URL", url); vi.stubEnv("SUPABASE_JWT_SECRET", secret);
    await expect(sdk.authenticateRequest(request(await token({ aud: "wrong" })))).rejects.toThrow();
    expect(db.upsertUser).not.toHaveBeenCalled();
  });
  it("requires a bearer token", async () => { await expect(sdk.authenticateRequest({ headers: {} } as Request)).rejects.toThrow(); });
});
