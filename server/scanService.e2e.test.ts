import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { scans, users } from "../drizzle/schema";
import { scanService } from "./scanService";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";

const mocks = vi.hoisted(() => ({
  objects: new Map<string, { name: string; metadata: { size: number; mimetype: string } }>(),
  remove: vi.fn(),
  upload: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: string, key: string) => {
    mocks.createClient(url, key);
    return { storage: {
      from: (bucket: string) => {
        mocks.from(bucket);
        return {
        createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/${encodeURIComponent(path)}`, path, token: "t" }, error: null }),
        upload: async (path: string, body: Buffer, options: { contentType: string }) => {
          mocks.upload(path, body, options);
          mocks.objects.set(path, { name: path.split("/").at(-1)!, metadata: { size: body.length, mimetype: options.contentType } });
          return { data: { path }, error: null };
        },
        list: async (folder: string) => ({ data: [...mocks.objects.values()].filter(o => o.name && [...mocks.objects.keys()].some(k => k.startsWith(folder) && k.endsWith(o.name))), error: null }),
        remove: async (paths: string[]) => {
          mocks.remove(paths);
          paths.forEach(path => mocks.objects.delete(path));
          return { data: [], error: null };
        },
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/download/${encodeURIComponent(path)}` }, error: null }),
        };
      },
    } };
  },
}));

describe("Scanner E2E com PGlite e Storage mockado", () => {
  let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
  let owner: number;
  let ownerSub: string;

  beforeAll(async () => {
    process.env.SUPABASE_URL = "https://storage.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
    db = await createPgliteTestDb();
  });
  beforeEach(async () => {
    mocks.objects.clear();
    mocks.remove.mockClear();
    mocks.upload.mockClear();
    mocks.createClient.mockClear();
    mocks.from.mockClear();
    await db.delete(scans);
    await db.delete(users);
    ownerSub = randomUUID();
    const [user] = await db.insert(users).values({ openId: ownerSub }).returning({ id: users.id });
    owner = user.id;
  });
  afterAll(async () => {
    await closeDbForTests().catch(() => undefined);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }, 30000);

  it("reserva upload assinado no caminho do subject do utilizador", async () => {
    const result = await scanService.create(owner, { name: "foto.jpg", mimeType: "image/jpeg", sizeBytes: 20 }, ownerSub);
    expect(result.signedUrl).toContain("storage.test");
    expect(result.path).toBe(`${ownerSub}/scans/${result.id}`);
    const [row] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(row).toMatchObject({ userId: owner, name: "foto.jpg", sizeBytes: 20 });
  });

  it("faz upload no backend com a identidade autenticada e devolve URL assinada", async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
    const result = await scanService.uploadFile(owner, ownerSub, { originalName: "C:\\tmp\\foto.jpg", title: "Minha digitalização", mimeType: "image/jpeg", buffer: bytes });
    expect(result).toMatchObject({ name: "Minha digitalização", mimeType: "image/jpeg", sizeBytes: bytes.length });
    expect(result.downloadUrl).toContain("storage.test/download/");
    const expectedPath = `${ownerSub}/scans/${result.id}`;
    expect(mocks.upload).toHaveBeenCalledWith(expectedPath, bytes, { contentType: "image/jpeg", upsert: false });
    expect(mocks.createClient).toHaveBeenCalledWith("https://storage.test", "test-only");
    expect(mocks.from).toHaveBeenCalledWith("notable-task-attachments");
    const [row] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(row).toMatchObject({ userId: owner, storagePath: expectedPath, name: "Minha digitalização", mimeType: "image/jpeg", sizeBytes: bytes.length });
  });

  it("usa um nome padrão não vazio quando o título enviado está vazio", async () => {
    const result = await scanService.uploadFile(owner, ownerSub, {
      originalName: "retificada.jpg", title: "   ", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
    });
    expect(result.name).toMatch(/^Scan_\d{4}-\d{2}-\d{2}$/);
    const [row] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(row.name).toBe(result.name);
  });

  it("rejeita MIME declarado que não corresponde à assinatura do ficheiro", async () => {
    await expect(scanService.uploadFile(owner, "b35b2410-d22f-48c9-9a0a-1d9a46686521", {
      originalName: "spoof.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image"),
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("rejeita ficheiro vazio antes de contactar o Storage", async () => {
    await expect(scanService.uploadFile(owner, ownerSub, {
      originalName: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0),
    })).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("confirma metadados reais e remove objeto e registo ao excluir", async () => {
    const result = await scanService.create(owner, { name: "foto.jpg", mimeType: "image/jpeg", sizeBytes: 20 }, ownerSub);
    const path = `${ownerSub}/scans/${result.id}`;
    mocks.objects.set(path, { name: result.id, metadata: { size: 20, mimetype: "image/jpeg" } });
    await expect(scanService.confirm(owner, result.id)).resolves.toEqual({ success: true });
    await expect(scanService.remove(owner, result.id)).resolves.toEqual({ success: true });
    expect(mocks.remove).toHaveBeenCalledWith([path]);
    expect(await db.select().from(scans)).toEqual([]);
  });

  it("remove upload inconsistente e a respetiva reserva", async () => {
    const result = await scanService.create(owner, { name: "foto.jpg", mimeType: "image/jpeg", sizeBytes: 20 }, ownerSub);
    const path = `${ownerSub}/scans/${result.id}`;
    mocks.objects.set(path, { name: result.id, metadata: { size: 19, mimetype: "image/jpeg" } });
    await expect(scanService.confirm(owner, result.id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.select().from(scans)).toEqual([]);
  });

  it("persiste OCR e impede escrita por outro utilizador", async () => {
    const result = await scanService.create(owner, { name: "nota.jpg", mimeType: "image/jpeg", sizeBytes: 20 }, ownerSub);
    await expect(scanService.saveOcrText(owner, result.id, "texto reconhecido")).resolves.toEqual({ success: true });
    const [saved] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(saved.ocrText).toBe("texto reconhecido");
    await expect(scanService.saveOcrText(owner + 1000, result.id, "indevido")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("renomeia a digitalização apenas dentro do âmbito do seu proprietário", async () => {
    const result = await scanService.create(owner, { name: "antes.jpg", mimeType: "image/jpeg", sizeBytes: 20 }, ownerSub);
    await expect(scanService.rename(owner, result.id, "depois.jpg")).resolves.toEqual({ success: true });
    const [saved] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(saved.name).toBe("depois.jpg");
    await expect(scanService.rename(owner + 1000, result.id, "alheio.jpg")).resolves.toEqual({ success: true });
    const [unchanged] = await db.select().from(scans).where(eq(scans.id, result.id));
    expect(unchanged.name).toBe("depois.jpg");
  });
});
