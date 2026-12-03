import { describe, expect, it } from "vitest";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ACCOUNT_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_BYTES,
  buildAttachmentStoragePath,
  isAllowedAttachmentMimeType,
  remainingQuotaBytes,
  validateAttachmentMetadata,
} from "./taskAttachments";

describe("task attachments: validação e limites", () => {
  it("permite exatamente os cinco MIME types previstos e recusa tipos não permitidos", () => {
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toEqual(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]);
    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) expect(isAllowedAttachmentMimeType(mimeType)).toBe(true);
    expect(isAllowedAttachmentMimeType("image/svg+xml")).toBe(false);
    expect(isAllowedAttachmentMimeType("application/zip")).toBe(false);
  });

  it("aceita limite de 10 MiB inclusive e recusa tamanho acima dele", () => {
    expect(validateAttachmentMetadata({ originalName: "foto.JPG", mimeType: "image/jpeg", sizeBytes: MAX_ATTACHMENT_BYTES }).sizeBytes).toBe(MAX_ATTACHMENT_BYTES);
    expect(() => validateAttachmentMetadata({ originalName: "grande.pdf", mimeType: "application/pdf", sizeBytes: MAX_ATTACHMENT_BYTES + 1 }))
      .toThrowError(expect.objectContaining({ code: "PAYLOAD_TOO_LARGE" }));
  });

  it("recusa arquivo vazio, MIME proibido e nome vazio com mensagens claras", () => {
    expect(() => validateAttachmentMetadata({ originalName: "arquivo.svg", mimeType: "image/svg+xml", sizeBytes: 20 }))
      .toThrowError(expect.objectContaining({ message: expect.stringContaining("Tipo de arquivo não permitido") }));
    expect(() => validateAttachmentMetadata({ originalName: "a.pdf", mimeType: "application/pdf", sizeBytes: 0 }))
      .toThrowError(expect.objectContaining({ message: expect.stringContaining("tamanho válido") }));
    expect(() => validateAttachmentMetadata({ originalName: "../", mimeType: "application/pdf", sizeBytes: 1 }))
      .toThrowError(expect.objectContaining({ message: expect.stringContaining("nome de arquivo válido") }));
  });

  it("normaliza MIME e remove caminho e controles do nome original", () => {
    expect(validateAttachmentMetadata({ originalName: "C:\\fakepath\\foto.jpg\n", mimeType: "IMAGE/JPEG", sizeBytes: 32 }))
      .toEqual({ originalName: "foto.jpg", mimeType: "image/jpeg", sizeBytes: 32 });
  });

  it("calcula quota por conta e mantém path único e determinístico para a reserva", () => {
    expect(remainingQuotaBytes(0)).toBe(MAX_ACCOUNT_ATTACHMENT_BYTES);
    expect(remainingQuotaBytes(25 * 1024 * 1024)).toBe(75 * 1024 * 1024);
    expect(remainingQuotaBytes(MAX_ACCOUNT_ATTACHMENT_BYTES + 1)).toBe(0);
    const pathA = buildAttachmentStoragePath(7, 44, "uuid-a");
    expect(pathA).toBe("users/7/tasks/44/uuid-a");
    expect(buildAttachmentStoragePath(7, 44, "uuid-a")).toBe(pathA);
    expect(buildAttachmentStoragePath(7, 44, "uuid-b")).not.toBe(pathA);
    expect(pathA).not.toContain("../");
  });
});
