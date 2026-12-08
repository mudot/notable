import { randomUUID } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { teamJiraBrowserSessions, teamMembers } from "../drizzle/schema";
import { getDb } from "./db";

export type BrowserServiceRequest = { issueKey: string; summary: string; status: string; reporter: string; createdAt: string };
export type BrowserLoginStatus = "starting" | "awaiting_approval" | "complete" | "failed" | "expired";
type MicrosoftMfaPrompt = { detected: boolean; number: string | null };
const APPROVAL_TIMEOUT_MS = 2 * 60_000;
const LOGIN_SETUP_GRACE_MS = 30_000;
const SESSION_CLEANUP_AGE_MS = 24 * 60 * 60_000;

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

export function extractMicrosoftAuthenticatorNumber(texts: string[]): string | null {
  for (const text of texts) {
    if (text.trim().length > 120) continue;
    const match = text.match(/(?:^|\D)(\d{2})(?=\D|$)/);
    if (match?.[1]) return match[1];
  }
  return null;
}

function safeJiraUrl(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "URL Jira inválida." }); }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".atlassian.net") || url.username || url.password || url.port) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o endereço HTTPS de um site Jira Cloud." });
  }
  return `https://${url.hostname}`;
}

async function requireMember(userId: number, teamId: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  const [membership] = await db.select({ teamId: teamMembers.teamId }).from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return db;
}

async function updateSession(sessionId: string, values: Partial<typeof teamJiraBrowserSessions.$inferInsert>) {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  await db.update(teamJiraBrowserSessions).set({ ...values, updatedAt: new Date() }).where(eq(teamJiraBrowserSessions.id, sessionId));
}

async function microsoftMfaPrompt(page: Page): Promise<MicrosoftMfaPrompt> {
  const title = page.locator("#idDiv_SAOTCAS_Title");
  const titleVisible = await title.isVisible().catch(() => false);
  const textParts = await page.locator("#idDiv_SAOTCAS_Title, #idRichContext_DisplaySign, div[data-bind*='text']").allTextContents().catch(() => [] as string[]);
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const combined = [...textParts, bodyText].join("\n");
  const detected = titleVisible || /number matching|enter the number|approve (?:the )?sign-in request|microsoft authenticator/i.test(combined);
  if (!detected) return { detected: false, number: null };
  return { detected: true, number: extractMicrosoftAuthenticatorNumber(textParts) };
}

async function runBrowserLogin(sessionId: string, email: string, passwordInput: string, baseUrl: string, expiresAt: Date) {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let password = passwordInput;
  try {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
    context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${baseUrl}/login`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const emailInput = page.locator("input#username, input[name='username'], input[type='email']").first();
    if (await emailInput.isVisible().catch(() => false)) {
      await emailInput.fill(email.trim());
      const continueButton = page.locator("button[type='submit'], #login-submit").first();
      if (await continueButton.isVisible().catch(() => false)) await continueButton.click();
    }
    const passwordField = page.locator("input#password, input[name='password'], input[type='password']").first();
    if (await passwordField.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await passwordField.fill(password);
      password = "";
      const loginButton = page.locator("button[type='submit'], #login-submit").first();
      if (await loginButton.isVisible().catch(() => false)) await loginButton.click();
    } else {
      password = "";
    }

    let prompt = await microsoftMfaPrompt(page);
    const promptWaitUntil = Math.min(expiresAt.getTime(), Date.now() + LOGIN_SETUP_GRACE_MS);
    while (!prompt.detected && Date.now() < promptWaitUntil && /login\.microsoftonline\.com|login\.windows\.net/i.test(page.url())) {
      await page.waitForTimeout(300);
      prompt = await microsoftMfaPrompt(page);
    }

    if (prompt.detected) {
      const approvalExpiresAt = new Date(Date.now() + APPROVAL_TIMEOUT_MS);
      await updateSession(sessionId, { status: "awaiting_approval", challengeNumber: prompt.number, expiresAt: approvalExpiresAt, errorMessage: null });
      let currentChallengeNumber = prompt.number;
      let approved = false;
      while (Date.now() < approvalExpiresAt.getTime()) {
        await page.waitForTimeout(800);
        prompt = await microsoftMfaPrompt(page);
        if (!prompt.detected) { approved = true; break; }
        if (prompt.number && prompt.number !== currentChallengeNumber) {
          currentChallengeNumber = prompt.number;
          await updateSession(sessionId, { challengeNumber: prompt.number });
        }
      }
      if (!approved) {
        await updateSession(sessionId, { status: "expired", challengeNumber: null, errorMessage: "A aprovação não foi concluída em 2 minutos. Inicie uma nova sessão." });
        return;
      }
      await updateSession(sessionId, { status: "starting", challengeNumber: null, errorMessage: null });
    }

    await page.goto(`${baseUrl}/servicedesk/customer/user/requests`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 12_000 }).catch(() => undefined);
    const rows = await page.locator("table tbody tr").evaluateAll(elements => elements.map(row => Array.from(row.querySelectorAll("th,td")).map(cell => cell.textContent?.trim() ?? "")));
    if (!rows.length && /login|id\.atlassian\.com/i.test(page.url())) {
      await updateSession(sessionId, { status: "failed", errorMessage: "O Jira não concluiu a autenticação. Verifique o login, o SSO ou a aprovação MFA e tente novamente." });
      return;
    }
    await updateSession(sessionId, { status: "complete", challengeNumber: null, requests: extractJsmRequestRows(rows), errorMessage: null });
  } catch {
    await updateSession(sessionId, { status: "failed", challengeNumber: null, errorMessage: "Não foi possível concluir o login no Jira pelo navegador. Tente novamente ou use OAuth/API Token." }).catch(() => undefined);
  } finally {
    password = "";
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export async function startJsmBrowserLogin(userId: number, teamId: number, email: string, password: string, jiraUrl: string) {
  const db = await requireMember(userId, teamId);
  if (!email.trim() || !password || password.length > 2048) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe e-mail e senha válidos." });
  const baseUrl = safeJiraUrl(jiraUrl);
  const now = Date.now();
  const sessionId = randomUUID();
  const expiresAt = new Date(now + APPROVAL_TIMEOUT_MS + LOGIN_SETUP_GRACE_MS);
  await db.delete(teamJiraBrowserSessions).where(lt(teamJiraBrowserSessions.expiresAt, new Date(now - SESSION_CLEANUP_AGE_MS)));
  await db.insert(teamJiraBrowserSessions).values({ id: sessionId, teamId, userId, status: "starting", challengeNumber: null, requests: null, errorMessage: null, expiresAt });
  void runBrowserLogin(sessionId, email, password, baseUrl, expiresAt);
  return { sessionId, expiresAt };
}

export async function getJsmBrowserLoginStatus(userId: number, teamId: number, sessionId: string) {
  const db = await requireMember(userId, teamId);
  const [row] = await db.select().from(teamJiraBrowserSessions).where(and(
    eq(teamJiraBrowserSessions.id, sessionId),
    eq(teamJiraBrowserSessions.teamId, teamId),
    eq(teamJiraBrowserSessions.userId, userId),
  )).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão de autenticação não encontrada." });
  if ((row.status === "starting" || row.status === "awaiting_approval") && row.expiresAt.getTime() <= Date.now()) {
    const message = row.status === "awaiting_approval" ? "A aprovação não foi concluída em 2 minutos. Inicie uma nova sessão." : "A preparação do login expirou. Inicie uma nova sessão.";
    await db.update(teamJiraBrowserSessions).set({ status: "expired", challengeNumber: null, errorMessage: message, updatedAt: new Date() }).where(eq(teamJiraBrowserSessions.id, sessionId));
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
