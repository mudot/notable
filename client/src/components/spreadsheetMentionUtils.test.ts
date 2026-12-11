import { describe, expect, it } from "vitest";
import {
  findSpreadsheetMentionQuery,
  getSpreadsheetMentionRange,
  isValidSpreadsheetId,
  spreadsheetMentionHref,
} from "./spreadsheetMentionUtils";

describe("spreadsheet mention helpers", () => {
  it("finds a query only while the cursor is inside an @ mention", () => {
    expect(findSpreadsheetMentionQuery("Criar relatório @Orçamento" )).toBe("Orçamento");
    expect(findSpreadsheetMentionQuery("@" )).toBe("");
    expect(findSpreadsheetMentionQuery("email@example.com" )).toBeNull();
    expect(findSpreadsheetMentionQuery("Sem menção activa" )).toBeNull();
  });

  it("replaces the trigger and query without including preceding text", () => {
    expect(getSpreadsheetMentionRange(15, "Plano")).toEqual({ from: 9, to: 15 });
    expect(getSpreadsheetMentionRange(2, "")).toEqual({ from: 1, to: 2 });
  });

  it("accepts only positive safe integer IDs when constructing a link", () => {
    expect(isValidSpreadsheetId(42)).toBe(true);
    expect(isValidSpreadsheetId(0)).toBe(false);
    expect(isValidSpreadsheetId("42")).toBe(false);
    expect(spreadsheetMentionHref(42)).toBe("/apps/spreadsheet?open=42");
    expect(spreadsheetMentionHref(Number.NaN)).toBeNull();
  });
});
