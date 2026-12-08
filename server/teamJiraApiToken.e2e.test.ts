import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { teamJiraConnections, users } from "../drizzle/schema";
import { decryptTeamJiraSecret, registerTeamJiraOAuthRoute } from "./teamJiraService";
import type { TrpcContext } from "./_core/context";

const actors: { id: number; openId: string; email: string; name: string }[] = [];
describe("Jira API Token connection (PGlite + mocked Atlassian)", () => {
  let db: any;
  const caller = (person: typeof actors[number]) => appRouter.createCaller({
    user: { ...person, loginMethod: "test", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() },
    req: { headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  } as TrpcContext);
  beforeAll(async () => {
    process.env.MANUS_JWT_SECRET = "test-only-secret-for-jira-api-token-tests-long-enough";
    db = await createPgliteTestDb();
  }, 60000);
  afterAll(async () => { vi.unstubAllGlobals(); await closeDbForTests().catch(() => undefined); }, 30000);

  it("validates /myself using Basic Auth, stores API Token encrypted, and exposes only safe status", async () => {
    const email = `jira-owner-${process.pid}@example.test`;
    const [person] = await db.insert(users).values({ openId: `jira-api-token-${process.pid}`, name: "Jira Owner", email }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "Jira Token" });
    const apiToken = "secret-test-token-123";
    const replies = [new Response(JSON.stringify({ accountId: "acct-123", displayName: "Jira Owner" }), { status: 200, headers: { "Content-Type": "application/json" } }), new Response(JSON.stringify({ values: [] }), { status: 200, headers: { "Content-Type": "application/json" } }), new Response(JSON.stringify({ values: [] }), { status: 200, headers: { "Content-Type": "application/json" } })];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("unexpected", {status:500}));
    vi.stubGlobal("fetch", mockFetch);

    const result = await caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://acme.atlassian.net", email, apiToken });
    expect(result).toMatchObject({ connected: true, authMethod: "api_token", siteUrl: "https://acme.atlassian.net" });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]![0]).toBe("https://acme.atlassian.net/rest/api/3/myself");
    expect(String(mockFetch.mock.calls[1]![0])).toContain("/rest/servicedeskapi/request?limit=1");
    expect((mockFetch.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "User-Agent": "NotableTasks/1.0", Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });
    await caller(person).team.jira.issues({ teamId: group.id });
    expect(String(mockFetch.mock.calls[2]![0])).toContain("/rest/servicedeskapi/request?");
    for (const index of [1, 2]) expect((mockFetch.mock.calls[index]![1] as RequestInit).headers).toMatchObject({ "User-Agent": "NotableTasks/1.0", Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ id: "issue-77", key: "OPS-77" }), { status: 201, headers: { "Content-Type": "application/json" } }));
    const task = await caller(person).team.tasks.create({ teamId: group.id, title: "Criar issue Jira" });
    const issue = await caller(person).team.jira.createIssue({ teamId: group.id, taskId: task.id, projectKey: "OPS" });
    expect(issue).toMatchObject({ created: true, link: { issueKey: "OPS-77" } });
    const createRequest = mockFetch.mock.calls[3]![1] as RequestInit;
    expect(String(mockFetch.mock.calls[3]![0])).toBe("https://acme.atlassian.net/rest/api/3/issue");
    expect(createRequest.method).toBe("POST");
    expect(createRequest.headers).toMatchObject({ "User-Agent": "NotableTasks/1.0", Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });

    const [saved] = await db.select().from(teamJiraConnections).where((await import("drizzle-orm")).eq(teamJiraConnections.teamId, group.id));
    expect(saved).toMatchObject({ authMethod: "api_token", clientId: email, siteUrl: "https://acme.atlassian.net" });
    expect(saved.clientSecretCiphertext).not.toContain(apiToken);
    expect(decryptTeamJiraSecret(saved.clientSecretCiphertext)).toBe(apiToken);
    expect(saved.accessTokenCiphertext).not.toContain(apiToken);
    await expect(caller(person).team.jira.status({ teamId: group.id })).resolves.toMatchObject({ connected: true, authMethod: "api_token", siteUrl: "https://acme.atlassian.net" });
  });

  it("rejects untrusted Jira URLs before making an HTTP request", async () => {
    const [person] = await db.insert(users).values({ openId: `jira-api-url-${process.pid}`, name: "URL Owner", email: `url-${process.pid}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "URL Validation" });
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    await expect(caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://evil.example", email: person.email!, apiToken: "secret" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("falls back through tenant_info to the API gateway, caches cloudId, and returns Jira's final 403 detail", async () => {
    const email = `jira-gateway-${process.pid}@example.test`;
    const [person] = await db.insert(users).values({ openId: `jira-api-gateway-${process.pid}`, name: "Gateway Owner", email }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "Jira Gateway Fallback" });
    const token = "classic-api-token-for-gateway";
    const replies = [
      new Response(JSON.stringify({ accountId: "acct-gateway", displayName: "Gateway Owner" }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ errorMessages: ["Direct endpoint denied"] }), { status: 403, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ cloudId: "cloud-id-123" }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ values: [{ issueId: "77", issueKey: "OPS-77", summary: "Accessible via gateway" }], isLast: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ errorMessages: ["Direct endpoint denied"] }), { status: 403, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ errorMessages: ["User lacks Browse Projects permission"] }), { status: 403, headers: { "Content-Type": "application/json" } }),
    ];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("unexpected request", { status: 500 }));
    vi.stubGlobal("fetch", mockFetch);
    await caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://gateway-test.atlassian.net", email, apiToken: token });

    const result = await caller(person).team.jira.issues({ teamId: group.id });
    expect(result.issues).toMatchObject([{ key: "OPS-77", summary: "Accessible via gateway" }]);
    expect(mockFetch.mock.calls.map(call => String(call[0]))).toEqual([
      "https://gateway-test.atlassian.net/rest/api/3/myself",
      "https://gateway-test.atlassian.net/rest/servicedeskapi/request?limit=1",
      expect.stringContaining("https://gateway-test.atlassian.net/rest/servicedeskapi/request?"),
      "https://gateway-test.atlassian.net/_edge/tenant_info",
      expect.stringContaining("https://api.atlassian.com/ex/jira/cloud-id-123/rest/servicedeskapi/request?"),
    ]);
    const tenantRequest = mockFetch.mock.calls[3]![1] as RequestInit;
    expect(tenantRequest.headers).toMatchObject({ "User-Agent": "NotableTasks/1.0" });
    expect(tenantRequest.headers).not.toHaveProperty("Authorization");
    for (const index of [0, 1, 2, 4]) {
      expect((mockFetch.mock.calls[index]![1] as RequestInit).headers).toMatchObject({
        "User-Agent": "NotableTasks/1.0",
        Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
      });
    }
    const [saved] = await db.select().from(teamJiraConnections).where((await import("drizzle-orm")).eq(teamJiraConnections.teamId, group.id));
    expect(saved).toMatchObject({ authMethod: "api_token", cloudId: "cloud-id-123" });

    expect(mockFetch).toHaveBeenCalledTimes(5);
  });

  it("rejects connection when the JSM request validation returns 403", async () => {
    const email = `jira-no-project-${process.pid}@example.test`;
    const [person] = await db.insert(users).values({ openId: `jira-no-project-${process.pid}`, name: "No Project Access", email }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "Jira Project Permission" });
    const replies = [
      new Response(JSON.stringify({ accountId: "acct-no-project", displayName: "No Project Access" }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ errorMessages: ["User cannot access service desk requests"] }), { status: 403, headers: { "Content-Type": "application/json" } }),
    ];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("unexpected", { status: 500 }));
    vi.stubGlobal("fetch", mockFetch);
    await expect(caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://no-project.atlassian.net", email, apiToken: "no-project-token" })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("User cannot access service desk requests"),
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[1]![0])).toContain("/rest/servicedeskapi/request?limit=1");
  });

  it("connects and lists issues with a scoped token using Bearer on the gateway without an email", async () => {
    const [person] = await db.insert(users).values({ openId: `jira-scoped-${process.pid}`, name: "Scoped Owner", email: `scoped-${process.pid}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "Jira Scoped Token" });
    const token = "ATATT-scoped-secret-token";
    const replies = [
      new Response(JSON.stringify({ cloudId: "scoped-cloud-456" }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ accountId: "acct-scoped", displayName: "Scoped Owner" }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ values: [] }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ values: [{issueId:"88",issueKey:"SCP-88",summary:"Scoped issue"}], isLast:true }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("unexpected request", { status: 500 }));
    vi.stubGlobal("fetch", mockFetch);

    await caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://scoped-test.atlassian.net", email: "", apiToken: token });
    const result = await caller(person).team.jira.issues({ teamId: group.id });

    expect(result.issues).toMatchObject([{ key: "SCP-88", summary: "Scoped issue" }]);
    expect(mockFetch.mock.calls.map(call => String(call[0]))).toEqual([
      "https://scoped-test.atlassian.net/_edge/tenant_info",
      "https://api.atlassian.com/ex/jira/scoped-cloud-456/rest/api/3/myself",
      "https://api.atlassian.com/ex/jira/scoped-cloud-456/rest/servicedeskapi/request?limit=1",
      expect.stringContaining("https://api.atlassian.com/ex/jira/scoped-cloud-456/rest/servicedeskapi/request?"),
    ]);
    for (const [index, call] of mockFetch.mock.calls.entries()) {
      const headers = (call[1] as RequestInit).headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe("NotableTasks/1.0");
      if (index === 0) expect(headers).not.toHaveProperty("Authorization");
      else {
        expect(headers.Authorization).toBe(`Bearer ${token}`);
        expect(headers.Authorization).not.toContain("Basic");
        expect(headers.Authorization).not.toContain(person.email!);
      }
      expect(String(call[0])).not.toContain("scoped-test.atlassian.net/rest/api");
    }
    const [saved] = await db.select().from(teamJiraConnections).where((await import("drizzle-orm")).eq(teamJiraConnections.teamId, group.id));
    expect(saved).toMatchObject({ authMethod: "api_token", apiTokenType: "scoped", clientId: "", cloudId: "scoped-cloud-456" });
    expect(saved.clientSecretCiphertext).not.toContain(token);
  });

  it("completes OAuth 3LO, persists the accessible Cloud ID, and calls JSM through the gateway", async () => {
    const [person] = await db.insert(users).values({ openId: `jira-oauth-${process.pid}`, name: "OAuth Owner", email: `oauth-${process.pid}@example.test` }).returning({ id: users.id, openId: users.openId, email: users.email, name: users.name });
    actors.push(person);
    const group = await caller(person).team.create({ name: "Jira OAuth JSM" });
    const requiredScopes = ["read:jira-work", "write:jira-work", "read:servicedesk-request", "write:servicedesk-request", "manage:servicedesk-customer", "offline_access"];
    const authorization = await caller(person).team.jira.connect({ teamId: group.id, clientId: "oauth-client-123", clientSecret: "oauth-client-secret" });
    const authorizationUrl = new URL(authorization.url);
    const state = authorizationUrl.searchParams.get("state");
    expect(authorizationUrl.searchParams.get("scope")?.split(" ")).toEqual(requiredScopes);
    expect(state).toBeTruthy();

    let handler: ((req: any, res: any) => Promise<void>) | undefined;
    registerTeamJiraOAuthRoute({ get: (_path: string, callback: (req: any, res: any) => Promise<void>) => { handler = callback; } } as any);
    const replies = [
      new Response(JSON.stringify({ access_token: "oauth-access-token", refresh_token: "oauth-refresh-token", expires_in: 3600, scope: requiredScopes.join(" ") }), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify([{ id: "oauth-cloud-789", name: "OAuth Test Site", url: "https://oauth-test.atlassian.net", scopes: requiredScopes }]), { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ values: [{ issueId: "oauth-issue-1", issueKey: "HELP-1", summary: "JSM through OAuth" }], isLast: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("unexpected", { status: 500 }));
    vi.stubGlobal("fetch", mockFetch);
    const redirect = vi.fn();
    await handler!({ query: { code: "oauth-code", state } }, { redirect });

    expect(redirect).toHaveBeenCalledWith(302, "/?jira=connected");
    const [saved] = await db.select().from(teamJiraConnections).where((await import("drizzle-orm")).eq(teamJiraConnections.teamId, group.id));
    expect(saved).toMatchObject({ authMethod: "oauth", cloudId: "oauth-cloud-789", siteName: "OAuth Test Site", siteUrl: "https://oauth-test.atlassian.net", scope: requiredScopes.join(" ") });
    expect(saved.accessTokenCiphertext).not.toContain("oauth-access-token");
    expect(decryptTeamJiraSecret(saved.accessTokenCiphertext)).toBe("oauth-access-token");

    const result = await caller(person).team.jira.issues({ teamId: group.id });
    expect(result.issues).toMatchObject([{ key: "HELP-1", summary: "JSM through OAuth" }]);
    expect(String(mockFetch.mock.calls[2]![0])).toBe("https://api.atlassian.com/ex/jira/oauth-cloud-789/rest/servicedeskapi/request?requestStatus=OPEN_REQUESTS&limit=50&start=0");
    expect((mockFetch.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer oauth-access-token", "User-Agent": "NotableTasks/1.0" });
  });
});
