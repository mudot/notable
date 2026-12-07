import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";
import { teamJiraConnections, users } from "../drizzle/schema";
import { decryptTeamJiraSecret } from "./teamJiraService";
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
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ accountId: "acct-123", displayName: "Jira Owner" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", mockFetch);

    const result = await caller(person).team.jira.connectWithApiToken({ teamId: group.id, siteUrl: "https://acme.atlassian.net", email, apiToken });
    expect(result).toMatchObject({ connected: true, authMethod: "api_token", siteUrl: "https://acme.atlassian.net" });
    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch.mock.calls[0]![0]).toBe("https://acme.atlassian.net/rest/api/3/myself");
    expect((mockFetch.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });
    await caller(person).team.jira.issues({ teamId: group.id });
    expect(String(mockFetch.mock.calls[1]![0])).toContain("https://acme.atlassian.net/rest/api/3/search?");
    expect((mockFetch.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ id: "issue-77", key: "OPS-77" }), { status: 201, headers: { "Content-Type": "application/json" } }));
    const task = await caller(person).team.tasks.create({ teamId: group.id, title: "Criar issue Jira" });
    const issue = await caller(person).team.jira.createIssue({ teamId: group.id, taskId: task.id, projectKey: "OPS" });
    expect(issue).toMatchObject({ created: true, link: { issueKey: "OPS-77" } });
    const createRequest = mockFetch.mock.calls[2]![1] as RequestInit;
    expect(String(mockFetch.mock.calls[2]![0])).toBe("https://acme.atlassian.net/rest/api/3/issue");
    expect(createRequest.method).toBe("POST");
    expect(createRequest.headers).toMatchObject({ Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}` });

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
});
