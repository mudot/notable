import { afterEach, describe, expect, it, vi } from "vitest";

const { dbMock, launchMock, contextCloseMock, browserCloseMock, fillMock, gotoMock } = vi.hoisted(() => ({
  dbMock: { select: vi.fn() },
  launchMock: vi.fn(),
  contextCloseMock: vi.fn(),
  browserCloseMock: vi.fn(),
  fillMock: vi.fn(),
  gotoMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: vi.fn(async () => dbMock) }));
vi.mock("playwright", () => ({ chromium: { launch: launchMock } }));

import { extractJsmRequestRows, fetchJsmRequestsViaBrowser } from "./teamJiraBrowserService";

function setupBrowser(rows: string[][] = [["TICKET-315945", "Cannot access portal", "Open", "Ricardo", "07/12/2026"]]) {
  contextCloseMock.mockResolvedValue(undefined);
  browserCloseMock.mockResolvedValue(undefined);
  const locator = (selector: string) => ({
    first: () => locator(selector),
    isVisible: vi.fn(async () => true),
    fill: fillMock,
    click: vi.fn(async () => undefined),
    waitFor: vi.fn(async () => undefined),
    evaluateAll: vi.fn(async () => rows),
  });
  const page = { goto: gotoMock, locator, waitForTimeout: vi.fn(async () => undefined), url: () => "https://example.atlassian.net/servicedesk/customer/user/requests" };
  const context = { newPage: vi.fn(async () => page), close: contextCloseMock };
  const browser = { newContext: vi.fn(async () => context), close: browserCloseMock };
  launchMock.mockResolvedValue(browser);
  return { page, context, browser };
}

function setupMembership(found = true) {
  dbMock.select.mockReturnValue({ from: () => ({ where: () => ({ limit: async () => found ? [{ teamId: 8 }] : [] }) }) });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Jira browser fallback", () => {
  it("extracts a JSM reference, summary, status, reporter and creation date", () => {
    expect(extractJsmRequestRows([
      ["TICKET-315945", "Acesso ao sistema", "Em andamento", "Ana Souza", "07/12/2026"],
      ["Sem referência", "Linha inválida"],
      ["TICKET-315946 — Pedido de acesso", "Aberto", "Carlos", "06/12/2026"],
    ])).toEqual([
      { issueKey: "TICKET-315945", summary: "Acesso ao sistema", status: "Em andamento", reporter: "Ana Souza", createdAt: "07/12/2026" },
      { issueKey: "TICKET-315946", summary: "Pedido de acesso", status: "Aberto", reporter: "Carlos", createdAt: "06/12/2026" },
    ]);
  });

  it("logs in transiently, reads the portal and closes the context and browser", async () => {
    setupMembership();
    setupBrowser();
    const result = await fetchJsmRequestsViaBrowser(3, 8, "user@example.com", "session-secret", "https://example.atlassian.net");
    expect(result).toEqual([{ issueKey: "TICKET-315945", summary: "Cannot access portal", status: "Open", reporter: "Ricardo", createdAt: "07/12/2026" }]);
    expect(fillMock).toHaveBeenCalledWith("user@example.com");
    expect(fillMock).toHaveBeenCalledWith("session-secret");
    expect(gotoMock).toHaveBeenNthCalledWith(1, "https://example.atlassian.net/login", expect.any(Object));
    expect(gotoMock).toHaveBeenNthCalledWith(2, "https://example.atlassian.net/servicedesk/customer/user/requests", expect.any(Object));
    expect(contextCloseMock).toHaveBeenCalledOnce();
    expect(browserCloseMock).toHaveBeenCalledOnce();
  });

  it("rejects non-Atlassian origins before launching a browser", async () => {
    setupMembership();
    await expect(fetchJsmRequestsViaBrowser(3, 8, "user@example.com", "secret", "https://attacker.example")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("does not launch a browser for a non-member", async () => {
    setupMembership(false);
    await expect(fetchJsmRequestsViaBrowser(3, 8, "user@example.com", "secret", "https://example.atlassian.net")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(launchMock).not.toHaveBeenCalled();
  });
});
