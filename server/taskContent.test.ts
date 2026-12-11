import { describe, expect, it } from "vitest";
import { legacyDescriptionDocument, validateTaskContentJson } from "./taskContent";

describe("task content JSON", () => {
  it("converts legacy plain descriptions into paragraph documents", () => {
    expect(legacyDescriptionDocument("linha 1\nlinha 2")).toEqual({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "linha 1" }] }, { type: "paragraph", content: [{ type: "text", text: "linha 2" }] }] });
  });
  it("keeps safe content while stripping temporary image URLs", () => {
    expect(validateTaskContentJson({ type: "doc", content: [{ type: "image", attrs: { src: "blob:temporary", alt: "foto" } }] })).toEqual({ type: "doc", content: [{ type: "image", attrs: { src: "", alt: "foto", title: null } }] });
  });
  it("preserves validated spreadsheet and user mention nodes", () => {
    expect(validateTaskContentJson({ type: "doc", content: [{ type: "paragraph", content: [
      { type: "spreadsheetMention", attrs: { spreadsheetId: 12, name: "Orçamento" } },
      { type: "userMention", attrs: { userId: 7, name: "Alex", email: "alex@example.test" } },
    ] }] })).toEqual({ type: "doc", content: [{ type: "paragraph", content: [
      { type: "spreadsheetMention", attrs: { spreadsheetId: 12, name: "Orçamento" } },
      { type: "userMention", attrs: { userId: 7, name: "Alex", email: "alex@example.test" } },
    ] }] });
  });
  it("rejects malformed person mentions", () => {
    expect(() => validateTaskContentJson({ type: "doc", content: [{ type: "userMention", attrs: { userId: 0, name: "Alex", email: "alex@example.test" } }] })).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });
  it("rejects remote or forged YouTube URLs and unknown node types", () => {
    expect(() => validateTaskContentJson({ type: "doc", content: [{ type: "youtube", attrs: { src: "https://youtube.com/watch?v=abcdefghijk" } }] })).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => validateTaskContentJson({ type: "doc", content: [{ type: "script" }] })).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });
});
