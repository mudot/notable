import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { TRPCError } from "@trpc/server";
import type { Express, Request, Response as ExpressResponse } from "express";
import {
  teamJiraConnections, teamJiraIssueLinks, teamJiraServiceRequests, teamMembers, teamTasks, teams,
} from "../drizzle/schema";
import { getDb, getUserByOpenId } from "./db";
import { createTeamTask } from "./teamTaskService";

const AUTH_URL = "https://auth.atlassian.com/authorize";
const TOKEN_URL = "https://auth.atlassian.com/oauth/token";
const RESOURCES_URL = "https://api.atlassian.com/oauth/token/accessible-resources";
const CALLBACK_URL = "https://notable-tasks.onrender.com/api/auth/jira/callback";
const API_BASE = "https://api.atlassian.com/ex/jira";
const JIRA_USER_AGENT = "NotableTasks/1.0";
const REQUIRED_SCOPES = ["read:jira-work", "write:jira-work", "read:servicedesk-request", "write:servicedesk-request", "manage:servicedesk-customer", "offline_access"] as const;
const ISSUER = "notable-team-jira";
const AUDIENCE = "team-jira-callback";
type FetchIO = { fetchImpl?: typeof fetch };
type JiraApiTokenType = "classic" | "scoped";
type JiraIssue = { id?: string; key?: string; self?: string; fields?: { summary?: string; description?: unknown; status?: { name?: string }; issuetype?: { name?: string }; project?: { key?: string } } };
type JiraTokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
const ioFetch = (io?: FetchIO) => io?.fetchImpl ?? globalThis.fetch;

function secretRoot() {
  const value = process.env.MANUS_JWT_SECRET;
  if (!value || Buffer.byteLength(value, "utf8") < 32) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A integração Jira não está configurada no servidor." });
  return value;
}
function stateKey() { return new Uint8Array(scryptSync(secretRoot(), "notable-team-jira:oauth-state:v1", 32)); }
function encryptionKey() { return scryptSync(secretRoot(), "notable-team-jira:aes-256-gcm:v1", 32); }
export function encryptTeamJiraSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("base64url")).join(".");
}
export function decryptTeamJiraSecret(value: string) {
  try {
    const [iv, tag, ciphertext] = value.split(".");
    if (!iv || !tag || !ciphertext) throw new Error("invalid ciphertext");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível ler com segurança as credenciais Jira. Reconecte a integração." }); }
}
async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}
async function requireMember(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, teamId: number) {
  const [member] = await db.select({ role: teamMembers.role }).from(teamMembers)
    .where(and(eq(teamMembers.userId, userId), eq(teamMembers.teamId, teamId))).limit(1);
  if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo não encontrado ou você não participa dele." });
  return member;
}
async function requireManager(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, teamId: number) {
  const member = await requireMember(db, userId, teamId);
  if (member.role !== "owner" && member.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Somente o dono ou um admin pode alterar a conexão Jira." });
}
export async function createTeamJiraOAuthState(userId: number, teamId: number, jti: string) {
  return new SignJWT({ teamId, jti }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer(ISSUER).setAudience(AUDIENCE)
    .setSubject(String(userId)).setIssuedAt().setExpirationTime("10m").sign(stateKey());
}
export function buildTeamJiraAuthorizationUrl(input: { clientId: string; state: string }) {
  const url = new URL(AUTH_URL);
  url.searchParams.set("audience", "api.atlassian.com");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", REQUIRED_SCOPES.join(" "));
  url.searchParams.set("redirect_uri", CALLBACK_URL);
  url.searchParams.set("state", input.state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}
function safeSiteUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.toLowerCase().endsWith(".atlassian.net") && url.hostname.split(".").length >= 3 && !url.username && !url.password ? `https://${url.hostname}` : null;
  } catch { return null; }
}
function apiError(status: number, detail?: string, forbiddenMessage?: string): never {
  const code = status === 401 ? "UNAUTHORIZED" : status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : "BAD_GATEWAY";
  const message = status === 401 ? "As credenciais Jira foram recusadas." : status === 403 ? forbiddenMessage ?? "A conta Jira não tem permissão para esta operação." : status === 404 ? "O recurso Jira solicitado não foi encontrado." : "O Jira não conseguiu concluir a solicitação.";
  throw new TRPCError({ code, message: detail ? `${message} Detalhe do Jira: ${detail.slice(0, 500)}` : message });
}
async function jiraJson(response: globalThis.Response, forbiddenMessage?: string): Promise<any> {
  if (!response.ok) {
    let detail: string | undefined;
    try {
      const body = await response.clone().json() as { errorMessages?: unknown; errors?: unknown; message?: unknown };
      const parts: string[] = [];
      if (Array.isArray(body.errorMessages)) parts.push(...body.errorMessages.filter((value): value is string => typeof value === "string"));
      if (body.errors && typeof body.errors === "object") parts.push(...Object.values(body.errors).filter((value): value is string => typeof value === "string"));
      if (!parts.length && typeof body.message === "string") parts.push(body.message);
      detail = parts.join("; ").slice(0, 500) || undefined;
    } catch { /* Preserve the friendly status-only error for non-JSON responses. */ }
    if (detail && /scope does not match|insufficient scope|scope.*not.*match/i.test(detail)) {
      throw new TRPCError({ code: response.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", message: "O token do Jira está sem permissão. Para tokens com escopo, certifique-se de incluir 'read:request:jira-service-management' e 'read:user:jira'." });
    }
    apiError(response.status, detail, forbiddenMessage);
  }
  try { return await response.json(); } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira retornou uma resposta inválida." }); }
}
async function connectionFor(userId: number, teamId: number) {
  const db = await database();
  await requireMember(db, userId, teamId);
  const [connection] = await db.select().from(teamJiraConnections).where(eq(teamJiraConnections.teamId, teamId)).limit(1);
  const apiTokenConnection = connection?.authMethod === "api_token" && Boolean(connection.clientSecretCiphertext && connection.siteUrl);
  const oauthConnection = connection?.authMethod !== "api_token" && Boolean(connection?.cloudId && connection.accessTokenCiphertext && connection.refreshTokenCiphertext && connection.accessTokenExpiresAt);
  if (!apiTokenConnection && !oauthConnection) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Conecte o Jira nas configurações do grupo antes de continuar." });
  }
  return { db, connection };
}

async function getCloudId(siteUrl: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(`${siteUrl.replace(/\/$/, "")}/_edge/tenant_info`, { method: "GET", headers: { Accept: "application/json", "User-Agent": JIRA_USER_AGENT } });
    if (!response.ok) return null;
    const tenantInfo = await response.json() as { cloudId?: unknown };
    return typeof tenantInfo.cloudId === "string" && /^[A-Za-z0-9-]{1,255}$/.test(tenantInfo.cloudId) ? tenantInfo.cloudId : null;
  } catch { return null; }
}

export async function validateTeamJiraApiToken(siteUrlInput: string, emailInput: string, token: string, apiTokenType: JiraApiTokenType = "classic", fetchImpl: typeof fetch = globalThis.fetch) {
  if (token.trim().toUpperCase().startsWith("ATATT")) apiTokenType = "scoped";
  const siteUrl = safeSiteUrl(siteUrlInput);
  const email = emailInput.trim().toLowerCase();
  if (!siteUrl || !token.trim() || (apiTokenType === "classic" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: apiTokenType === "scoped" ? "Informe uma URL Atlassian e um API Token com escopo válidos." : "Informe uma URL Atlassian, e-mail e API Token válidos." });
  }
  let cloudId: string | null = null;
  const auth = apiTokenType === "scoped" ? `Bearer ${token.trim()}` : `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  let response: globalThis.Response;
  try {
    if (apiTokenType === "scoped") {
      cloudId = await getCloudId(siteUrl, fetchImpl);
      if (!cloudId) throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível obter o identificador cloudId do site Jira." });
      response = await fetchImpl(`${API_BASE}/${encodeURIComponent(cloudId)}/rest/api/3/myself`, { method: "GET", headers: { Accept: "application/json", "User-Agent": JIRA_USER_AGENT, Authorization: auth } });
    } else {
      response = await fetchImpl(`${siteUrl}/rest/api/3/myself`, { method: "GET", headers: { Accept: "application/json", "User-Agent": JIRA_USER_AGENT, Authorization: auth } });
      if (response.status === 401 || response.status === 403) {
        cloudId = await getCloudId(siteUrl, fetchImpl);
        if (cloudId) {
          const gatewayResponse = await fetchImpl(`${API_BASE}/${encodeURIComponent(cloudId)}/rest/api/3/myself`, { method: "GET", headers: { Accept: "application/json", "User-Agent": JIRA_USER_AGENT, Authorization: auth } });
          if (gatewayResponse.ok) response = gatewayResponse;
        }
      }
    }
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível contactar o Jira. Verifique a URL do site e tente novamente." });
  }
  if (!response.ok) {
    if (response.status === 401 && apiTokenType === "classic") throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou API Token inválido. Confira as credenciais e tente novamente." });
    await jiraJson(response, "A conta não tem permissão para acessar este site Jira.");
  }
  let profile: { accountId?: string; displayName?: string; emailAddress?: string };
  try { profile = await response.json() as typeof profile; }
  catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira retornou uma resposta de conta inválida." }); }
  if (!profile.accountId) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira retornou uma resposta de conta inválida." });
  const probeUrl = `${apiTokenType === "scoped" ? `${API_BASE}/${encodeURIComponent(cloudId!)}` : siteUrl}/rest/servicedeskapi/request?limit=1`;
  const probe = await fetchImpl(probeUrl, { method: "GET", headers: { Accept: "application/json", "User-Agent": JIRA_USER_AGENT, Authorization: auth } });
  if (probe.status !== 200 && probe.status !== 204) await jiraJson(probe, "A conta Jira não tem permissão para acessar solicitações do Service Management.");
  await probe.body?.cancel().catch(() => undefined);
  return { siteUrl, email: apiTokenType === "classic" ? email : "", cloudId, displayName: profile.displayName?.slice(0, 255) || null };
}

export async function connectTeamJiraWithApiToken(userId: number, teamId: number, siteUrl: string, email: string, token: string, apiTokenType: JiraApiTokenType = "classic", io?: FetchIO) {
  const db = await database();
  await requireManager(db, userId, teamId);
  token = token.trim();
  if (token.trim().toUpperCase().startsWith("ATATT")) apiTokenType = "scoped";
  const validated = await validateTeamJiraApiToken(siteUrl, email, token, apiTokenType, ioFetch(io));
  const encryptedToken = encryptTeamJiraSecret(token);
  const values = {
    teamId, authMethod: "api_token", apiTokenType, clientId: validated.email, clientSecretCiphertext: encryptedToken,
    accessTokenCiphertext: encryptedToken, refreshTokenCiphertext: null, accessTokenExpiresAt: null,
    cloudId: validated.cloudId, siteName: validated.displayName || new URL(validated.siteUrl).hostname,
    siteUrl: validated.siteUrl, scope: null, oauthStateJti: null, connectedById: userId,
  };
  await db.insert(teamJiraConnections).values(values).onConflictDoUpdate({ target: teamJiraConnections.teamId, set: {
    ...values, updatedAt: new Date(),
  } });
  return { connected: true, siteName: values.siteName, siteUrl: values.siteUrl, authMethod: "api_token" as const };
}
async function refreshAccessToken(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, row: typeof teamJiraConnections.$inferSelect, fetchImpl: typeof fetch) {
  if (!row.refreshTokenCiphertext) throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão Jira expirou. Reconecte a integração." });
  let clientSecret: string;
  let refreshToken: string;
  try { clientSecret = decryptTeamJiraSecret(row.clientSecretCiphertext); refreshToken = decryptTeamJiraSecret(row.refreshTokenCiphertext); }
  catch (error) { if (error instanceof TRPCError) throw error; throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão Jira expirou. Reconecte a integração." }); }
  let response: globalThis.Response;
  try {
    response = await fetchImpl(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", client_id: row.clientId, client_secret: clientSecret, refresh_token: refreshToken }) });
  } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível renovar a sessão Jira." }); }
  if (!response.ok) throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão Jira expirou. Reconecte a integração." });
  let data: JiraTokenResponse;
  try { data = await response.json() as JiraTokenResponse; } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira retornou uma resposta inválida ao renovar a sessão." }); }
  if (!data.access_token || !Number.isFinite(data.expires_in)) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira não retornou credenciais válidas." });
  const values = {
    accessTokenCiphertext: encryptTeamJiraSecret(data.access_token),
    ...(data.refresh_token ? { refreshTokenCiphertext: encryptTeamJiraSecret(data.refresh_token) } : {}),
    accessTokenExpiresAt: new Date(Date.now() + Number(data.expires_in) * 1000),
    ...(data.scope ? { scope: data.scope } : {}),
  };
  await db.update(teamJiraConnections).set(values).where(eq(teamJiraConnections.teamId, row.teamId));
  return { token: data.access_token, expiresAt: values.accessTokenExpiresAt };
}
async function authorizedJiraRequest(userId: number, teamId: number, path: string, init: RequestInit, fetchImpl: typeof fetch) {
  const { db, connection } = await connectionFor(userId, teamId);
  if (connection.authMethod === "api_token") {
    let token: string;
    try { token = decryptTeamJiraSecret(connection.clientSecretCiphertext); }
    catch { throw new TRPCError({ code: "UNAUTHORIZED", message: "O API Token Jira não pode ser lido. Reconecte a integração." }); }
    const siteUrl = connection.siteUrl!.replace(/\/$/, "");
    const apiTokenType = connection.apiTokenType === "scoped" || (!connection.apiTokenType && token.startsWith("ATATT")) ? "scoped" : "classic";
    const requestHeaders = (authorization: string) => ({ Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}), "User-Agent": JIRA_USER_AGENT, Authorization: authorization });
    const jiraPath = path.startsWith("/rest/") ? path : `/rest/api/3/${path.replace(/^\/+/, "")}`;
    let cloudId = connection.cloudId;
    if (apiTokenType === "scoped") {
      if (!cloudId) cloudId = await getCloudId(siteUrl, fetchImpl);
      if (!cloudId) throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível obter o identificador cloudId do site Jira." });
      if (!connection.cloudId) {
        await db.update(teamJiraConnections).set({ cloudId }).where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.authMethod, "api_token"))).catch(() => undefined);
      }
      const requestUrl = `${API_BASE}/${encodeURIComponent(cloudId)}${jiraPath}`;
      try {
        const response = await fetchImpl(requestUrl, { ...init, headers: requestHeaders(`Bearer ${token}`) });
        if (response.status === 401 || response.status === 403) console.error("[Jira] URL falhou:", requestUrl);
        else if (!response.ok) console.warn("[Jira API] Scoped request failed", { url: requestUrl, status: response.status });
        return response;
      } catch (error) {
        console.error("[Jira API] Scoped request could not reach gateway", { url: requestUrl, message: error instanceof Error ? error.message : "Unknown network error" });
        throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível contactar o Jira." });
      }
    }

    const basicAuth = `Basic ${Buffer.from(`${connection.clientId}:${token}`).toString("base64")}`;
    let response: globalThis.Response;
    try {
      response = await fetchImpl(`${siteUrl}${jiraPath}`, { ...init, headers: requestHeaders(basicAuth) });
    } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível contactar o Jira." }); }
    if (response.status !== 401 && response.status !== 403) return response;

    if (!cloudId) cloudId = await getCloudId(siteUrl, fetchImpl);
    if (!cloudId) return response;

    let gatewayResponse: globalThis.Response;
    try {
      gatewayResponse = await fetchImpl(`${API_BASE}/${encodeURIComponent(cloudId)}${jiraPath}`, { ...init, headers: requestHeaders(basicAuth) });
    } catch { return response; }
    if (gatewayResponse.ok && !connection.cloudId) {
      await db.update(teamJiraConnections).set({ cloudId }).where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.authMethod, "api_token"))).catch(() => undefined);
    }
    return gatewayResponse;
  }
  let refreshRow = connection;
  let accessToken: string;
  try { accessToken = decryptTeamJiraSecret(connection.accessTokenCiphertext!); }
  catch { throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão Jira expirou. Reconecte a integração." }); }
  if (connection.accessTokenExpiresAt!.getTime() <= Date.now() + 60_000) {
    accessToken = (await refreshAccessToken(db, connection, fetchImpl)).token;
    const [latest] = await db.select().from(teamJiraConnections).where(eq(teamJiraConnections.teamId, teamId)).limit(1);
    if (latest) refreshRow = latest;
  }
  const apiPath = path.startsWith("/rest/") ? path : `/rest/api/3/${path.replace(/^\/+/, "")}`;
  const url = `${API_BASE}/${encodeURIComponent(connection.cloudId!)}${apiPath}`;
  const send = (token: string) => fetchImpl(url, { ...init, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}), "User-Agent": JIRA_USER_AGENT, Authorization: `Bearer ${token}` } });
  let response: globalThis.Response;
  try { response = await send(accessToken); } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível contactar o Jira." }); }
  if (response.status === 401) {
    const refreshed = await refreshAccessToken(db, refreshRow, fetchImpl);
    try { response = await send(refreshed.token); } catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível contactar o Jira." }); }
  }
  return response;
}
function normalizedIssue(issue: JiraIssue, alreadyImported: boolean) {
  return { id: issue.id ?? "", key: issue.key ?? "", summary: issue.fields?.summary ?? "", description: issue.fields?.description ?? null,
    status: issue.fields?.status?.name ?? null, issueType: issue.fields?.issuetype?.name ?? null, projectKey: issue.fields?.project?.key ?? null, alreadyImported };
}
function adfFromText(value: string | null | undefined) {
  const paragraphs = (value ?? "").split(/\r?\n/).map(text => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] }));
  return { type: "doc", version: 1, content: paragraphs.length ? paragraphs : [{ type: "paragraph", content: [] }] };
}
function issueUrl(siteUrl: string, key: string) { return `${siteUrl.replace(/\/$/, "")}/browse/${encodeURIComponent(key)}`; }

export async function beginTeamJiraAuthorization(userId: number, teamId: number, clientId: string, clientSecret: string): Promise<{ url: string }> {
  const db = await database();
  await requireManager(db, userId, teamId);
  if (!clientId.trim() || !clientSecret) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe as credenciais OAuth do Jira." });
  const jti = randomUUID();
  const state = await createTeamJiraOAuthState(userId, teamId, jti);
  const values = { teamId, authMethod: "oauth", clientId: clientId.trim(), clientSecretCiphertext: encryptTeamJiraSecret(clientSecret), oauthStateJti: jti, accessTokenCiphertext: null, refreshTokenCiphertext: null, accessTokenExpiresAt: null, cloudId: null, siteName: null, siteUrl: null, scope: null, connectedById: userId };
  await db.insert(teamJiraConnections).values(values).onConflictDoUpdate({ target: teamJiraConnections.teamId, set: {
    authMethod: "oauth", clientId: values.clientId, clientSecretCiphertext: values.clientSecretCiphertext, oauthStateJti: values.oauthStateJti,
    accessTokenCiphertext: null, refreshTokenCiphertext: null, accessTokenExpiresAt: null, cloudId: null, siteName: null,
    siteUrl: null, scope: null, connectedById: userId, updatedAt: new Date(),
  } });
  return { url: buildTeamJiraAuthorizationUrl({ clientId: clientId.trim(), state }) };
}

export async function getTeamJiraStatus(userId: number, teamId: number) {
  const db = await database();
  await requireMember(db, userId, teamId);
  const [row] = await db.select({ teamId: teamJiraConnections.teamId, authMethod: teamJiraConnections.authMethod, siteName: teamJiraConnections.siteName, siteUrl: teamJiraConnections.siteUrl, cloudId: teamJiraConnections.cloudId, accessTokenCiphertext: teamJiraConnections.accessTokenCiphertext })
    .from(teamJiraConnections).where(eq(teamJiraConnections.teamId, teamId)).limit(1);
  const configured = Boolean(row);
  const connected = Boolean(row?.authMethod === "api_token" ? row.siteUrl && row.accessTokenCiphertext : row?.cloudId && row.accessTokenCiphertext);
  return { configured, connected, authMethod: connected ? row!.authMethod : null, siteName: connected ? row!.siteName : null, siteUrl: connected ? row!.siteUrl : null };
}

export async function listTeamJiraIssues(userId: number, teamId: number, _jql?: string, io?: FetchIO) {
  const fetchImpl=ioFetch(io);
  try {
    const requests=await fetchServiceDeskRequests(userId,teamId,fetchImpl);
    const db=await database();
    const links=await db.select({jiraIssueId:teamJiraIssueLinks.jiraIssueId}).from(teamJiraIssueLinks).where(eq(teamJiraIssueLinks.teamId,teamId));
    const imported=new Set(links.map(link=>link.jiraIssueId));
    return {issues:requests.slice(0,50).map(row=>({id:row.issueId,key:row.issueKey,summary:row.summary,description:null,status:row.status,issueType:"Service Request",projectKey:null,alreadyImported:imported.has(row.issueId)}))};
  } catch(error) {
    if(error instanceof TRPCError && error.code==="FORBIDDEN") return {issues:[]};
    throw error;
  }
}

function jsmValues(body: any): any[] { return Array.isArray(body?.values) ? body.values : Array.isArray(body?.requests) ? body.requests : Array.isArray(body) ? body : []; }
function jsmDate(value: any): Date | null {
  const candidate = value && typeof value === "object" ? value.iso8601 ?? value.jira ?? value.epochMillis : value;
  const date = typeof candidate === "number" ? new Date(candidate) : typeof candidate === "string" ? new Date(candidate) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}
function normalizeServiceRequest(raw: any) {
  const issueKey = String(raw?.issueKey ?? raw?.key ?? raw?.issue?.key ?? "").slice(0,64);
  const issueId = String(raw?.issueId ?? raw?.id ?? raw?.issue?.id ?? issueKey).slice(0,128);
  if (!issueKey || !issueId) return null;
  return { issueId, issueKey, summary: String(raw?.summary ?? raw?.issue?.fields?.summary ?? issueKey).slice(0,500),
    status: String(raw?.currentStatus?.status ?? raw?.currentStatus ?? "").slice(0,255) || null,
    reporterName: String(raw?.reporter?.displayName ?? "").slice(0,255) || null,
    requestCreatedAt: jsmDate(raw?.createdDate), assigneeName: String(raw?.assignee?.displayName ?? "").slice(0,255) || null,
    priorityName: String(raw?.priority?.name ?? "").slice(0,128) || null };
}
async function fetchServiceDeskRequests(userId:number, teamId:number, fetchImpl:typeof fetch) {
  const results:any[]=[]; const seen=new Set<string>(); const limit=50;
  for(let start=0; start<500; start+=limit) {
    const params=new URLSearchParams({requestStatus:"OPEN_REQUESTS",limit:String(limit),start:String(start)});
    const response=await authorizedJiraRequest(userId,teamId,`/rest/servicedeskapi/request?${params}`,{method:"GET"},fetchImpl);
    const body=await jiraJson(response,"A conta Jira não tem permissão para listar solicitações do Service Management.");
    const values=jsmValues(body);
    for(const raw of values) { const item=normalizeServiceRequest(raw); if(item && !seen.has(item.issueId)){seen.add(item.issueId);results.push(item);} }
    if(body?.isLast===true || values.length<limit || (Number.isFinite(body?.total) && start+values.length>=body.total)) break;
  }
  return results;
}
export async function listServiceDeskRequests(userId:number, teamId:number) {
  const db=await database(); await requireMember(db,userId,teamId);
  return db.select().from(teamJiraServiceRequests).where(eq(teamJiraServiceRequests.teamId,teamId)).orderBy(desc(teamJiraServiceRequests.requestCreatedAt)).limit(500);
}
export async function syncServiceDeskUpdates(userId:number, teamId:number, io?:FetchIO) {
  const {db}=await connectionFor(userId,teamId); const fetchImpl=ioFetch(io);
  const requests=await fetchServiceDeskRequests(userId,teamId,fetchImpl); let newReplies=0;
  for(const item of requests) {
    const [existing]=await db.select().from(teamJiraServiceRequests).where(and(eq(teamJiraServiceRequests.teamId,teamId),eq(teamJiraServiceRequests.issueId,item.issueId))).limit(1);
    const params=new URLSearchParams({limit:"100",start:"0"});
    const response=await authorizedJiraRequest(userId,teamId,`/rest/servicedeskapi/request/${encodeURIComponent(item.issueKey)}/comment?${params}`,{method:"GET"},fetchImpl);
    const body=await jiraJson(response,"A conta Jira não tem permissão para ler respostas dos chamados.");
    const comments=jsmValues(body).map((comment:any)=>({id:String(comment?.id??comment?.commentId??"").slice(0,128),at:jsmDate(comment?.created)})).filter((c:any)=>c.id||c.at).sort((a:any,b:any)=>(b.at?.getTime()??0)-(a.at?.getTime()??0));
    const latest=comments[0]; const lastCommentId=latest?.id||existing?.lastCommentId||null; const lastCommentAt=latest?.at||existing?.lastCommentAt||null;
    const changed=Boolean(existing && latest && ((latest.id && existing.lastCommentId && latest.id!==existing.lastCommentId) || (latest.at && existing.lastCommentAt && latest.at.getTime()>existing.lastCommentAt.getTime())));
    if(changed)newReplies++;
    await db.insert(teamJiraServiceRequests).values({...item,lastCommentId,lastCommentAt,hasNewReply:changed,syncedAt:new Date(),teamId})
      .onConflictDoUpdate({target:[teamJiraServiceRequests.teamId,teamJiraServiceRequests.issueId],set:{...item,lastCommentId,lastCommentAt,hasNewReply:changed,syncedAt:new Date()}});
  }
  return {synced:requests.length,newReplies};
}

export async function importTeamJiraIssue(userId: number, teamId: number, issueKey: string, io?: FetchIO) {
  const { db, connection } = await connectionFor(userId, teamId);
  const key = issueKey.trim();
  if (!/^[A-Za-z][A-Za-z0-9_]+-\d+$/.test(key)) throw new TRPCError({ code: "BAD_REQUEST", message: "A chave da issue Jira é inválida." });
  const existing = await db.select({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl })
    .from(teamJiraIssueLinks).where(and(eq(teamJiraIssueLinks.teamId, teamId), eq(teamJiraIssueLinks.issueKey, key))).limit(1);
  if (existing[0]) return { created: false as const, taskId: existing[0].taskId, link: existing[0] };
  const response = await authorizedJiraRequest(userId, teamId, `issue/${encodeURIComponent(key)}?fields=summary,description,issuetype,project`, { method: "GET" }, ioFetch(io));
  const issue = await jiraJson(response) as JiraIssue;
  if (!issue.id || !issue.key || !issue.fields?.summary) throw new TRPCError({ code: "BAD_GATEWAY", message: "A issue Jira não contém os dados mínimos para importação." });
  const description = typeof issue.fields.description === "string" ? issue.fields.description : extractAdfText(issue.fields.description);
  const task = await createTeamTask(userId, { teamId, title: issue.fields.summary.slice(0, 240), description, status: "todo", priority: "medium" });
  const url = issueUrl(connection.siteUrl ?? "", issue.key);
  const [link] = await db.insert(teamJiraIssueLinks).values({ teamId, taskId: task.id, jiraIssueId: issue.id, issueKey: issue.key, issueUrl: url }).onConflictDoNothing().returning({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl });
  if (link) return { created: true as const, taskId: task.id, link };
  await db.delete(teamTasks).where(and(eq(teamTasks.id, task.id), eq(teamTasks.teamId, teamId)));
  const [raced] = await db.select({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl }).from(teamJiraIssueLinks).where(and(eq(teamJiraIssueLinks.teamId, teamId), eq(teamJiraIssueLinks.jiraIssueId, issue.id))).limit(1);
  if (raced) return { created: false as const, taskId: raced.taskId, link: raced };
  throw new TRPCError({ code: "CONFLICT", message: "Não foi possível concluir a importação da issue Jira." });
}
function extractAdfText(value: unknown): string | null {
  const parts: string[] = [];
  const visit = (node: any) => { if (!node || typeof node !== "object") return; if (node.type === "text" && typeof node.text === "string") parts.push(node.text); else if (Array.isArray(node.content)) { if (node.type === "paragraph" && parts.length) parts.push("\n"); node.content.forEach(visit); } };
  visit(value);
  return parts.join("").trim() || null;
}

export async function createJiraIssueFromTeamTask(userId: number, teamId: number, taskId: number, projectKey: string, io?: FetchIO) {
  const { db, connection } = await connectionFor(userId, teamId);
  const [existing] = await db.select({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl }).from(teamJiraIssueLinks)
    .where(and(eq(teamJiraIssueLinks.teamId, teamId), eq(teamJiraIssueLinks.taskId, taskId))).limit(1);
  if (existing) return { created: false as const, link: existing };
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(projectKey)) throw new TRPCError({ code: "BAD_REQUEST", message: "A chave do projeto Jira é inválida." });
  const [task] = await db.select({ id: teamTasks.id, title: teamTasks.title, description: teamTasks.description }).from(teamTasks).where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
  const payload = { fields: { project: { key: projectKey }, summary: task.title, description: adfFromText(task.description), issuetype: { name: "Task" } } };
  const response = await authorizedJiraRequest(userId, teamId, "issue", { method: "POST", body: JSON.stringify(payload) }, ioFetch(io));
  const issue = await jiraJson(response) as JiraIssue;
  if (!issue.id || !issue.key) throw new TRPCError({ code: "BAD_GATEWAY", message: "O Jira não retornou a issue criada." });
  const url = issueUrl(connection.siteUrl ?? "", issue.key);
  const [link] = await db.insert(teamJiraIssueLinks).values({ teamId, taskId, jiraIssueId: issue.id, issueKey: issue.key, issueUrl: url }).onConflictDoNothing().returning({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl });
  if (link) return { created: true as const, link };
  const [raced] = await db.select({ id: teamJiraIssueLinks.id, taskId: teamJiraIssueLinks.taskId, jiraIssueId: teamJiraIssueLinks.jiraIssueId, issueKey: teamJiraIssueLinks.issueKey, issueUrl: teamJiraIssueLinks.issueUrl }).from(teamJiraIssueLinks).where(and(eq(teamJiraIssueLinks.teamId, teamId), eq(teamJiraIssueLinks.taskId, taskId))).limit(1);
  if (raced) return { created: false as const, link: raced };
  throw new TRPCError({ code: "CONFLICT", message: "A issue foi criada no Jira, mas não foi possível registar a ligação local." });
}

export async function disconnectTeamJira(userId: number, teamId: number) {
  const db = await database();
  await requireManager(db, userId, teamId);
  await db.delete(teamJiraConnections).where(eq(teamJiraConnections.teamId, teamId));
  return { success: true };
}

function redirectWithResult(res: ExpressResponse, result: "connected" | "denied" | "error") { res.redirect(302, `/?jira=${result}`); }
export function registerTeamJiraOAuthRoute(app: Express) {
  app.get("/api/auth/jira/callback", async (req: Request, res: ExpressResponse) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    try {
      if (!state) { redirectWithResult(res, req.query.error ? "denied" : "error"); return; }
      const { payload } = await jwtVerify(state, stateKey(), { algorithms: ["HS256"], issuer: ISSUER, audience: AUDIENCE });
      const userId = Number(payload.sub);
      const teamId = Number(payload.teamId);
      const jti = typeof payload.jti === "string" ? payload.jti : "";
      if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(teamId) || teamId <= 0 || !jti) { redirectWithResult(res, "error"); return; }
      const db = await getDb();
      if (!db) { redirectWithResult(res, "error"); return; }
      const [row] = await db.select().from(teamJiraConnections).where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.oauthStateJti, jti))).limit(1);
      if (!row) { redirectWithResult(res, "error"); return; }
      const consumedJti = `${jti}:used`;
      const consumed = await db.update(teamJiraConnections).set({ oauthStateJti: consumedJti })
        .where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.oauthStateJti, jti))).returning({ teamId: teamJiraConnections.teamId });
      if (!consumed.length) { redirectWithResult(res, "error"); return; }
      if (req.query.error || !code) { redirectWithResult(res, req.query.error ? "denied" : "error"); return; }
      const member = await db.select({ userId: teamMembers.userId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1);
      if (!member.length) { redirectWithResult(res, "error"); return; }
      const clientSecret = decryptTeamJiraSecret(row.clientSecretCiphertext);
      const tokenResponse = await ioFetch()(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant_type: "authorization_code", client_id: row.clientId, client_secret: clientSecret, code, redirect_uri: CALLBACK_URL }) });
      if (!tokenResponse.ok) { redirectWithResult(res, "error"); return; }
      const tokenData = await tokenResponse.json() as JiraTokenResponse;
      if (!tokenData.access_token || !tokenData.refresh_token || !Number.isFinite(tokenData.expires_in)) { redirectWithResult(res, "error"); return; }
      const granted = new Set((tokenData.scope ?? "").split(/\s+/));
      if (!REQUIRED_SCOPES.every(scope => granted.has(scope))) { redirectWithResult(res, "denied"); return; }
      const resourcesResponse = await ioFetch()(RESOURCES_URL, { headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" } });
      if (!resourcesResponse.ok) { redirectWithResult(res, "error"); return; }
      const resources = await resourcesResponse.json() as Array<{ id?: string; name?: string; url?: string }>;
      const resource = Array.isArray(resources) ? resources.find(item => typeof item.id === "string" && safeSiteUrl(item.url)) : undefined;
      const siteUrl = safeSiteUrl(resource?.url);
      if (!resource?.id || !siteUrl) { redirectWithResult(res, "error"); return; }
      await db.update(teamJiraConnections).set({ accessTokenCiphertext: encryptTeamJiraSecret(tokenData.access_token), refreshTokenCiphertext: encryptTeamJiraSecret(tokenData.refresh_token), accessTokenExpiresAt: new Date(Date.now() + Number(tokenData.expires_in) * 1000), cloudId: resource.id, siteName: (resource.name ?? new URL(siteUrl).hostname).slice(0, 255), siteUrl, scope: [...granted].join(" "), connectedById: userId })
        .where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.oauthStateJti, consumedJti)));
      await db.update(teamJiraConnections).set({ oauthStateJti: null })
        .where(and(eq(teamJiraConnections.teamId, teamId), eq(teamJiraConnections.oauthStateJti, consumedJti)));
      redirectWithResult(res, "connected");
    } catch {
      redirectWithResult(res, "error");
    }
  });
}
