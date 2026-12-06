import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const GOOGLE_CALENDAR_READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
export const GOOGLE_CALENDAR_SCOPES = [GOOGLE_CALENDAR_SCOPE, GOOGLE_CALENDAR_READONLY_SCOPE] as const;
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export type GoogleTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope: string;
};

export type CalendarTask = {
  id: number;
  userId: number;
  title: string;
  description: string | null;
  dueAt: Date | null;
};

export type TaskEventSnapshot = {
  userId: number;
  taskId: number;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
};

export class GoogleCalendarError extends Error {
  constructor(message: string, readonly code: "NOT_CONFIGURED" | "TOKEN_EXPIRED" | "PERMISSION" | "REMOTE" = "REMOTE") {
    super(message);
    this.name = "GoogleCalendarError";
  }
}

export function buildGoogleAuthorizationUrl(input: {
  state: string;
  redirectUri: string;
  clientId: string;
}) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state: input.state,
  }).toString();
  return url.toString();
}

async function postTokenForm(params: URLSearchParams, fetchImpl: typeof fetch): Promise<GoogleTokens> {
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof result.access_token !== "string") {
    const message = result.error === "invalid_grant"
      ? "A autorização do Google expirou ou foi revogada. Conecte o calendário novamente."
      : "Não foi possível autorizar o Google Calendar. Confira as credenciais e tente novamente.";
    throw new GoogleCalendarError(message, result.error === "invalid_grant" ? "TOKEN_EXPIRED" : "REMOTE");
  }
  return {
    accessToken: result.access_token,
    refreshToken: typeof result.refresh_token === "string" ? result.refresh_token : undefined,
    expiresIn: typeof result.expires_in === "number" ? result.expires_in : 3600,
    scope: typeof result.scope === "string" ? result.scope : "",
  };
}

export function exchangeGoogleAuthorizationCode(input: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}) {
  const params = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
  });
  return postTokenForm(params, input.fetchImpl ?? fetch);
}

export function refreshGoogleAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}) {
  const params = new URLSearchParams({
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: "refresh_token",
  });
  return postTokenForm(params, input.fetchImpl ?? fetch);
}

export function getCalendarCryptoKey(secret = process.env.MANUS_JWT_SECRET ?? "") {
  if (!secret) throw new GoogleCalendarError("A chave de sessão do aplicativo não está configurada; não é possível proteger os tokens do calendário.", "NOT_CONFIGURED");
  return createHash("sha256").update(`notable-tasks/google-calendar-token/v1:${secret}`).digest();
}

export function encryptGoogleToken(token: string, secret?: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getCalendarCryptoKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptGoogleToken(value: string, secret?: string) {
  const [version, ivValue, tagValue, ciphertextValue] = value.split(":");
  if (version !== "v1" || !ivValue || !tagValue || !ciphertextValue) {
    throw new GoogleCalendarError("O token salvo do Google está inválido. Desconecte e conecte o calendário novamente.", "TOKEN_EXPIRED");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", getCalendarCryptoKey(secret), Buffer.from(ivValue, "base64url"));
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextValue, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new GoogleCalendarError("Não foi possível descriptografar o token do Google. Conecte o calendário novamente.", "TOKEN_EXPIRED");
  }
}

export function createOAuthState() {
  return randomBytes(32).toString("base64url");
}

export function createTaskEventSnapshot(task: CalendarTask): TaskEventSnapshot {
  if (!task.dueAt || !Number.isFinite(task.dueAt.getTime())) {
    throw new GoogleCalendarError("Adicione uma data e hora à tarefa antes de enviá-la ao calendário.", "REMOTE");
  }
  const startAt = new Date(task.dueAt);
  return {
    userId: task.userId,
    taskId: task.id,
    title: task.title,
    description: task.description,
    startAt,
    endAt: new Date(startAt.getTime() + 30 * 60_000),
  };
}

export function createTaskEventMapping(input: TaskEventSnapshot & { eventId: string }) {
  return {
    userId: input.userId,
    taskId: input.taskId,
    eventId: input.eventId,
    syncedTitle: input.title,
    syncedDescription: input.description,
    syncedStartAt: input.startAt,
    syncedEndAt: input.endAt,
  };
}

export function escapeIcsText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function toIcsUtc(value: Date) {
  return value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function createTaskIcs(task: CalendarTask) {
  const event = createTaskEventSnapshot(task);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Notable Tasks//Task Calendar//PT-BR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:task-${task.id}@notable-tasks`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(event.startAt)}`,
    `DTEND:${toIcsUtc(event.endAt)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    ...(event.description ? [`DESCRIPTION:${escapeIcsText(event.description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  return lines.join("\r\n");
}

export async function withGoogleTokenRefresh<T>(input: {
  accessToken: string;
  refresh: () => Promise<{ accessToken: string; expiresIn: number }>;
  request: (accessToken: string) => Promise<Response>;
  onRefresh?: (token: { accessToken: string; expiresIn: number }) => Promise<void> | void;
  acceptedStatuses?: number[];
}) {
  let token = input.accessToken;
  let response = await input.request(token);
  if (response.status === 401) {
    let refreshed: { accessToken: string; expiresIn: number };
    try {
      refreshed = await input.refresh();
    } catch {
      throw new GoogleCalendarError("A sessão do Google expirou. Reconecte o Google Calendar nas configurações.", "TOKEN_EXPIRED");
    }
    token = refreshed.accessToken;
    await input.onRefresh?.(refreshed);
    response = await input.request(token);
  }
  if (response.status === 401) {
    throw new GoogleCalendarError("O Google recusou o token atualizado. Reconecte o Google Calendar.", "TOKEN_EXPIRED");
  }
  if (response.status === 403) {
    throw new GoogleCalendarError("O Google não concedeu permissão para alterar eventos. Reconecte o calendário e aceite o acesso aos eventos.", "PERMISSION");
  }
  if (!response.ok && !input.acceptedStatuses?.includes(response.status)) {
    throw new GoogleCalendarError("O Google Calendar não concluiu a operação. Tente novamente.", "REMOTE");
  }
  return { response, accessToken: token };
}
