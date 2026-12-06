import { describe, expect, it, vi } from "vitest";
import {
  buildGoogleAuthorizationUrl, createOAuthState, createTaskEventMapping, createTaskEventSnapshot,
  createTaskIcs, encryptGoogleToken, decryptGoogleToken, escapeIcsText,
  exchangeGoogleAuthorizationCode, refreshGoogleAccessToken, withGoogleTokenRefresh, GoogleCalendarError,
  GOOGLE_CALENDAR_SCOPES,
} from "./googleCalendar";
import { equalOAuthState, getGoogleCalendarRedirectUri } from "./googleCalendarOAuth";
import express from "express";
import { registerGoogleCalendarOAuthRoutes } from "./googleCalendarOAuth";
import { getCalendarConnectionStatus } from "./googleCalendarService";
import { ENV } from "./_core/env";

const task = (id = 42, userId = 7, dueAt: Date | null = new Date("2026-12-04T14:00:00.000Z")) => ({
  id, userId, title: "Ligar, para João; amanhã", description: "Confirmar\nhorário", dueAt,
});
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("Google Calendar ICS", () => {
  it("emite envelope VCALENDAR/VEVENT válido com CRLF", () => {
    const ics = createTaskIcs(task());
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VEVENT\r\n");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
  });
  it("usa UID estável por taskId entre gerações", () => {
    expect(createTaskIcs(task(42))).toContain("UID:task-42@notable-tasks\r\n");
    expect(createTaskIcs(task(42))).toContain("UID:task-42@notable-tasks\r\n");
  });
  it("inclui DTSTART, DTEND com 30 min, SUMMARY e DESCRIPTION escapados", () => {
    const ics = createTaskIcs(task());
    expect(ics).toContain("DTSTART:20261204T140000Z\r\n");
    expect(ics).toContain("DTEND:20261204T143000Z\r\n");
    expect(ics).toContain("SUMMARY:Ligar\\, para João\\; amanhã\r\n");
    expect(ics).toContain("DESCRIPTION:Confirmar\\nhorário\r\n");
  });
  it("recusa tarefa sem data com mensagem clara", () => {
    expect(() => createTaskIcs(task(2, 7, null))).toThrow("Adicione uma data e hora");
  });
  it("escapa barra invertida, nova linha, vírgula e ponto e vírgula conforme RFC 5545", () => {
    expect(escapeIcsText("a\\b,c;d\ne")).toBe("a\\\\b\\,c\\;d\\ne");
  });
});

describe("OAuth Google", () => {
  it("gera state aleatório suficientemente longo", () => {
    const a = createOAuthState();
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(createOAuthState()).not.toBe(a);
  });
  it("gera URL OAuth com os escopos de eventos e leitura e state", () => {
    const url = new URL(buildGoogleAuthorizationUrl({ state: "s1", redirectUri: "https://app.test/cb", clientId: "client" }));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(GOOGLE_CALENDAR_SCOPES.join(" "));
    expect(url.searchParams.get("state")).toBe("s1");
    expect(url.searchParams.get("access_type")).toBe("offline");
  });
  it("usa GOOGLE_CLIENT_ID e GOOGLE_REDIRECT_URI do Render ao montar a URL de autorização", () => {
    const keys = ["GOOGLE_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_REDIRECT_URI", "GOOGLE_CALENDAR_REDIRECT_URI"];
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
      process.env.GOOGLE_CLIENT_ID = "render-client-id";
      process.env.GOOGLE_CALENDAR_CLIENT_ID = "legacy-client-id";
      process.env.GOOGLE_REDIRECT_URI = "https://notable-tasks.onrender.com/api/auth/google/callback";
      process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://legacy.example/callback";
      const url = new URL(buildGoogleAuthorizationUrl({ state: "state-test", redirectUri: getGoogleCalendarRedirectUri({} as never), clientId: ENV.googleCalendarClientId }));
      expect(url.searchParams.get("client_id")).toBe("render-client-id");
      expect(url.searchParams.get("redirect_uri")).toBe("https://notable-tasks.onrender.com/api/auth/google/callback");
    } finally {
      for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });
  it("aceita state correspondente e rejeita ausente ou diferente", () => {
    expect(equalOAuthState("abc", "abc")).toBe(true);
    expect(equalOAuthState("abc", "abd")).toBe(false);
    expect(equalOAuthState("abc", undefined)).toBe(false);
  });
  it("troca code por tokens usando fetch mockado", async () => {
    const fetchImpl = vi.fn(async () => ok({ access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: "scope" }));
    const tokens = await exchangeGoogleAuthorizationCode({ code: "code", redirectUri: "https://app.test/cb", clientId: "id", clientSecret: "secret", fetchImpl: fetchImpl as typeof fetch });
    expect(tokens).toMatchObject({ accessToken: "access", refreshToken: "refresh", expiresIn: 3600 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("usa grant refresh_token e troca credencial com fetch mockado", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => ok({ access_token: "new", expires_in: 1800 }));
    const result = await refreshGoogleAccessToken({ refreshToken: "refresh", clientId: "id", clientSecret: "secret", fetchImpl: fetchImpl as typeof fetch });
    expect(result.accessToken).toBe("new");
    expect(String(fetchImpl.mock.calls[0]?.[1]?.body)).toContain("grant_type=refresh_token");
  });
  it("converte falha invalid_grant em erro de token legível", async () => {
    await expect(exchangeGoogleAuthorizationCode({ code: "bad", redirectUri: "x", clientId: "i", clientSecret: "s", fetchImpl: (async () => ok({ error: "invalid_grant" }, 400)) as typeof fetch })).rejects.toMatchObject({ code: "TOKEN_EXPIRED", message: expect.stringContaining("Conecte o calendário novamente") });
  });
  it("cifra e decifra refresh token sem armazenar texto puro", () => {
    const encrypted = encryptGoogleToken("refresh-secret", "test-key");
    expect(encrypted).not.toContain("refresh-secret");
    expect(decryptGoogleToken(encrypted, "test-key")).toBe("refresh-secret");
  });
});

describe("Mapeamento tarefa-evento", () => {
  it("cria snapshot com usuário e tarefa e horário final padrão de 30 minutos", () => {
    const snapshot = createTaskEventSnapshot(task());
    expect(snapshot).toMatchObject({ userId: 7, taskId: 42, title: "Ligar, para João; amanhã" });
    expect(snapshot.endAt.getTime() - snapshot.startAt.getTime()).toBe(30 * 60_000);
  });
  it("persiste conceitualmente eventId vinculado ao userId e taskId", () => {
    expect(createTaskEventMapping({ ...createTaskEventSnapshot(task()), eventId: "evt-1" })).toMatchObject({ userId: 7, taskId: 42, eventId: "evt-1" });
  });
  it("atualiza snapshot do mesmo par usuário/tarefa sem mudar identidade", () => {
    const before = createTaskEventMapping({ ...createTaskEventSnapshot(task()), eventId: "evt-1" });
    const after = createTaskEventMapping({ ...createTaskEventSnapshot({ ...task(), title: "Título atualizado", dueAt: new Date("2026-12-05T10:00:00Z") }), eventId: before.eventId });
    expect(after).toMatchObject({ userId: before.userId, taskId: before.taskId, eventId: before.eventId, syncedTitle: "Título atualizado" });
    expect(after.syncedStartAt.getTime()).not.toBe(before.syncedStartAt.getTime());
  });
  it("mantém mapeamentos isolados por combinação de usuário e tarefa", () => {
    const rows = [task(42, 7), task(42, 8)].map((t, i) => createTaskEventMapping({ ...createTaskEventSnapshot(t), eventId: `evt-${i}` }));
    const visibleToA = rows.filter(row => row.userId === 7);
    expect(visibleToA).toHaveLength(1);
    expect(visibleToA[0]?.eventId).toBe("evt-0");
    expect(visibleToA[0]?.eventId).not.toBe("evt-1");
  });
  it("não cria snapshot de evento para tarefa sem vencimento", () => {
    expect(() => createTaskEventSnapshot(task(5, 7, null))).toThrow(GoogleCalendarError);
  });
});

describe("Erros e refresh de token", () => {
  it("renova automaticamente após 401 e repete com novo token", async () => {
    const seen: string[] = [];
    const result = await withGoogleTokenRefresh({ accessToken: "old", refresh: async () => ({ accessToken: "new", expiresIn: 3600 }), request: async token => { seen.push(token); return token === "old" ? new Response(null, { status: 401 }) : ok({}); } });
    expect(seen).toEqual(["old", "new"]);
    expect(result.accessToken).toBe("new");
  });
  it("retorna erro PT-BR claro se refresh falhar, sem expor stack remota", async () => {
    await expect(withGoogleTokenRefresh({ accessToken: "expired", refresh: async () => { throw new Error("sensitive upstream stack"); }, request: async () => new Response(null, { status: 401 }) })).rejects.toMatchObject({ code: "TOKEN_EXPIRED", message: expect.stringContaining("Reconecte") });
  });
  it("mapeia 403 como falta de permissão e orienta reconectar", async () => {
    await expect(withGoogleTokenRefresh({ accessToken: "token", refresh: async () => ({ accessToken: "new", expiresIn: 10 }), request: async () => new Response(null, { status: 403 }) })).rejects.toMatchObject({ code: "PERMISSION", message: expect.stringContaining("Reconecte o calendário") });
  });
  it("falha se o token renovado continua recebendo 401", async () => {
    await expect(withGoogleTokenRefresh({ accessToken: "old", refresh: async () => ({ accessToken: "new", expiresIn: 10 }), request: async () => new Response(null, { status: 401 }) })).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
  });
});
