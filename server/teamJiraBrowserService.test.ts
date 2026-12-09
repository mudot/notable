import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teamJiraBrowserSessions, teamMembers } from "../drizzle/schema";

const { dbMock, launchMock, contextCloseMock, browserCloseMock, screenshotMock, storageStateMock, gotoMock, clickMock, keyMock, textMock, wheelMock, sessionRows } = vi.hoisted(() => ({
  dbMock: { select: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() },
  launchMock: vi.fn(),
  contextCloseMock: vi.fn(),
  browserCloseMock: vi.fn(),
  screenshotMock: vi.fn(),
  storageStateMock: vi.fn(),
  gotoMock: vi.fn(),
  clickMock: vi.fn(),
  keyMock: vi.fn(),
  textMock: vi.fn(),
  wheelMock: vi.fn(),
  sessionRows: new Map<string, Record<string, any>>(),
}));

vi.mock("./db", () => ({ getDb: vi.fn(async () => dbMock) }));
vi.mock("playwright", () => ({ chromium: { launch: launchMock } }));

import { decryptTeamJiraSecret } from "./teamJiraService";
import { consumeJsmBrowserStreamTicket, createJsmBrowserStreamTicket, extractJsmRequestRows, finishJsmBrowserLogin, getJsmBrowserLoginStatus, startJsmBrowserLogin } from "./teamJiraBrowserService";

let membershipFound = true;
let latestSessionId: string | null = null;
let currentUrl = "https://example.atlassian.net/login";
const requestRows = [["TICKET-315945", "Cannot access portal", "Open", "Ricardo", "07/12/2026"]];

function configureDb() {
  dbMock.select.mockImplementation(() => ({
    from: (table: unknown) => {
      let ordered = false;
      const query: any = {
        where: () => query,
        orderBy: () => { ordered = true; return query; },
        limit: async () => {
          if (table === teamMembers) return membershipFound ? [{ teamId: 8 }] : [];
          if (table === teamJiraBrowserSessions && ordered) {
            const previous = [...sessionRows.values()].filter(row => row.status === "complete" && row.storageStateCiphertext && row.expiresAt > new Date()).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
            return previous ? [{ ciphertext: previous.storageStateCiphertext }] : [];
          }
          if (table === teamJiraBrowserSessions && latestSessionId) {
            const row = sessionRows.get(latestSessionId);
            return row ? [{ ...row }] : [];
          }
          return [];
        },
      };
      return query;
    },
  }));
  dbMock.insert.mockReturnValue({ values: vi.fn(async (value: Record<string, any>) => {
    latestSessionId = value.id;
    sessionRows.set(value.id, { ...value, createdAt: new Date(), updatedAt: new Date() });
  }) });
  dbMock.update.mockReturnValue({ set: (values: Record<string, any>) => ({ where: vi.fn(async () => {
    if (latestSessionId) {
      const row = sessionRows.get(latestSessionId);
      if (row) sessionRows.set(latestSessionId, { ...row, ...values });
    }
  }) }) });
  dbMock.delete.mockReturnValue({ where: vi.fn(async () => undefined) });
}

function setupBrowser() {
  contextCloseMock.mockResolvedValue(undefined);
  browserCloseMock.mockResolvedValue(undefined);
  screenshotMock.mockResolvedValue(Buffer.from("mock-screen"));
  storageStateMock.mockResolvedValue({ cookies: [{ name: "session", value: "secret-cookie" }], origins: [] });
  gotoMock.mockImplementation(async (url: string) => { currentUrl = url; });
  clickMock.mockResolvedValue(undefined);
  keyMock.mockResolvedValue(undefined);
  textMock.mockResolvedValue(undefined);
  wheelMock.mockResolvedValue(undefined);
  const locator = () => ({
    first: () => locator(),
    waitFor: vi.fn(async () => undefined),
    evaluateAll: vi.fn(async () => requestRows),
  });
  const page = {
    goto: gotoMock,
    locator,
    url: () => currentUrl,
    screenshot: screenshotMock,
    mouse: { click: clickMock, wheel: wheelMock },
    keyboard: { press: keyMock, insertText: textMock },
  };
  const context = { newPage: vi.fn(async () => page), close: contextCloseMock, storageState: storageStateMock };
  const browser = { newContext: vi.fn(async () => context), close: browserCloseMock };
  launchMock.mockResolvedValue(browser);
  return { page, context, browser };
}

async function waitForStatus(userId: number, teamId: number, sessionId: string, expected: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = await getJsmBrowserLoginStatus(userId, teamId, sessionId);
    if (result.status === expected) return result;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error(`Session did not reach ${expected}`);
}

beforeEach(() => {
  membershipFound = true;
  latestSessionId = null;
  currentUrl = "https://example.atlassian.net/login";
  sessionRows.clear();
  vi.clearAllMocks();
  vi.stubEnv("MANUS_JWT_SECRET", "test-only-secret-with-at-least-thirty-two-bytes");
  configureDb();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("Jira assisted browser login", () => {
  it("extracts portal requests from table rows", () => {
    expect(extractJsmRequestRows([
      ["TICKET-315945", "Acesso ao sistema", "Em andamento", "Ana Souza", "07/12/2026"],
      ["Sem referência", "Linha inválida"],
      ["TICKET-315946 — Pedido de acesso", "Aberto", "Carlos", "06/12/2026"],
    ])).toEqual([
      { issueKey: "TICKET-315945", summary: "Acesso ao sistema", status: "Em andamento", reporter: "Ana Souza", createdAt: "07/12/2026" },
      { issueKey: "TICKET-315946", summary: "Pedido de acesso", status: "Aberto", reporter: "Carlos", createdAt: "06/12/2026" },
    ]);
  });

  it("keeps an authenticated headed browser open for interaction and stores its state encrypted after login", async () => {
    const { page, browser } = setupBrowser();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const started = await startJsmBrowserLogin(3, 8, "https://example.atlassian.net");
    expect(started.expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(started.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    const waiting = await waitForStatus(3, 8, started.sessionId, "awaiting_login");
    expect(waiting.status).toBe("awaiting_login");
    expect(launchMock).toHaveBeenCalledWith(expect.objectContaining({
      headless: false,
      args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox", "--disable-extensions", "--disable-setuid-sandbox"],
      env: expect.objectContaining({ DISPLAY: ":99" }),
    }));
    expect(logSpy).toHaveBeenCalledWith("[Playwright] Chromium iniciado");
    logSpy.mockRestore();
    expect(gotoMock).toHaveBeenCalledWith("https://example.atlassian.net/login", expect.any(Object));
    expect(contextCloseMock).not.toHaveBeenCalled();
    expect(browserCloseMock).not.toHaveBeenCalled();

    const ticket = await createJsmBrowserStreamTicket(3, 8, started.sessionId);
    expect(ticket.ticket).toMatch(/^[A-Za-z0-9_-]{40,50}$/);
    expect(consumeJsmBrowserStreamTicket(ticket.ticket)).toEqual({ sessionId: started.sessionId, userId: 3, teamId: 8 });
    expect(consumeJsmBrowserStreamTicket(ticket.ticket)).toBeNull();

    await expect(finishJsmBrowserLogin(3, 8, started.sessionId)).resolves.toEqual({ complete: true, requests: 1 });
    const completed = await getJsmBrowserLoginStatus(3, 8, started.sessionId);
    expect(completed.status).toBe("complete");
    expect(completed.requests).toEqual([{ issueKey: "TICKET-315945", summary: "Cannot access portal", status: "Open", reporter: "Ricardo", createdAt: "07/12/2026" }]);
    const stored = sessionRows.get(started.sessionId);
    expect(stored?.storageStateCiphertext).toBeTruthy();
    expect(stored?.storageStateCiphertext).not.toContain("secret-cookie");
    expect(JSON.parse(decryptTeamJiraSecret(stored!.storageStateCiphertext))).toEqual({ cookies: [{ name: "session", value: "secret-cookie" }], origins: [] });
    expect(contextCloseMock).toHaveBeenCalledOnce();
    expect(browserCloseMock).toHaveBeenCalledOnce();

    const nextSession = await startJsmBrowserLogin(3, 8, "https://example.atlassian.net");
    await waitForStatus(3, 8, nextSession.sessionId, "complete");
    expect(launchMock).toHaveBeenNthCalledWith(2, { headless: true, args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox", "--disable-extensions", "--disable-setuid-sandbox"] });
    expect(browser.newContext).toHaveBeenLastCalledWith({
      storageState: { cookies: [{ name: "session", value: "secret-cookie" }], origins: [] },
      viewport: { width: 1024, height: 768 },
    });
  });

  it("rejects non-Atlassian origins before launching a browser", async () => {
    await expect(startJsmBrowserLogin(3, 8, "https://attacker.example")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("records a sanitized startup phase when Chromium cannot launch", async () => {
    launchMock.mockRejectedValueOnce(new Error("browser executable unavailable https://example.atlassian.net/login?session=secret"));
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const started = await startJsmBrowserLogin(3, 8, "https://example.atlassian.net");
    const failed = await waitForStatus(3, 8, started.sessionId, "failed");
    expect(failed.errorMessage).toContain("launching_chromium");
    expect(logSpy).toHaveBeenCalledWith("[Jira browser] Falha ao preparar login:", expect.objectContaining({ stage: "launching_chromium", detail: expect.stringContaining("[url]") }));
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("session=secret");
    logSpy.mockRestore();
  });

  it("logs only safe PostgreSQL metadata when inserting a session fails", async () => {
    const pgError = Object.assign(new Error("sensitive database detail"), { code: "42703", column_name: "siteUrl" });
    dbMock.insert.mockReturnValue({ values: vi.fn(async () => { throw Object.assign(new Error("wrapped sensitive error"), { cause: pgError }); }) });
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await expect(startJsmBrowserLogin(3, 8, "https://example.atlassian.net")).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Não foi possível iniciar a sessão de login no Jira.",
      });
      expect(logSpy).toHaveBeenCalledWith("[Jira browser] Falha ao inserir sessão; metadados PostgreSQL:", { code: "42703", column: "siteUrl" });
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain("sensitive");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("does not start a browser for a user who is not a group member", async () => {
    membershipFound = false;
    await expect(startJsmBrowserLogin(3, 8, "https://example.atlassian.net")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("only issues stream tickets to the owning member and expires an overdue login", async () => {
    setupBrowser();
    const started = await startJsmBrowserLogin(3, 8, "https://example.atlassian.net");
    await waitForStatus(3, 8, started.sessionId, "awaiting_login");
    membershipFound = false;
    await expect(createJsmBrowserStreamTicket(4, 8, started.sessionId)).rejects.toMatchObject({ code: "NOT_FOUND" });

    membershipFound = true;
    const row = sessionRows.get(started.sessionId)!;
    sessionRows.set(started.sessionId, { ...row, expiresAt: new Date(Date.now() - 1) });
    await expect(getJsmBrowserLoginStatus(3, 8, started.sessionId)).resolves.toMatchObject({ status: "expired" });
    expect(contextCloseMock).toHaveBeenCalledOnce();
  });
});
