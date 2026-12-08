import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teamJiraBrowserSessions, teamMembers } from "../drizzle/schema";

const { dbMock, launchMock, contextCloseMock, browserCloseMock, fillMock, gotoMock } = vi.hoisted(() => ({
  dbMock: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  launchMock: vi.fn(),
  contextCloseMock: vi.fn(),
  browserCloseMock: vi.fn(),
  fillMock: vi.fn(),
  gotoMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: vi.fn(async () => dbMock) }));
vi.mock("playwright", () => ({ chromium: { launch: launchMock } }));

import { extractJsmRequestRows, extractMicrosoftAuthenticatorNumber, getJsmBrowserLoginStatus, startJsmBrowserLogin } from "./teamJiraBrowserService";

let membershipFound = true;
let storedSession: Record<string, any> | null = null;
let mfaActive = false;
let mfaPollCount = 0;
let loginClickCount = 0;
const requestRows = [["TICKET-315945", "Cannot access portal", "Open", "Ricardo", "07/12/2026"]];

function configureDb() {
  dbMock.select.mockImplementation(() => ({
    from: (table: unknown) => ({
      where: () => ({
        limit: async () => table === teamMembers
          ? membershipFound ? [{ teamId: 8 }] : []
          : storedSession ? [{ ...storedSession }] : [],
      }),
    }),
  }));
  dbMock.insert.mockReturnValue({ values: vi.fn(async (value: Record<string, any>) => { storedSession = { ...value, createdAt: new Date(), updatedAt: new Date() }; }) });
  dbMock.update.mockReturnValue({ set: (values: Record<string, any>) => ({ where: vi.fn(async () => { if (storedSession) storedSession = { ...storedSession, ...values }; }) }) });
  dbMock.delete.mockReturnValue({ where: vi.fn(async () => undefined) });
}

function setupBrowser() {
  contextCloseMock.mockResolvedValue(undefined);
  browserCloseMock.mockResolvedValue(undefined);
  mfaActive = false;
  mfaPollCount = 0;
  loginClickCount = 0;
  const locator = (selector: string) => ({
    first: () => locator(selector),
    isVisible: vi.fn(async () => selector.includes("idDiv_SAOTCAS_Title") ? mfaActive : true),
    allTextContents: vi.fn(async () => mfaActive ? ["Use this number to sign in: 42"] : []),
    innerText: vi.fn(async () => mfaActive ? "Approve the sign-in request and enter the number 42" : ""),
    fill: fillMock,
    click: vi.fn(async () => {
      if (selector.includes("button[type='submit']")) {
        loginClickCount += 1;
        if (loginClickCount === 2) mfaActive = true;
      }
    }),
    waitFor: vi.fn(async () => undefined),
    evaluateAll: vi.fn(async () => requestRows),
  });
  const page = {
    goto: gotoMock,
    locator,
    waitForTimeout: vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
      if (mfaActive && ++mfaPollCount >= 2) mfaActive = false;
    }),
    url: () => mfaActive ? "https://login.microsoftonline.com/common/login" : "https://example.atlassian.net/servicedesk/customer/user/requests",
  };
  const context = { newPage: vi.fn(async () => page), close: contextCloseMock };
  const browser = { newContext: vi.fn(async () => context), close: browserCloseMock };
  launchMock.mockResolvedValue(browser);
  return { page, context, browser };
}

async function waitForStatus(userId: number, teamId: number, sessionId: string, expected: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await getJsmBrowserLoginStatus(userId, teamId, sessionId);
    if (result.status === expected) return result;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error(`Session did not reach ${expected}`);
}

beforeEach(() => {
  membershipFound = true;
  storedSession = null;
  vi.clearAllMocks();
  configureDb();
});

afterEach(() => vi.clearAllMocks());

describe("Jira browser MFA session", () => {
  it("extracts portal requests and a Microsoft number-matching code", () => {
    expect(extractJsmRequestRows([
      ["TICKET-315945", "Acesso ao sistema", "Em andamento", "Ana Souza", "07/12/2026"],
      ["Sem referência", "Linha inválida"],
      ["TICKET-315946 — Pedido de acesso", "Aberto", "Carlos", "06/12/2026"],
    ])).toEqual([
      { issueKey: "TICKET-315945", summary: "Acesso ao sistema", status: "Em andamento", reporter: "Ana Souza", createdAt: "07/12/2026" },
      { issueKey: "TICKET-315946", summary: "Pedido de acesso", status: "Aberto", reporter: "Carlos", createdAt: "06/12/2026" },
    ]);
    expect(extractMicrosoftAuthenticatorNumber(["Approve sign-in; enter number 42"])).toBe("42");
    expect(extractMicrosoftAuthenticatorNumber(["No challenge number appears here"])).toBeNull();
  });

  it("keeps the mocked browser open for number matching, then returns requests after approval", async () => {
    setupBrowser();
    const started = await startJsmBrowserLogin(3, 8, "user@example.com", "session-secret", "https://example.atlassian.net");
    const waiting = await waitForStatus(3, 8, started.sessionId, "awaiting_approval");
    expect(waiting.challengeNumber).toBe("42");
    expect(contextCloseMock).not.toHaveBeenCalled();
    expect(browserCloseMock).not.toHaveBeenCalled();

    const completed = await waitForStatus(3, 8, started.sessionId, "complete");
    expect(completed.requests).toEqual([{ issueKey: "TICKET-315945", summary: "Cannot access portal", status: "Open", reporter: "Ricardo", createdAt: "07/12/2026" }]);
    expect(fillMock).toHaveBeenCalledWith("user@example.com");
    expect(fillMock).toHaveBeenCalledWith("session-secret");
    expect(gotoMock).toHaveBeenNthCalledWith(1, "https://example.atlassian.net/login", expect.any(Object));
    expect(gotoMock).toHaveBeenNthCalledWith(2, "https://example.atlassian.net/servicedesk/customer/user/requests", expect.any(Object));
    expect(contextCloseMock).toHaveBeenCalledOnce();
    expect(browserCloseMock).toHaveBeenCalledOnce();
  });

  it("rejects non-Atlassian origins before launching a browser", async () => {
    await expect(startJsmBrowserLogin(3, 8, "user@example.com", "secret", "https://attacker.example")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("does not start a browser for a user who is not a group member", async () => {
    membershipFound = false;
    await expect(startJsmBrowserLogin(3, 8, "user@example.com", "secret", "https://example.atlassian.net")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("only returns status to the owning member and expires an overdue session", async () => {
    setupBrowser();
    const started = await startJsmBrowserLogin(3, 8, "user@example.com", "secret", "https://example.atlassian.net");
    await waitForStatus(3, 8, started.sessionId, "complete");
    membershipFound = false;
    await expect(getJsmBrowserLoginStatus(4, 8, started.sessionId)).rejects.toMatchObject({ code: "NOT_FOUND" });

    membershipFound = true;
    storedSession = { ...storedSession, status: "awaiting_approval", expiresAt: new Date(Date.now() - 1), challengeNumber: "42" };
    await expect(getJsmBrowserLoginStatus(3, 8, started.sessionId)).resolves.toMatchObject({ status: "expired", challengeNumber: null });
  });
});
