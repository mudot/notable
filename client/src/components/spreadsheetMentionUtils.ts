export type SpreadsheetMentionRange = { from: number; to: number };

export function findSpreadsheetMentionQuery(beforeCursor: string): string | null {
  const match = beforeCursor.match(/(?:^|\s)@([^@\n]*)$/);
  return match ? match[1] : null;
}

export function getSpreadsheetMentionRange(selectionFrom: number, query: string): SpreadsheetMentionRange {
  const safeSelection = Number.isSafeInteger(selectionFrom) ? selectionFrom : 1;
  return { from: Math.max(1, safeSelection - query.length - 1), to: safeSelection };
}

export function isValidSpreadsheetId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function spreadsheetMentionHref(value: unknown): string | null {
  return isValidSpreadsheetId(value) ? `/apps/spreadsheet?open=${encodeURIComponent(value)}` : null;
}
