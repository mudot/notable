import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categories, tasks } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({
  createCompletion: vi.fn(),
  getDb: vi.fn(),
  clientOptions: vi.fn(),
  listTeamTasks: vi.fn(),
  createTeamTask: vi.fn(),
  listExternalGoogleCalendarEvents: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = { completions: { create: mocks.createCompletion } };
    constructor(options: unknown) { mocks.clientOptions(options); }
  },
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./teamTaskService", () => ({ listTeamTasks: mocks.listTeamTasks, createTeamTask: mocks.createTeamTask }));
vi.mock("./googleCalendarService", () => ({ listExternalGoogleCalendarEvents: mocks.listExternalGoogleCalendarEvents }));

import { chatWithTaskAssistant } from "./aiAssistant";

function makeDb(taskRows: Array<Record<string, unknown>> = [], categoryRows: Array<Record<string, unknown>> = []) {
  const insertValues = vi.fn(() => ({ returning: async () => [{ id: 83 }] }));
  const updateWhere = vi.fn().mockResolvedValue([]);
  const db = {
    select: vi.fn(() => ({
      from: (table: unknown) => ({
        innerJoin: () => ({ where: () => ({ limit: async () => [] }) }),
        where: () => ({
          orderBy: () => table === tasks
            ? { limit: async () => taskRows }
            : Promise.resolve(categoryRows),
        }),
      }),
    })),
    insert: vi.fn(() => ({ values: insertValues })),
    update: vi.fn(() => ({ set: () => ({ where: updateWhere }) })),
  };
  return { db: db as never, insertValues, updateWhere };
}

function completion(content = "Tudo certo.", toolCalls: unknown[] = [], finishReason = "stop") {
  return { choices: [{ message: { role: "assistant", content, tool_calls: toolCalls }, finish_reason: finishReason }] };
}

const createToolCall = (args: Record<string, unknown>) => ({
  id: "call-create-1",
  type: "function",
  function: { name: "create_task", arguments: JSON.stringify(args) },
});

describe("assistente de tarefas via Gemini", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GEMINI_API_KEY", "test-only-not-a-real-key");
    const { db } = makeDb();
    mocks.getDb.mockResolvedValue(db);
    mocks.createCompletion.mockResolvedValue(completion());
    mocks.listTeamTasks.mockResolvedValue([]);
    mocks.createTeamTask.mockResolvedValue({ id: 91 });
    mocks.listExternalGoogleCalendarEvents.mockResolvedValue({ events: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("usa Gemini Flash pelo endpoint OpenAI-compatible e preserva tools e mensagens PT-BR", async () => {
    const result = await chatWithTaskAssistant(17, { message: "O que tenho para fazer hoje?" });
    expect(result).toEqual({ reply: "Tudo certo.", actions: [] });
    expect(mocks.clientOptions).toHaveBeenCalledWith(expect.objectContaining({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey: "test-only-not-a-real-key",
      timeout: 120_000,
      maxRetries: 0,
    }));
    const payload = mocks.createCompletion.mock.calls[0][0];
    expect(payload.model).toBe("gemini-3.8-flash");
    expect(payload.tool_choice).toBe("auto");
    expect(payload.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(["create_task", "update_task", "list_group_tasks", "create_group_task", "list_calendar_events", "list_spreadsheets", "create_spreadsheet", "list_financial_transactions", "create_financial_transaction"]);
    expect(payload.messages[0]).toMatchObject({ role: "system", content: expect.stringContaining("Responda sempre em português brasileiro") });
  });

  it("não executa uma tool de criação quando a mensagem não pede ação explicitamente", async () => {
    const { db, insertValues } = makeDb();
    mocks.getDb.mockResolvedValue(db);
    mocks.createCompletion.mockResolvedValueOnce(completion("Posso ajudar.", [createToolCall({ title: "Ligar", description: null, dueAt: null, priority: "medium", categoryId: null })]));
    const result = await chatWithTaskAssistant(17, { message: "O que devo fazer hoje?" });
    expect(insertValues).not.toHaveBeenCalled();
    expect(result.actions).toEqual([]);
    expect(result.reply).toContain("Não fiz alterações");
  });

  it("executa criação válida somente após pedido explícito e mantém o formato de retorno", async () => {
    const { db, insertValues } = makeDb();
    mocks.getDb.mockResolvedValue(db);
    mocks.createCompletion.mockResolvedValueOnce(completion("Vou criar.", [createToolCall({ title: "Ligar para Ana", description: null, dueAt: null, priority: "high", categoryId: null })]));
    const result = await chatWithTaskAssistant(17, { message: "Crie uma tarefa para ligar para Ana" });
    expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({ userId: 17, title: "Ligar para Ana", priority: "high", status: "todo" }));
    expect(result).toEqual({ reply: "Tudo certo.\n\nTarefa criada: “Ligar para Ana” (ID 83).", actions: ["Tarefa criada: “Ligar para Ana” (ID 83)."] });
  });

  it("retorna erro claro sem criar cliente quando GEMINI_API_KEY não está configurada", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "O assistente de IA não está configurado neste ambiente.",
    });
    expect(mocks.clientOptions).not.toHaveBeenCalled();
    expect(mocks.createCompletion).not.toHaveBeenCalled();
  });

  it.each([
    [401, "PRECONDITION_FAILED", "credencial inválida"],
    [403, "PRECONDITION_FAILED", "credencial inválida"],
    [429, "TOO_MANY_REQUESTS", "muitas solicitações"],
    [504, "GATEWAY_TIMEOUT", "demorou para responder"],
  ] as const)("converte HTTP %s em mensagem PT-BR segura", async (status, code, messagePart) => {
    const secretMarker = "sk-test-never-log-this";
    const providerError = Object.assign(new Error(`raw provider detail ${secretMarker}`), { status });
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({ code, message: expect.stringContaining(messagePart) });
    expect(diagnostic).toHaveBeenCalledWith("[Gemini] Erro na chamada:", expect.objectContaining({ status, message: expect.stringContaining("raw provider detail [REDACTED]") }));
    if (status === 429) {
      expect(mocks.createCompletion).toHaveBeenCalledTimes(1);
    }
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secretMarker);
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain("test-only-not-a-real-key");
  });

  it("tenta o modelo Flash alternativo quando o modelo principal não está disponível", async () => {
    mocks.createCompletion.mockRejectedValueOnce(Object.assign(new Error("model gemini-3.8-flash not found"), { status: 404 }));
    mocks.createCompletion.mockResolvedValueOnce(completion("Fallback funcionando."));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await chatWithTaskAssistant(17, { message: "Olá" });
    expect(result.reply).toBe("Fallback funcionando.");
    expect(mocks.createCompletion.mock.calls.map(([payload]) => payload.model)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    expect(warning).toHaveBeenCalledWith("[Gemini] Modelo principal indisponível; tentando o fallback Flash.", expect.objectContaining({ model: "gemini-3.5-flash-lite", status: 404 }));
  });

  it.each([
    ["HTTP 503", Object.assign(new Error("This model is currently experiencing high demand"), { status: 503 })],
    ["UNAVAILABLE", Object.assign(new Error("Service temporarily unavailable"), { response: { status: 500, data: { error: { status: "UNAVAILABLE", message: "Service temporarily unavailable" } } } })],
  ])("usa o modelo Flash alternativo quando o principal devolve %s", async (_label, providerError) => {
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    mocks.createCompletion.mockResolvedValueOnce(completion("Resposta do modelo alternativo."));

    const result = await chatWithTaskAssistant(17, { message: "Olá" });

    expect(result.reply).toBe("Resposta do modelo alternativo.");
    expect(mocks.createCompletion.mock.calls.map(([payload]) => payload.model)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
  });

  it("converte timeout de conexão em erro amigável sem registrar a exceção bruta", async () => {
    const providerError = new Error("Request timed out.");
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({ code: "GATEWAY_TIMEOUT", message: expect.stringContaining("demorou para responder") });
    expect(mocks.createCompletion).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(diagnostic.mock.calls)).toContain("Request timed out.");
  });

  it("regista código e mensagem de falha de rede sem expor a chave", async () => {
    const providerError = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
    });
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(diagnostic).toHaveBeenCalledWith("[Gemini] Erro na chamada:", expect.objectContaining({
      status: undefined,
      code: "ECONNRESET",
      message: "fetch failed",
      details: expect.stringContaining("socket hang up"),
    }));
  });

  it("executa tool_calls mesmo com finish_reason stop e preserva thought_signature no histórico", async () => {
    const thoughtSignature = "opaque-gemini-thought-signature";
    const calendarCall = {
      id: "call-calendar-1",
      type: "function",
      extra_content: { google: { thought_signature: thoughtSignature } },
      function: { name: "list_calendar_events", arguments: "{}" },
    };
    mocks.createCompletion.mockResolvedValueOnce(completion("", [calendarCall], "stop"));
    mocks.createCompletion.mockResolvedValueOnce(completion("Não há eventos futuros."));

    const result = await chatWithTaskAssistant(17, { message: "Quais são meus próximos eventos?" });

    expect(mocks.listExternalGoogleCalendarEvents).toHaveBeenCalledWith(17);
    expect(result.reply).toBe("Não há eventos futuros.");
    const secondRequestMessages = mocks.createCompletion.mock.calls[1][0].messages;
    const assistantToolMessage = secondRequestMessages.find((message: { role: string; tool_calls?: unknown[] }) => message.role === "assistant" && message.tool_calls);
    expect(assistantToolMessage.tool_calls[0].extra_content.google.thought_signature).toBe(thoughtSignature);
  });

  it("limita a cinco execuções de ferramentas e solicita uma resposta final sem tools", async () => {
    for (let index = 0; index < 5; index += 1) {
      mocks.createCompletion.mockResolvedValueOnce(completion("", [{
        id: `call-calendar-${index}`,
        type: "function",
        function: { name: "list_calendar_events", arguments: "{}" },
      }], "stop"));
    }
    mocks.createCompletion.mockResolvedValueOnce(completion("Resumo final dos eventos."));

    const result = await chatWithTaskAssistant(17, { message: "Quais são meus próximos eventos?" });

    expect(mocks.listExternalGoogleCalendarEvents).toHaveBeenCalledTimes(5);
    expect(mocks.createCompletion).toHaveBeenCalledTimes(6);
    const finalRequest = mocks.createCompletion.mock.calls[5][0];
    expect(finalRequest.tool_choice).toBe("none");
    expect(finalRequest.tools).toBeUndefined();
    expect(result.reply).toBe("Resumo final dos eventos.");
  });

  it.each([400, 500])("registra detalhes sanitizados do provedor para HTTP %s e retorna erro amigável", async status => {
    const secret = "AIzaSyDUMMYSECRETREDACTIONVALUE123456";
    const providerError = Object.assign(new Error("Bad Request"), {
      status,
      response: { status, data: { error: { code: status, message: "Function call is missing a thought_signature." }, api_key: secret } },
    });
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: "Não consegui falar com o assistente agora. Tente novamente em instantes.",
    });
    expect(diagnostic).toHaveBeenCalledWith("[Gemini] Erro na chamada:", expect.objectContaining({
      status,
      message: "Function call is missing a thought_signature.",
      details: expect.stringContaining("Function call is missing a thought_signature."),
    }));
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret);
  });
});
