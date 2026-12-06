import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import type { User } from "../drizzle/schema";
import { registerScannerUploadRoute } from "./scanUploadRoute";

const mocks = vi.hoisted(() => ({ authenticateRequest: vi.fn(), uploadFile: vi.fn() }));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: mocks.authenticateRequest } }));
vi.mock("./scanService", () => ({
  scanService: { uploadFile: mocks.uploadFile },
  MAX_SCAN_BYTES: 25 * 1024 * 1024,
}));

const subject = "b35b2410-d22f-48c9-9a0a-1d9a46686521";
const user = { id: 32, openId: subject } as User;
let server: Server;
let origin: string;

beforeAll(async () => {
  const app = express();
  registerScannerUploadRoute(app);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  origin = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "server-anon-key-test-only");
  mocks.authenticateRequest.mockResolvedValue(user);
  mocks.uploadFile.mockResolvedValue({ id: "scan-id", name: "photo.jpg", downloadUrl: "https://signed.example/file" });
});

describe("POST /api/scans/upload", () => {
  it("authenticates before parsing/uploading and scopes the service call to the verified subject", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const form = new FormData();
    form.append("title", "  Relatório de despesas  ");
    form.append("file", new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x01])], { type: "image/jpeg" }), "photo.jpg");
    const response = await fetch(`${origin}/api/scans/upload`, {
      method: "POST",
      headers: { Authorization: "Bearer es256-access-token" },
      body: form,
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: "scan-id", downloadUrl: "https://signed.example/file" });
    expect(mocks.authenticateRequest).toHaveBeenCalledOnce();
    expect(mocks.authenticateRequest).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({ authorization: "Bearer es256-access-token" }),
    }));
    expect(mocks.uploadFile).toHaveBeenCalledWith(32, subject, expect.objectContaining({
      originalName: "photo.jpg", title: "  Relatório de despesas  ", mimeType: "image/jpeg", buffer: expect.any(Buffer),
    }));
    expect(log).toHaveBeenCalledWith("[scanner-upload-auth] Authorization header", { present: true, bearer: true });
    expect(JSON.stringify(log.mock.calls)).not.toContain("es256-access-token");
    log.mockRestore();
  });

  it("rejects unauthenticated uploads before invoking storage", async () => {
    mocks.authenticateRequest.mockRejectedValue(new Error("invalid bearer"));
    const form = new FormData();
    form.append("file", new Blob(["payload"], { type: "image/jpeg" }), "photo.jpg");
    const response = await fetch(`${origin}/api/scans/upload`, { method: "POST", body: form });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("Access token Supabase ausente, inválido ou expirado") });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("reports a server configuration error rather than a session error when Auth keys are missing", async () => {
    vi.stubEnv("SUPABASE_ANON_KEY", "");
    const response = await fetch(`${origin}/api/scans/upload`, {
      method: "POST",
      headers: { Authorization: "Bearer some-token" },
      body: new FormData(),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("não está configurada no servidor") });
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });

  it("rejects requests without an image", async () => {
    const response = await fetch(`${origin}/api/scans/upload`, {
      method: "POST",
      headers: { Authorization: "Bearer access-token" },
      body: new FormData(),
    });
    expect(response.status).toBe(400);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });
});
