import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categories, tasks } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({
  createCompletion: vi.fn(),
  getDb: vi.fn(),
  clientOptions: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = { completions: { create: mocks.createCompletion } };
    constructor(options: unknown) { mocks.clientOptions(options); }
  },
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));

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

function completion(content = "Tudo certo.", toolCalls: unknown[] = []) {
  return { choices: [{ message: { content, tool_calls: toolCalls } }] };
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
      timeout: 20_000,
      maxRetries: 1,
    }));
    const payload = mocks.createCompletion.mock.calls[0][0];
    expect(payload.model).toBe("gemini-3.8-flash");
    expect(payload.tool_choice).toBe("auto");
    expect(payload.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(["create_task", "update_task", "list_group_tasks", "create_group_task", "list_calendar_events"]);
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
    expect(mocks.createCompletion.mock.calls.map(([payload]) => payload.model)).toEqual(["gemini-3.8-flash", "gemini-2.5-flash"]);
    expect(warning).toHaveBeenCalledWith("[Gemini] Modelo principal indisponível; tentando o fallback Flash.", expect.objectContaining({ model: "gemini-2.5-flash", status: 404 }));
  });

  it("converte timeout de conexão em erro amigável sem registrar a exceção bruta", async () => {
    const secretMarker = "sk-test-timeout-never-log";
    const providerError = Object.assign(new Error(secretMarker), { name: "APIConnectionTimeoutError" });
    mocks.createCompletion.mockRejectedValueOnce(providerError);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(chatWithTaskAssistant(17, { message: "Olá" })).rejects.toMatchObject({ code: "GATEWAY_TIMEOUT", message: expect.stringContaining("demorou para responder") });
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secretMarker);
  });
});
