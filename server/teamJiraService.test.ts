import { scryptSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jwtVerify } from "jose";
import {
  buildTeamJiraAuthorizationUrl,
  createTeamJiraOAuthState,
  decryptTeamJiraSecret,
  encryptTeamJiraSecret,
  registerTeamJiraOAuthRoute,
} from "./teamJiraService";

const previousSecret = process.env.MANUS_JWT_SECRET;
const stateSecret = "test-only-secret-for-jira-tests-which-is-long-enough";
const key = new Uint8Array(scryptSync(stateSecret, "notable-team-jira:oauth-state:v1", 32));

afterEach(() => {
  if (previousSecret === undefined) delete process.env.MANUS_JWT_SECRET;
  else process.env.MANUS_JWT_SECRET = previousSecret;
});

describe("Team Jira OAuth helpers", () => {
  it("builds official Atlassian 3LO URL with fixed callback and required scopes", () => {
    const url = new URL(buildTeamJiraAuthorizationUrl({ clientId: "client-123", state: "signed-state" }));
    expect(url.origin + url.pathname).toBe("https://auth.atlassian.com/authorize");
    expect(url.searchParams.get("audience")).toBe("api.atlassian.com");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("redirect_uri")).toBe("https://notable-tasks.onrender.com/api/auth/jira/callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(["read:jira-work", "write:jira-work", "read:servicedesk-request", "write:servicedesk-request", "manage:servicedesk-customer", "offline_access"]);
    expect(url.searchParams.get("state")).toBe("signed-state");
  });

  it("signs a 10-minute HS256 ticket tied to user, team, and one-use jti", async () => {
    process.env.MANUS_JWT_SECRET = stateSecret;
    const token = await createTeamJiraOAuthState(37, 12, "nonce-abc");
    const { payload, protectedHeader } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer: "notable-team-jira", audience: "team-jira-callback" });
    expect(protectedHeader.alg).toBe("HS256");
    expect(payload).toMatchObject({ sub: "37", teamId: 12, jti: "nonce-abc" });
    expect(payload.exp! - payload.iat!).toBe(600);
    const [header, claims, signature] = token.split(".");
    const alteredSignature = `${signature![0] === "A" ? "B" : "A"}${signature!.slice(1)}`;
    await expect(jwtVerify(`${header}.${claims}.${alteredSignature}`, key, { algorithms: ["HS256"], issuer: "notable-team-jira", audience: "team-jira-callback" })).rejects.toThrow();
  });

  it("fails closed when the server JWT secret is unavailable or weak", async () => {
    delete process.env.MANUS_JWT_SECRET;
    await expect(createTeamJiraOAuthState(1, 2, "nonce")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    process.env.MANUS_JWT_SECRET = "short";
    await expect(createTeamJiraOAuthState(1, 2, "nonce")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("encrypts client secrets and tokens with authenticated encryption", () => {
    process.env.MANUS_JWT_SECRET = stateSecret;
    const encrypted = encryptTeamJiraSecret("private-access-token");
    expect(encrypted).not.toContain("private-access-token");
    expect(encrypted.split(".")).toHaveLength(3);
    expect(decryptTeamJiraSecret(encrypted)).toBe("private-access-token");
    expect(decryptTeamJiraSecret(encryptTeamJiraSecret("same"))).toBe("same");
    const [iv, tag, ciphertext] = encrypted.split(".");
    const forged = `${iv}.${tag}.${Buffer.from("forged", "utf8").toString("base64url")}`;
    expect(() => decryptTeamJiraSecret(forged)).toThrow();
    expect(ciphertext).not.toBe("");
  });

  it("sends invalid OAuth state to the generic root error without exchanging a code", async () => {
    let handler: ((req: any, res: any) => Promise<void>) | undefined;
    registerTeamJiraOAuthRoute({ get: (_path: string, callback: (req: any, res: any) => Promise<void>) => { handler = callback; } } as any);
    const redirect = vi.fn();
    await handler!({ query: { code: "must-not-leak", state: "invalid" } }, { redirect });
    expect(redirect).toHaveBeenCalledWith(302, "/?jira=error");
    expect(redirect.mock.calls[0]?.[1]).not.toContain("must-not-leak");
  });
});
