import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, lt } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright";
import { teamJiraBrowserSessions, teamMembers } from "../drizzle/schema";
import { decryptTeamJiraSecret, encryptTeamJiraSecret } from "./teamJiraService";
import { getDb } from "./db";

export type BrowserServiceRequest = { issueKey: string; summary: string; status: string; reporter: string; createdAt: string };
export type BrowserLoginStatus = "starting" | "awaiting_login" | "awaiting_approval" | "complete" | "failed" | "expired";
type ActiveBrowserSession = { browser: Browser; context: BrowserContext; page: Page; cdp: CDPSession; frameSink?: (data: string) => void; lastFrame?: string; teamId: number; userId: number; timeout: NodeJS.Timeout; interactionQueue: Promise<void> };
const SCREEN_WIDTH = 1024;
const SCREEN_HEIGHT = 768;
const CHROMIUM_ARGS = ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox", "--disable-extensions", "--disable-setuid-sandbox", "--single-process"];
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const SAVED_STATE_TTL_MS = 30 * 24 * 60 * 60_000;
const SESSION_CLEANUP_AGE_MS = 24 * 60 * 60_000;
const REQUESTS_PATH = "/servicedesk/customer/user/requests";
const activeBrowserSessions = new Map<string, ActiveBrowserSession>();
const streamTickets = new Map<string, { sessionId: string; userId: number; teamId: number; expiresAt: number }>();
const streamingSessions = new Set<string>();

export function extractJsmRequestRows(rows: string[][]): BrowserServiceRequest[] {
  return rows.map(cells => cells.map(value => value.trim())).map(cells => {
    const index = cells.findIndex(value => /\b[A-Z][A-Z0-9]+-\d+\b/.test(value));
    if (index < 0) return null;
    const cell = cells[index] ?? "";
    const issueKey = cell.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0];
    if (!issueKey) return null;
    const sameCellSummary = cell.replace(issueKey, "").replace(/[|·–—-]/g, " ").trim();
    const offset = sameCellSummary ? 0 : 1;
    return { issueKey, summary: sameCellSummary || cells[index + 1] || "", status: cells[index + 1 + offset] ?? "", reporter: cells[index + 2 + offset] ?? "", createdAt: cells[index + 3 + offset] ?? "" };
  }).filter((item): item is BrowserServiceRequest => Boolean(item));
}

function safeJiraUrl(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "URL Jira inválida." }); }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".atlassian.net") || url.username || url.password || url.port) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o endereço HTTPS de um site Jira Cloud." });
  }
  return `https://${url.hostname}`;
}

function safeDatabaseErrorSummary(error: unknown) {
  const summary: Record<string, string> = {};
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const value = current as Record<string, unknown>;
    for (const [key, candidates] of Object.entries({
      code: ["code"],
      schema: ["schema", "schema_name"],
      table: ["table", "table_name"],
      column: ["column", "column_name"],
      constraint: ["constraint", "constraint_name"],
    })) {
      if (summary[key]) continue;
      const candidate = candidates.map(name => value[name]).find(item => typeof item === "string");
      if (typeof candidate === "string") summary[key] = candidate;
    }
    current = value.cause;
  }
  return summary;
}

async function requireMember(userId: number, teamId: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  const [membership] = await db.select({ teamId: teamMembers.teamId }).from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return db;
}

async function requireOwnedSession(userId: number, teamId: number, sessionId: string) {
  const db = await requireMember(userId, teamId);
  const [row] = await db.select().from(teamJiraBrowserSessions).where(and(
    eq(teamJiraBrowserSessions.id, sessionId),
    eq(teamJiraBrowserSessions.teamId, teamId),
    eq(teamJiraBrowserSessions.userId, userId),
  )).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão de autenticação não encontrada." });
  return { db, row };
}

async function updateSession(sessionId: string, values: Partial<typeof teamJiraBrowserSessions.$inferInsert>) {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  await db.update(teamJiraBrowserSessions).set({ ...values, updatedAt: new Date() }).where(eq(teamJiraBrowserSessions.id, sessionId));
}

async function closeActiveSession(sessionId: string) {
  const active = activeBrowserSessions.get(sessionId);
  if (!active) return;
  clearTimeout(active.timeout);
  activeBrowserSessions.delete(sessionId);
  await active.interactionQueue.catch(() => undefined);
  await active.cdp.send("Page.stopScreencast").catch(() => undefined);
  await active.cdp.detach().catch(() => undefined);
  await active.context.close().catch(() => undefined);
  await active.browser.close().catch(() => undefined);
}

async function failSession(sessionId: string, errorMessage: string) {
  await updateSession(sessionId, { status: "failed", challengeNumber: null, errorMessage }).catch(() => undefined);
  await closeActiveSession(sessionId);
}

async function pageRequests(page: Page) {
  await page.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
  const rows = await page.locator("table tbody tr").evaluateAll(elements => elements.map(row => Array.from(row.querySelectorAll("th,td")).map(cell => cell.textContent?.trim() ?? "")));
  return extractJsmRequestRows(rows);
}

function isJiraLoginUrl(value: string) {
  return /(?:\/login|id\.atlassian\.com|login\.microsoftonline\.com|accounts\.google\.com)/i.test(value);
}

async function readPreviousStorageState(teamId: number, userId: number) {
  const db = await getDb();
  if (!db) return null;
  const [saved] = await db.select({ ciphertext: teamJiraBrowserSessions.storageStateCiphertext })
    .from(teamJiraBrowserSessions)
    .where(and(
      eq(teamJiraBrowserSessions.teamId, teamId),
      eq(teamJiraBrowserSessions.userId, userId),
      eq(teamJiraBrowserSessions.status, "complete"),
      gt(teamJiraBrowserSessions.expiresAt, new Date()),
    ))
    .orderBy(desc(teamJiraBrowserSessions.updatedAt)).limit(1);
  if (!saved?.ciphertext) return null;
  try { return JSON.parse(decryptTeamJiraSecret(saved.ciphertext)); } catch { return null; }
}

function setLoginTimeout(sessionId: string, userId: number, teamId: number, browser: Browser, context: BrowserContext, page: Page, cdp: CDPSession, lastFrame?: string) {
  const timeout = setTimeout(() => {
    void updateSession(sessionId, { status: "expired", challengeNumber: null, errorMessage: "O login manual expirou após 10 minutos. Inicie uma nova sessão." })
      .finally(() => closeActiveSession(sessionId));
  }, LOGIN_TIMEOUT_MS);
  timeout.unref?.();
  activeBrowserSessions.set(sessionId, { browser, context, page, cdp, teamId, userId, timeout, interactionQueue: Promise.resolve(), lastFrame });
}

async function runBrowserLogin(sessionId: string, userId: number, teamId: number, baseUrl: string, expiresAt: Date) {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let stage = "loading_saved_state";
  const logStage = (nextStage: string) => {
    stage = nextStage;
    const memory = process.memoryUsage();
    console.info("[Jira browser] Etapa de arranque:", {
      sessionId,
      stage,
      rssMiB: Math.round(memory.rss / 1024 / 1024),
      heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
    });
  };
  let firstFrameLogged = false;
  let latestFrame: string | undefined;
  try {
    logStage("loading_saved_state");
    const savedState = await readPreviousStorageState(teamId, userId);
    if (savedState) {
      try {
        browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
        context = await browser.newContext({ storageState: savedState, viewport: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } });
        const page = await context.newPage();
        await page.goto(`${baseUrl}${REQUESTS_PATH}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
        if (!isJiraLoginUrl(page.url())) {
          const requests = await pageRequests(page);
          const refreshedState = await context.storageState();
          await updateSession(sessionId, {
            status: "complete", challengeNumber: null, requests,
            storageStateCiphertext: encryptTeamJiraSecret(JSON.stringify(refreshedState)),
            expiresAt: new Date(Date.now() + SAVED_STATE_TTL_MS), errorMessage: null,
          });
          return;
        }
      } catch { /* expired saved state falls through to interactive login */ }
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
      browser = undefined;
      context = undefined;
    }

    logStage("launching_chromium_headless");
    browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    logStage("chromium_headless_started");
    logStage("creating_browser_context");
    context = await browser.newContext({ viewport: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } });
    logStage("creating_browser_page");
    const page = await context.newPage();
    logStage("navigating_to_jira_login");
    await page.goto(`${baseUrl}/login`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    logStage("jira_login_page_loaded");
    logStage("creating_cdp_session");
    const cdp = await page.context().newCDPSession(page);
    logStage("cdp_session_created");
    cdp.on("Page.screencastFrame", frame => {
      latestFrame = frame.data;
      const active = activeBrowserSessions.get(sessionId);
      if (active) {
        active.lastFrame = frame.data;
        active.frameSink?.(frame.data);
      }
      if (!firstFrameLogged) {
        firstFrameLogged = true;
        console.info("[Jira browser] Primeiro frame CDP recebido:", { sessionId, encodedBytes: frame.data.length });
      }
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(error => {
        console.warn("[Jira CDP] Não foi possível confirmar frame do screencast:", { sessionId, name: error instanceof Error ? error.name : "UnknownError" });
      });
    });
    logStage("starting_cdp_screencast");
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 40, maxWidth: SCREEN_WIDTH, maxHeight: SCREEN_HEIGHT });
    logStage("cdp_screencast_started");
    logStage("registering_active_session");
    setLoginTimeout(sessionId, userId, teamId, browser, context, page, cdp, latestFrame);
    browser = undefined;
    context = undefined;
    logStage("persisting_session_status");
    await updateSession(sessionId, { status: "awaiting_login", challengeNumber: null, expiresAt, errorMessage: null });
  } catch (error) {
    const detail = error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "[url]").slice(0, 240) : "erro desconhecido";
    const memory = process.memoryUsage();
    console.error("[Jira browser] Falha ao preparar login:", {
      sessionId,
      stage,
      name: error instanceof Error ? error.name : "UnknownError",
      detail,
      rssMiB: Math.round(memory.rss / 1024 / 1024),
      heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
    });
    await failSession(sessionId, `Não foi possível abrir o navegador de login (${stage}). Verifique os registos do servidor e tente novamente.`);
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export async function startJsmBrowserLogin(userId: number, teamId: number, jiraUrl: string) {
  const db = await requireMember(userId, teamId);
  const baseUrl = safeJiraUrl(jiraUrl);
  const now = Date.now();
  const sessionId = randomUUID();
  const expiresAt = new Date(now + LOGIN_TIMEOUT_MS);
  await db.delete(teamJiraBrowserSessions).where(lt(teamJiraBrowserSessions.expiresAt, new Date(now - SESSION_CLEANUP_AGE_MS)));
  try {
    await db.insert(teamJiraBrowserSessions).values({
      id: sessionId, teamId, userId, status: "starting", challengeNumber: null, requests: null,
      siteUrl: baseUrl, storageStateCiphertext: null, errorMessage: null, expiresAt,
    });
  } catch (error) {
    console.error("[Jira browser] Falha ao inserir sessão; metadados PostgreSQL:", safeDatabaseErrorSummary(error));
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível iniciar a sessão de login no Jira." });
  }
  void runBrowserLogin(sessionId, userId, teamId, baseUrl, expiresAt);
  return { sessionId, expiresAt };
}

export async function getJsmBrowserLoginStatus(userId: number, teamId: number, sessionId: string) {
  const { db, row } = await requireOwnedSession(userId, teamId, sessionId);
  if ((row.status === "starting" || row.status === "awaiting_login" || row.status === "awaiting_approval") && row.expiresAt.getTime() <= Date.now()) {
    const message = "O login manual expirou após 10 minutos. Inicie uma nova sessão.";
    await db.update(teamJiraBrowserSessions).set({ status: "expired", challengeNumber: null, errorMessage: message, updatedAt: new Date() }).where(eq(teamJiraBrowserSessions.id, sessionId));
    await closeActiveSession(sessionId);
    return { sessionId, status: "expired" as const, challengeNumber: null, requests: null, errorMessage: message, expiresAt: row.expiresAt };
  }
  return {
    sessionId,
    status: row.status,
    challengeNumber: row.status === "awaiting_approval" ? row.challengeNumber : null,
    requests: row.status === "complete" && Array.isArray(row.requests) ? row.requests as BrowserServiceRequest[] : null,
    errorMessage: row.errorMessage,
    expiresAt: row.expiresAt,
  };
}

export async function createJsmBrowserStreamTicket(userId: number, teamId: number, sessionId: string) {
  const { row } = await requireOwnedSession(userId, teamId, sessionId);
  if (row.status !== "awaiting_login") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A sessão de login não está activa." });
  const active = activeBrowserSessions.get(sessionId);
  if (!active || active.userId !== userId || active.teamId !== teamId) throw new TRPCError({ code: "NOT_FOUND", message: "A janela de login já não está disponível. Inicie outra sessão." });
  if (streamingSessions.has(sessionId)) throw new TRPCError({ code: "CONFLICT", message: "Já existe uma ligação ao navegador. Recarregue a janela." });
  for (const [ticket, value] of streamTickets) if (value.expiresAt <= Date.now()) streamTickets.delete(ticket);
  if ([...streamTickets.values()].some(value => value.sessionId === sessionId)) throw new TRPCError({ code: "CONFLICT", message: "Já existe uma ligação ao navegador. Recarregue a janela." });
  const ticket = randomBytes(32).toString("base64url");
  streamTickets.set(ticket, { sessionId, userId, teamId, expiresAt: Date.now() + 30_000 });
  console.info("[Jira browser stream] Ticket emitido:", { teamId, userId, expiresInSeconds: 30 });
  return { ticket, expiresAt: new Date(Date.now() + 30_000).toISOString() };
}

export function consumeJsmBrowserStreamTicket(ticket: string) {
  const value = streamTickets.get(ticket);
  streamTickets.delete(ticket);
  if (!value || value.expiresAt <= Date.now()) return null;
  const active = activeBrowserSessions.get(value.sessionId);
  if (!active || active.userId !== value.userId || active.teamId !== value.teamId) return null;
  if (streamingSessions.has(value.sessionId)) return null;
  streamingSessions.add(value.sessionId);
  return { sessionId: value.sessionId, userId: value.userId, teamId: value.teamId };
}

export function releaseJsmBrowserStream(sessionId: string) { streamingSessions.delete(sessionId); }

export function attachJsmBrowserFrameSink(sessionId: string, sink: (data: string) => void) {
  const active = activeBrowserSessions.get(sessionId);
  if (!active) return false;
  active.frameSink = sink;
  if (active.lastFrame) sink(active.lastFrame);
  return true;
}

export function detachJsmBrowserFrameSink(sessionId: string) {
  const active = activeBrowserSessions.get(sessionId);
  if (active) active.frameSink = undefined;
}

export async function dispatchJsmBrowserInput(sessionId: string, payload: unknown) {
  const active = activeBrowserSessions.get(sessionId);
  if (!active || !payload || typeof payload !== "object") return false;
  const message = payload as Record<string, unknown>;
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const modifiers = finite(message.modifiers) && Number.isInteger(message.modifiers) && message.modifiers >= 0 && message.modifiers <= 15 ? message.modifiers : 0;

  if (message.type === "mouse") {
    const eventType = message.eventType;
    if (!(["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"] as unknown[]).includes(eventType) || !finite(message.x) || !finite(message.y)) return false;
    const button = ["none", "left", "middle", "right"] .includes(String(message.button)) ? message.button as "none" | "left" | "middle" | "right" : "none";
    const buttons = finite(message.buttons) && Number.isInteger(message.buttons) ? Math.max(0, Math.min(31, message.buttons)) : 0;
    const clickCount = finite(message.clickCount) && Number.isInteger(message.clickCount) ? Math.max(1, Math.min(5, message.clickCount)) : 1;
    const deltaX = finite(message.deltaX) ? Math.max(-2000, Math.min(2000, message.deltaX)) : 0;
    const deltaY = finite(message.deltaY) ? Math.max(-2000, Math.min(2000, message.deltaY)) : 0;
    await active.cdp.send("Input.dispatchMouseEvent", {
      type: eventType as "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel",
      x: Math.max(0, Math.min(SCREEN_WIDTH, message.x)),
      y: Math.max(0, Math.min(SCREEN_HEIGHT, message.y)),
      button, buttons, clickCount, deltaX, deltaY, modifiers,
    });
    return true;
  }

  if (message.type === "key" && (message.eventType === "keyDown" || message.eventType === "keyUp") && typeof message.key === "string" && message.key.length > 0 && message.key.length <= 64) {
    const code = typeof message.code === "string" && message.code.length <= 64 ? message.code : "";
    const text = message.eventType === "keyDown" && typeof message.text === "string" ? message.text.slice(0, 64) : "";
    await active.cdp.send("Input.dispatchKeyEvent", {
      type: message.eventType,
      key: message.key,
      code,
      ...(text ? { text, unmodifiedText: text } : {}),
      modifiers,
    });
    return true;
  }

  if (message.type === "text" && typeof message.text === "string" && message.text.length > 0 && message.text.length <= 1000) {
    await active.cdp.send("Input.insertText", { text: message.text });
    return true;
  }
  return false;
}

export function isJsmBrowserSessionActive(sessionId: string) {
  return activeBrowserSessions.has(sessionId);
}

export async function finishJsmBrowserLogin(userId: number, teamId: number, sessionId: string) {
  const { row } = await requireOwnedSession(userId, teamId, sessionId);
  const active = activeBrowserSessions.get(sessionId);
  if (row.status !== "awaiting_login" || !active || active.userId !== userId || active.teamId !== teamId) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A janela de login não está ativa." });
  }
  if (!row.siteUrl) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A sessão não tem um URL Jira associado. Inicie um novo login." });
  const siteUrl = safeJiraUrl(row.siteUrl);
  try {
    await active.interactionQueue;
    await active.page.goto(`${siteUrl}${REQUESTS_PATH}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (isJiraLoginUrl(active.page.url())) return { complete: false, message: "Ainda não foi possível confirmar o login. Termine a autenticação na janela e tente novamente." };
    const requests = await pageRequests(active.page);
    const storageState = await active.context.storageState();
    await updateSession(sessionId, {
      status: "complete", challengeNumber: null, requests,
      storageStateCiphertext: encryptTeamJiraSecret(JSON.stringify(storageState)),
      expiresAt: new Date(Date.now() + SAVED_STATE_TTL_MS), errorMessage: null,
    });
    await closeActiveSession(sessionId);
    return { complete: true, requests: requests.length };
  } catch {
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível confirmar o acesso ao portal Jira. Tente novamente." });
  }
}
