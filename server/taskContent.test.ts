import { describe, expect, it } from "vitest";
import { legacyDescriptionDocument, validateTaskContentJson } from "./taskContent";

describe("task content JSON", () => {
  it("converts legacy plain descriptions into paragraph documents", () => {
    expect(legacyDescriptionDocument("linha 1\nlinha 2")).toEqual({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "linha 1" }] }, { type: "paragraph", content: [{ type: "text", text: "linha 2" }] }] });
  });
  it("keeps safe content while stripping temporary image URLs", () => {
    expect(validateTaskContentJson({ type: "doc", content: [{ type: "image", attrs: { src: "blob:temporary", alt: "foto" } }] })).toEqual({ type: "doc", content: [{ type: "image", attrs: { src: "", alt: "foto", title: null } }] });
  });
  it("rejects remote or forged YouTube URLs and unknown node types", () => {
    expect(() => validateTaskContentJson({ type: "doc", content: [{ type: "youtube", attrs: { src: "https://youtube.com/watch?v=abcdefghijk" } }] })).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => validateTaskContentJson({ type: "doc", content: [{ type: "script" }] })).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });
});
