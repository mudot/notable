import { chromium, type Browser, type BrowserContext } from "playwright";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { teamMembers } from "../drizzle/schema";
import { getDb } from "./db";

export type BrowserServiceRequest = { issueKey: string; summary: string; status: string; reporter: string; createdAt: string };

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

export async function fetchJsmRequestsViaBrowser(userId: number, teamId: number, email: string, password: string, jiraUrl: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  const [membership] = await db.select({ teamId: teamMembers.teamId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  if (!email.trim() || !password || password.length > 2048) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe e-mail e senha válidos." });
  const baseUrl = safeJiraUrl(jiraUrl);
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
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
    const passwordInput = page.locator("input#password, input[name='password'], input[type='password']").first();
    if (await passwordInput.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await passwordInput.fill(password);
      const loginButton = page.locator("button[type='submit'], #login-submit").first();
      if (await loginButton.isVisible().catch(() => false)) await loginButton.click();
      await page.waitForTimeout(1500);
    }
    await page.goto(`${baseUrl}/servicedesk/customer/user/requests`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 12_000 }).catch(() => undefined);
    const rows = await page.locator("table tbody tr").evaluateAll(elements => elements.map(row => Array.from(row.querySelectorAll("th,td")).map(cell => cell.textContent?.trim() ?? "")));
    if (!rows.length && /login|id\.atlassian\.com/i.test(page.url())) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O Jira exige login interativo, SSO ou MFA. A sessão automatizada não foi autenticada; use a conexão OAuth/API ou conclua o acesso manualmente." });
    }
    return extractJsmRequestRows(rows);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível ler os chamados pelo navegador. Verifique o acesso ao portal; contas com SSO/MFA podem exigir login interativo." });
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}
