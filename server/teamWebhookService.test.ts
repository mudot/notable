import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { teamExtensions, teamMembers, users } from "../drizzle/schema";
import { closeDbForTests } from "./db";
import { createPgliteTestDb } from "./testDb";
import { configureTeamUrgentWebhook, notifyUrgentTeamTask, teamUrgentWebhookConfigured } from "./teamWebhookService";

describe("team urgent webhook (PGlite)", () => {
  let db: any;
  let ownerId: number;
  let memberId: number;
  let teamId: number;
  const originalSecret = process.env.MANUS_JWT_SECRET;
  const slackUrl = "https://hooks.slack.com/services/T123/B456/secret-token";

  beforeAll(async () => {
    process.env.MANUS_JWT_SECRET = "test-only-signing-secret";
    db = await createPgliteTestDb();
    const [owner] = await db.insert(users).values({ openId: `webhook-owner-${process.pid}`, name: "Owner", email: `webhook-owner-${process.pid}@example.test` }).returning({ id: users.id });
    const [member] = await db.insert(users).values({ openId: `webhook-member-${process.pid}`, name: "Member", email: `webhook-member-${process.pid}@example.test` }).returning({ id: users.id });
    ownerId = owner.id;
    memberId = member.id;
    const [team] = await db.insert((await import("../drizzle/schema")).teams).values({ name: "Webhook team", ownerId }).returning({ id: (await import("../drizzle/schema")).teams.id });
    teamId = team.id;
    await db.insert(teamMembers).values([{ teamId, userId: ownerId, role: "owner" }, { teamId, userId: memberId, role: "member" }]);
  }, 60_000);
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await closeDbForTests().catch(() => undefined);
    if (originalSecret === undefined) delete process.env.MANUS_JWT_SECRET;
    else process.env.MANUS_JWT_SECRET = originalSecret;
  }, 30_000);

  it("requires an installed extension and owner authorization; validates destinations", async () => {
    await expect(configureTeamUrgentWebhook(ownerId, teamId, slackUrl)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await db.insert(teamExtensions).values({ teamId, extensionId: "urgent-webhooks", isEnabled: true });
    await expect(configureTeamUrgentWebhook(memberId, teamId, slackUrl)).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const unsafe of ["http://hooks.slack.com/services/T/B/C", "https://user:pass@hooks.slack.com/services/T/B/C", "https://hooks.slack.com:8443/services/T/B/C", "https://localhost/services/T/B/C", "https://127.0.0.1/services/T/B/C", "https://evil.example/services/T/B/C", "https://discord.com/webhooks/123/token"]) {
      await expect(configureTeamUrgentWebhook(ownerId, teamId, unsafe)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(configureTeamUrgentWebhook(ownerId + 9999, teamId, slackUrl)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("stores only authenticated ciphertext and supports removal", async () => {
    await configureTeamUrgentWebhook(ownerId, teamId, slackUrl);
    expect(await teamUrgentWebhookConfigured(ownerId, teamId)).toBe(true);
    const [extension] = await db.select({ settingsJson: teamExtensions.settingsJson }).from(teamExtensions);
    const cipher = extension.settingsJson.webhookUrlCiphertext;
    expect(cipher).toEqual(expect.any(String));
    expect(cipher).not.toContain("hooks.slack.com");
    expect(cipher).not.toContain("secret-token");
    await configureTeamUrgentWebhook(ownerId, teamId, null);
    expect(await teamUrgentWebhookConfigured(ownerId, teamId)).toBe(false);
  });

  it("sends Slack/Discord-compatible JSON only for urgent tasks and does not propagate delivery errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await configureTeamUrgentWebhook(ownerId, teamId, slackUrl);
    const urgentTask = { id: 42, title: "Resolve outage", description: "API unavailable", priority: "urgent" };
    await notifyUrgentTeamTask(teamId, { ...urgentTask, priority: "high" });
    expect(fetchMock).not.toHaveBeenCalled();
    await notifyUrgentTeamTask(teamId, urgentTask);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBeInstanceOf(URL);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST", headers: { "content-type": "application/json" }, signal: expect.any(AbortSignal) });
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ text: "Tarefa urgente: Resolve outage\nAPI unavailable" });

    await configureTeamUrgentWebhook(ownerId, teamId, "https://discord.com/api/webhooks/123456/discord-token");
    fetchMock.mockRejectedValueOnce(new Error("network failure"));
    await expect(notifyUrgentTeamTask(teamId, urgentTask)).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await notifyUrgentTeamTask(teamId, urgentTask);
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ content: "Tarefa urgente: Resolve outage\nAPI unavailable" });
  });

  it("contains database/secret failures during notification", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const saved = process.env.MANUS_JWT_SECRET;
    delete process.env.MANUS_JWT_SECRET;
    await expect(notifyUrgentTeamTask(teamId, { id: 1, title: "Urgent", priority: "urgent" })).resolves.toBeUndefined();
    process.env.MANUS_JWT_SECRET = saved;
  });
});
