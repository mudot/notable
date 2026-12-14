import { and, desc, eq, gte, lte } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { TRPCError } from "@trpc/server";
import { createClient } from "@supabase/supabase-js";
import { ociosityReports } from "../drizzle/schema";
import { getDb } from "./db";

export const MAX_OCIOSITY_FILE_BYTES = 20 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 300;
const DATA_START_ROW = 10;
const TOTAL_COLUMNS = [8, 9, 12, 13, 14, 15] as const;
const BR_DATE_PATTERN = /\b(\d{2})\/(\d{2})\/(\d{4})\b/g;

export function sanitizeFilename(filename: string): string {
  return filename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-");
}

export type OciosityReportPeriod = {
  type: "daily" | "compiled";
  periodStart: string;
  periodEnd: string;
};

type DailyWorkbookFile = { periodStart: string; buffer: Buffer };
type OciosityTemplate = {
  sheet: ExcelJS.Worksheet;
  stylesMap: Map<string, Partial<ExcelJS.Style>>;
};

let ociosityTemplatePromise: Promise<OciosityTemplate> | undefined;

function storage() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucketName = process.env.OCIOSITY_STORAGE_BUCKET?.trim();
  if (!url || !key || !bucketName) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O armazenamento privado de relatórios não está configurado. Configure OCIOSITY_STORAGE_BUCKET no servidor." });
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(bucketName);
}

function logStorageError(operation: string, error: unknown) {
  const details = error && typeof error === "object" ? error as { message?: unknown; statusCode?: unknown; name?: unknown; code?: unknown } : {};
  console.error("[Ociosidade] Storage error:", {
    operation,
    message: typeof details.message === "string" ? details.message : "Erro desconhecido no Supabase Storage",
    statusCode: details.statusCode,
    code: details.code,
    name: details.name,
  });
}

async function db() {
  const value = await getDb();
  if (!value) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." });
  return value;
}

async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O ficheiro não é um Excel XLSX válido." });
  }
  if (!workbook.worksheets.length) throw new TRPCError({ code: "BAD_REQUEST", message: "O Excel não contém uma folha de cálculo." });
  return workbook;
}

function reportSheet(workbook: ExcelJS.Workbook): ExcelJS.Worksheet {
  const sheet = workbook.getWorksheet("OciosidadeReport") ?? workbook.worksheets[0];
  if (!sheet) throw new TRPCError({ code: "BAD_REQUEST", message: "O Excel não contém uma folha de cálculo." });
  return sheet;
}

async function loadOciosityTemplate(): Promise<OciosityTemplate> {
  if (!ociosityTemplatePromise) {
    ociosityTemplatePromise = (async () => {
      const templatePath = join(process.cwd(), "server", "fixtures", "ocioso-reference-daily.xlsx");
      let input: Buffer;
      try {
        input = await readFile(templatePath);
      } catch {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "O modelo visual de referência do Ociosidade não está disponível no servidor." });
      }
      const workbook = await loadWorkbook(input);
      const sheet = reportSheet(workbook);
      const stylesMap = new Map<string, Partial<ExcelJS.Style>>();
      for (let row = 1; row <= Math.max(sheet.rowCount, 37); row++) {
        for (let column = 1; column <= Math.max(sheet.columnCount, 19); column++) {
          const cell = sheet.getCell(row, column);
          stylesMap.set(cell.address, cloneValue(cell.style));
        }
      }
      return { sheet, stylesMap };
    })();
  }
  return ociosityTemplatePromise;
}

function copyTemplateStyle(sheet: ExcelJS.Worksheet, template: OciosityTemplate, targetAddress: string, sourceAddress: string) {
  const style = template.stylesMap.get(sourceAddress);
  if (style) sheet.getCell(targetAddress).style = cloneValue(style) as ExcelJS.Style;
}

function mapTemplateMerge(reference: string, targetRow?: number): string {
  const [startAddress, endAddress] = reference.split(":");
  if (targetRow === undefined) return reference;
  const startCell = /^([A-Z]+)(\d+)$/i.exec(startAddress);
  const endCell = /^([A-Z]+)(\d+)$/i.exec(endAddress);
  if (!startCell || !endCell) return reference;
  return `${startCell[1]}${targetRow}:${endCell[1]}${targetRow}`;
}

function hasReferenceVisuals(sheet: ExcelJS.Worksheet, lastDataRow: number, template: OciosityTemplate): boolean {
  const sameStyle = (actual: Partial<ExcelJS.Style>, expected: Partial<ExcelJS.Style>) => JSON.stringify(actual) === JSON.stringify(expected);
  const reference = template.sheet;
  for (const row of [1, 2, 3, 4, 5, 6, 7, 8, 9, 34, 35, 36, 37]) {
    if (reference.getRow(row).height !== sheet.getRow(row).height) return false;
    for (let column = 1; column <= 19; column++) {
      if (!sameStyle(sheet.getCell(row, column).style, reference.getCell(row, column).style)) return false;
    }
  }
  for (let row = 10; row <= lastDataRow; row++) {
    if (reference.getRow(10).height !== sheet.getRow(row).height) return false;
    for (let column = 1; column <= 19; column++) {
      if (!sameStyle(sheet.getCell(row, column).style, reference.getCell(10, column).style)) return false;
    }
  }
  for (const [row, label] of [[3, "Nome da Garagem:"], [4, "Emissão:"], [5, "Período:"], [6, "Vagas consideradas (TODOS) :"]] as const) {
    if (normalizeHeaderText(headerCellText(sheet.getCell(row, 3))) !== normalizeHeaderText(label)) return false;
  }
  const requiredMerges = reference.model.merges.filter(merge => {
    const [startAddress, endAddress] = merge.split(":");
    const startRow = Number(/\d+$/.exec(startAddress)?.[0]);
    const endRow = Number(/\d+$/.exec(endAddress)?.[0]);
    return endRow <= 9 || (startRow === 10 && endRow === 10) || (startRow >= 35 && endRow <= 37);
  }).flatMap(merge => {
    const [startAddress] = merge.split(":");
    const row = Number(/\d+$/.exec(startAddress)?.[0]);
    return row === 10 ? Array.from({ length: Math.max(0, lastDataRow - 9) }, (_, index) => mapTemplateMerge(merge, index + 10)) : [merge];
  });
  return requiredMerges.every(merge => sheet.model.merges.includes(merge));
}

async function restoreTemplateVisuals(sheet: ExcelJS.Worksheet, lastDataRow: number, template: OciosityTemplate) {
  if (hasReferenceVisuals(sheet, lastDataRow, template)) return;
  const reference = template.sheet;

  for (let column = 1; column <= 19; column++) {
    const sourceColumn = reference.getColumn(column);
    const targetColumn = sheet.getColumn(column);
    if (sourceColumn.width) targetColumn.width = sourceColumn.width;
    targetColumn.hidden = sourceColumn.hidden;
  }

  const metadataLabels = new Map<number, string>([
    [3, "Nome da Garagem:"],
    [4, "Emissão:"],
    [5, "Período:"],
    [6, "Vagas consideradas (TODOS) :"],
  ]);
  const metadataValues = new Map<number, { value: ExcelJS.CellValue; sourceAddress: string }>();
  for (const rowNumber of metadataLabels.keys()) {
    const valueCell = sheet.getCell(rowNumber, 6);
    if (valueCell.value !== null && valueCell.value !== undefined && valueCell.value !== "") {
      metadataValues.set(rowNumber, { value: cloneValue(valueCell.value), sourceAddress: valueCell.address });
      continue;
    }
    for (let column = 1; column <= 19; column++) {
      const cell = sheet.getCell(rowNumber, column);
      if (cell.isMerged && cell.master.address !== cell.address) continue;
      const text = headerCellText(cell);
      if (!text || normalizeHeaderText(text) === normalizeHeaderText(metadataLabels.get(rowNumber)!)) continue;
      metadataValues.set(rowNumber, { value: cloneValue(cell.value) as ExcelJS.CellValue, sourceAddress: cell.address });
      break;
    }
  }

  for (const merge of [...sheet.model.merges]) {
    const [startAddress, endAddress] = merge.split(":");
    const startRow = Number(sheet.getCell(startAddress).row);
    const endRow = Number(sheet.getCell(endAddress).row);
    if (startRow <= 6 && endRow >= 3) sheet.unMergeCells(merge);
  }
  for (const [rowNumber, label] of metadataLabels) {
    for (let column = 1; column <= 19; column++) {
      const cell = sheet.getCell(rowNumber, column);
      if (normalizeHeaderText(headerCellText(cell)) === normalizeHeaderText(label) && cell.address !== `C${rowNumber}`) {
        cell.value = null;
      }
    }
    sheet.getCell(rowNumber, 3).value = label;
    const metadataValue = metadataValues.get(rowNumber);
    if (metadataValue) {
      sheet.getCell(rowNumber, 6).value = cloneValue(metadataValue.value) as ExcelJS.CellValue;
      if (metadataValue.sourceAddress !== `F${rowNumber}`) sheet.getCell(metadataValue.sourceAddress).value = null;
    }
  }

  for (const merge of reference.model.merges) {
    const [startAddress] = merge.split(":");
    const sourceRow = Number(/\d+$/.exec(startAddress)?.[0]);
    if (sourceRow <= 9) mergeIfAvailable(sheet, merge);
  }
  for (let row = 1; row <= 9; row++) {
    const sourceRow = reference.getRow(row);
    const targetRow = sheet.getRow(row);
    if (sourceRow.height) targetRow.height = sourceRow.height;
    for (let column = 1; column <= 19; column++) {
      const sourceCell = sourceRow.getCell(column);
      const address = sheet.getCell(row, column).address;
      const targetCell = sheet.getCell(address);
      if ((targetCell.value === null || targetCell.value === undefined || targetCell.value === "")
        && sourceCell.value !== null && sourceCell.value !== undefined
        && !(row >= 3 && row <= 6 && column === 6)) {
        targetCell.value = cloneValue(sourceCell.value) as ExcelJS.CellValue;
      }
      copyTemplateStyle(sheet, template, address, address);
    }
  }

  const dataRowMerges = reference.model.merges.filter(merge => {
    const [startAddress, endAddress] = merge.split(":");
    return Number(/\d+$/.exec(startAddress)?.[0]) === 10 && Number(/\d+$/.exec(endAddress)?.[0]) === 10;
  });
  for (let row = 10; row <= lastDataRow; row++) {
    const target = sheet.getRow(row);
    const source = reference.getRow(10);
    if (source.height) target.height = source.height;
    for (const merge of dataRowMerges) mergeIfAvailable(sheet, mapTemplateMerge(merge, row));
    for (let column = 1; column <= 19; column++) {
      const address = sheet.getCell(row, column).address;
      const sourceAddress = reference.getCell(10, column).address;
      copyTemplateStyle(sheet, template, address, sourceAddress);
    }
  }
}

function headerCellText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value instanceof Date) {
    const date = value.toISOString().slice(0, 10).split("-");
    return `${date[2]}/${date[1]}/${date[0]}`;
  }
  if (value && typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return value.richText.map(part => part.text).join("");
  }
  return cell.text?.trim() || (typeof value === "string" ? value.trim() : "");
}

function headerRowText(sheet: ExcelJS.Worksheet, rowNumber: number): string {
  const values: string[] = [];
  for (let column = 1; column <= Math.max(sheet.columnCount, 19); column++) {
    const text = headerCellText(sheet.getCell(rowNumber, column));
    if (text) values.push(text);
  }
  return values.join(" ");
}

function parseBrazilianDates(text: string): string[] {
  const periodMarker = /per[ií]odo\s*:?/i.exec(text);
  const periodText = periodMarker ? text.slice(periodMarker.index + periodMarker[0].length) : text;
  const dates: string[] = [];
  for (const match of periodText.matchAll(BR_DATE_PATTERN)) {
    const [, dayText, monthText, yearText] = match;
    const day = Number(dayText);
    const month = Number(monthText);
    const year = Number(yearText);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    const iso = parsed.toISOString().slice(0, 10);
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A data encontrada no cabeçalho do Excel é inválida." });
    }
    dates.push(iso);
  }
  return dates;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function readExcelDate(cell: ExcelJS.Cell, date1904: boolean): string | null {
  const value = cell.value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return toIsoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000) {
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const date = new Date(base + Math.floor(value) * 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
  }
  const text = typeof value === "string" ? value.trim() : cell.text?.trim() ?? "";
  const isoMatch = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoMatch) return toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  const brMatch = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(text);
  if (brMatch) return toIsoDate(Number(brMatch[3]), Number(brMatch[2]), Number(brMatch[1]));
  return null;
}

function scanLastDataRow(sheet: ExcelJS.Worksheet): number | null {
  let lastRow = DATA_START_ROW - 1;
  for (let rowNumber = DATA_START_ROW; rowNumber <= sheet.rowCount; rowNumber++) {
    const cell = sheet.getCell(rowNumber, 2);
    if (cell.isMerged && cell.master.address !== cell.address) break;
    const value = cell.value;
    if (value === null || value === undefined || String(value).trim() === "") break;
    lastRow = rowNumber;
  }
  return lastRow >= DATA_START_ROW ? lastRow : null;
}

function extractDataPeriod(sheet: ExcelJS.Worksheet, date1904: boolean): OciosityReportPeriod | null {
  const lastRow = scanLastDataRow(sheet);
  if (lastRow === null) return null;
  const dates = new Set<string>();
  for (let rowNumber = DATA_START_ROW; rowNumber <= lastRow; rowNumber++) {
    const cell = sheet.getCell(rowNumber, 2);
    const date = readExcelDate(cell, date1904);
    if (!date) throw new TRPCError({ code: "BAD_REQUEST", message: `A data na coluna B, linha ${rowNumber}, é inválida.` });
    dates.add(date);
  }
  const orderedDates = [...dates].sort();
  return { type: orderedDates.length > 1 ? "compiled" : "daily", periodStart: orderedDates[0], periodEnd: orderedDates[orderedDates.length - 1] };
}

function extractHeaderPeriod(sheet: ExcelJS.Worksheet): OciosityReportPeriod | null {
  const candidates = [
    headerRowText(sheet, 5),
    headerCellText(sheet.getCell(5, 6)),
    headerRowText(sheet, 4),
    headerRowText(sheet, 6),
    [4, 5, 6, 7].map(row => headerRowText(sheet, row)).join(" "),
  ].filter(Boolean);
  const periodText = candidates.find(text => /per[ií]odo/i.test(text) && parseBrazilianDates(text).length > 0);
  const rangeText = candidates.find(text => parseBrazilianDates(text).length > 1);
  const selectedText = periodText ?? rangeText ?? candidates.find(text => parseBrazilianDates(text).length > 0);
  if (!selectedText) return null;

  const dates = parseBrazilianDates(selectedText);
  if (dates.length > 1 && dates[0] !== dates[1]) {
    if (dates[0] > dates[1]) throw new TRPCError({ code: "BAD_REQUEST", message: "O período no cabeçalho do Excel está invertido." });
    return { type: "compiled", periodStart: dates[0], periodEnd: dates[1] };
  }
  if (/\bà\b/i.test(selectedText) && dates.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: "O período do relatório compilado está incompleto no cabeçalho do Excel." });
  return { type: "daily", periodStart: dates[0], periodEnd: dates[0] };
}

export async function extractOciosityReportPeriod(buffer: Buffer): Promise<OciosityReportPeriod> {
  const workbook = await loadWorkbook(buffer);
  const sheet = reportSheet(workbook);
  const dataPeriod = extractDataPeriod(sheet, Boolean(workbook.properties.date1904));
  const headerPeriod = extractHeaderPeriod(sheet);
  if (headerPeriod?.type === "compiled") return headerPeriod;
  if (dataPeriod) return dataPeriod;
  if (headerPeriod) return headerPeriod;
  throw new TRPCError({ code: "BAD_REQUEST", message: "Não foi possível encontrar a data do relatório na coluna B nem no cabeçalho do Excel." });
}

export function findLastDataRow(sheet: ExcelJS.Worksheet): number {
  const lastRow = scanLastDataRow(sheet);
  if (lastRow === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Não foram encontrados dados na coluna B a partir da linha 10." });
  return lastRow;
}

const TOTAL_HEADER_TEXT = "qtd. veiculos entrada rotativo";
const TOTAL_LABELS = new Map<number, string>([
  [8, "Qtd. Veiculos Entrada Rotativo"],
  [9, "Qtd. Veiculos Entrada Credenciado"],
  [12, "Qtd. Veiculos Entrada Mensalista"],
  [13, "Qtd. Veiculos Saida Rotativo"],
  [14, "Qtd. Veiculos Saida Credenciado"],
  [15, "Qtd. Veiculos Saida Mensalista"],
]);

function normalizeHeaderText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR");
}

function findTotalHeaderRow(sheet: ExcelJS.Worksheet, lastDataRow: number): number | null {
  for (let rowNumber = lastDataRow + 1; rowNumber <= sheet.rowCount; rowNumber++) {
    if (normalizeHeaderText(headerCellText(sheet.getCell(rowNumber, 8))).includes(TOTAL_HEADER_TEXT)) return rowNumber;
  }
  return null;
}

function setTotalFormula(sheet: ExcelJS.Worksheet, row: number, column: number, formula: string) {
  const candidate = sheet.getCell(row, column);
  const cell = candidate.isMerged ? candidate.master : candidate;
  cell.value = { formula };
}

function rangeTouchesDataRows(ref: string | undefined, lastDataRow: number): boolean {
  if (!ref) return true;
  return ref.split(/[\s,]+/).filter(Boolean).some(range => {
    const rowNumbers = [...range.matchAll(/\$?[A-Z]{1,3}\$?(\d+)/gi)].map(match => Number(match[1]));
    if (!rowNumbers.length) return true;
    return Math.max(...rowNumbers) >= DATA_START_ROW && Math.min(...rowNumbers) <= lastDataRow;
  });
}

function removeStrikethrough(sheet: ExcelJS.Worksheet, lastDataRow: number) {
  const visited = new Set<string>();
  for (let rowNumber = DATA_START_ROW; rowNumber <= lastDataRow; rowNumber++) {
    for (let column = 1; column <= Math.max(sheet.columnCount, 19); column++) {
      const candidate = sheet.getCell(rowNumber, column);
      const cell = candidate.isMerged ? candidate.master : candidate;
      if (visited.has(cell.address)) continue;
      visited.add(cell.address);
      if (!cell.font?.strike) continue;
      const font = { ...cell.font };
      delete font.strike;
      cell.font = font;
    }
  }
  const conditionalFormattings = (sheet as unknown as {
    conditionalFormattings?: Array<{ ref?: string; rules?: Array<{ style?: { font?: { strike?: boolean; [property: string]: unknown }; [property: string]: unknown } }> }>;
  }).conditionalFormattings ?? [];
  for (const formatting of conditionalFormattings) {
    if (!rangeTouchesDataRows(formatting.ref, lastDataRow)) continue;
    for (const rule of formatting.rules ?? []) {
      const currentFont = rule.style?.font;
      if (!currentFont?.strike) continue;
      const font = { ...currentFont };
      delete font.strike;
      rule.style = { ...rule.style, font };
    }
  }
}

function mergeIfAvailable(sheet: ExcelJS.Worksheet, reference: string) {
  if (sheet.model.merges.includes(reference)) return;
  const [startAddress, endAddress] = reference.split(":");
  const start = sheet.getCell(startAddress);
  const end = sheet.getCell(endAddress);
  const overlaps = sheet.model.merges.some(existing => {
    const [existingStartAddress, existingEndAddress] = existing.split(":");
    const existingStart = sheet.getCell(existingStartAddress);
    const existingEnd = sheet.getCell(existingEndAddress);
    return existingStart.row <= end.row && existingEnd.row >= start.row
      && existingStart.col <= end.col && existingEnd.col >= start.col;
  });
  if (overlaps) throw new TRPCError({ code: "BAD_REQUEST", message: `O Excel contém uma mesclagem incompatível com a linha de totalização (${reference}).` });
  sheet.mergeCells(reference);
}

function copyTemplateRow(sheet: ExcelJS.Worksheet, template: OciosityTemplate, targetRow: number, sourceRow: number) {
  const source = template.sheet.getRow(sourceRow);
  const target = sheet.getRow(targetRow);
  if (source.height) target.height = source.height;
  const rowMerges = template.sheet.model.merges.filter(merge => {
    const [startAddress, endAddress] = merge.split(":");
    return Number(/\d+$/.exec(startAddress)?.[0]) === sourceRow
      && Number(/\d+$/.exec(endAddress)?.[0]) === sourceRow;
  });
  for (const merge of rowMerges) mergeIfAvailable(sheet, mapTemplateMerge(merge, targetRow));
  for (let column = 1; column <= 19; column++) {
    const targetAddress = sheet.getCell(targetRow, column).address;
    const sourceAddress = template.sheet.getCell(sourceRow, column).address;
    copyTemplateStyle(sheet, template, targetAddress, sourceAddress);
  }
}

function createTotalRows(sheet: ExcelJS.Worksheet, lastDataRow: number, template: OciosityTemplate) {
  const spacerRow = lastDataRow + 1;
  const headerRow = lastDataRow + 2;
  const sumRow = lastDataRow + 3;
  const totalRow = lastDataRow + 4;
  for (const [column, value] of TOTAL_LABELS) sheet.getCell(headerRow, column).value = value;
  copyTemplateRow(sheet, template, spacerRow, 34);
  return { headerRow, sumRow, totalRow };
}

function writeTotals(sheet: ExcelJS.Worksheet, lastDataRow: number, template: OciosityTemplate) {
  const existingHeaderRow = findTotalHeaderRow(sheet, lastDataRow);
  const { sumRow, totalRow } = existingHeaderRow === null
    ? createTotalRows(sheet, lastDataRow, template)
    : { sumRow: existingHeaderRow + 1, totalRow: existingHeaderRow + 2 };
  const headerRow = existingHeaderRow ?? lastDataRow + 2;
  copyTemplateRow(sheet, template, lastDataRow + 1, 34);
  copyTemplateRow(sheet, template, headerRow, 35);
  copyTemplateRow(sheet, template, sumRow, 36);
  copyTemplateRow(sheet, template, totalRow, 37);
  if (totalRow > sheet.rowCount) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O Excel não contém as linhas originais de fórmulas de totalização." });
  }
  for (const column of TOTAL_COLUMNS) {
    const letter = sheet.getColumn(column).letter;
    setTotalFormula(sheet, sumRow, column, `SUM(${letter}${DATA_START_ROW}:${letter}${lastDataRow})`);
  }
  setTotalFormula(sheet, totalRow, 8, `SUM(H${sumRow}:L${sumRow})`);
  setTotalFormula(sheet, totalRow, 13, `SUM(M${sumRow}:O${sumRow})`);
  removeStrikethrough(sheet, lastDataRow);
  return { lastDataRow, sumRow, totalRow };
}

function normalizeOciosityHeaderStyles(sheet: ExcelJS.Worksheet, template: OciosityTemplate) {
  for (const address of ["E9", "Q9", "R9"] as const) {
    copyTemplateStyle(sheet, template, address, address);
    const cell = sheet.getCell(address);
    const font = cloneValue(cell.font) as ExcelJS.Font;
    font.bold = true;
    font.italic = false;
    font.strike = false;
    cell.font = font;
    cell.alignment = { ...cell.alignment, horizontal: "center", wrapText: true };
  }
  const conditionalFormattings = (sheet as unknown as { conditionalFormattings?: Array<{ ref?: string }> }).conditionalFormattings;
  if (conditionalFormattings) {
    const protectedHeaders = ["E9", "F9", "Q9", "R9"];
    (sheet as unknown as { conditionalFormattings: Array<{ ref?: string }> }).conditionalFormattings = conditionalFormattings.filter(({ ref }) =>
      !protectedHeaders.some(address => ref?.split(/[ ,]+/).some(range => {
        const [start, end = start] = range.split(":");
        if (!start || !end) return false;
        const startCell = sheet.getCell(start.replace(/\$/g, ""));
        const endCell = sheet.getCell(end.replace(/\$/g, ""));
        const targetCell = sheet.getCell(address);
        return startCell.row <= targetCell.row && endCell.row >= targetCell.row && startCell.col <= targetCell.col && endCell.col >= targetCell.col;
      })),
    );
  }
}

async function serializeOciosityWorkbook(workbook: ExcelJS.Workbook, template: OciosityTemplate): Promise<Buffer> {
  const intermediateBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const finalWorkbook = await loadWorkbook(intermediateBuffer);
  const finalSheet = reportSheet(finalWorkbook);
  normalizeOciosityHeaderStyles(finalSheet, template);
  const headerStyles = Object.fromEntries(["E9", "F9", "Q9", "R9"].map(address => {
    const cell = finalSheet.getCell(address);
    return [address, {
      italic: cell.font.italic ?? false,
      strike: cell.font.strike ?? false,
      bold: cell.font.bold,
      alignment: cell.alignment,
    }];
  }));
  console.info("[Ociosidade] Estilos dos cabeçalhos imediatamente antes da gravação final:", headerStyles);
  return Buffer.from(await finalWorkbook.xlsx.writeBuffer());
}

export async function processOciosityWorkbook(input: Buffer): Promise<{ buffer: Buffer; lastDataRow: number; sumRow: number; totalRow: number }> {
  const workbook = await loadWorkbook(input);
  const sheet = reportSheet(workbook);
  const lastDataRow = findLastDataRow(sheet);
  const template = await loadOciosityTemplate();
  await restoreTemplateVisuals(sheet, lastDataRow, template);
  const result = writeTotals(sheet, lastDataRow, template);
  normalizeOciosityHeaderStyles(sheet, template);
  const buffer = await serializeOciosityWorkbook(workbook, template);
  return { buffer, ...result };
}

export function findMissingOciosityDates(periodStart: string, periodEnd: string, availableDates: Iterable<string>): string[] {
  const start = new Date(`${periodStart}T00:00:00.000Z`);
  const end = new Date(`${periodEnd}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)
    || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())
    || start.toISOString().slice(0, 10) !== periodStart || end.toISOString().slice(0, 10) !== periodEnd || periodStart > periodEnd) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O intervalo de datas do relatório compilado é inválido." });
  }
  const available = new Set(availableDates);
  const missing: string[] = [];
  for (let day = start; day <= end; day = new Date(day.getTime() + 24 * 60 * 60 * 1000)) {
    const iso = day.toISOString().slice(0, 10);
    if (!available.has(iso)) missing.push(iso);
  }
  return missing;
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

function formatBrazilianDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function formatMissingDates(dates: string[]) {
  return dates.map(value => {
    const [, month, day] = value.split("-");
    return `${day}/${month}`;
  }).join(", ");
}

function cloneValue<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(item => cloneValue(item)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)])) as T;
  }
  return value;
}

type RowMerge = { startColumn: number; endColumn: number };
type CapturedRow = { values: unknown[]; styles: unknown[]; height?: number; merges: RowMerge[] };

function getRowMerges(sheet: ExcelJS.Worksheet, rowNumber: number): RowMerge[] {
  return sheet.model.merges.flatMap(reference => {
    const [startAddress, endAddress] = reference.split(":");
    const start = sheet.getCell(startAddress);
    const end = sheet.getCell(endAddress);
    return Number(start.row) === rowNumber && Number(end.row) === rowNumber
      ? [{ startColumn: Number(start.col), endColumn: Number(end.col) }]
      : [];
  });
}

function captureRow(sheet: ExcelJS.Worksheet, rowNumber: number, columnCount: number): CapturedRow {
  const row = sheet.getRow(rowNumber);
  const values: unknown[] = [];
  const styles: unknown[] = [];
  for (let column = 1; column <= columnCount; column++) {
    const cell = row.getCell(column);
    values.push(cell.isMerged && cell.master.address !== cell.address ? null : cloneValue(cell.value));
    styles.push(cloneValue(cell.style));
  }
  return { values, styles, height: row.height, merges: getRowMerges(sheet, rowNumber) };
}

function writeCapturedRow(sheet: ExcelJS.Worksheet, rowNumber: number, saved: CapturedRow) {
  const row = sheet.getRow(rowNumber);
  row.height = saved.height as number;
  saved.values.forEach((value, index) => {
    row.getCell(index + 1).value = cloneValue(value) as ExcelJS.CellValue;
  });
  saved.styles.forEach((style, index) => {
    row.getCell(index + 1).style = cloneValue(style) as ExcelJS.Style;
  });
  for (const merge of saved.merges) {
    sheet.mergeCells(rowNumber, merge.startColumn, rowNumber, merge.endColumn);
  }
  saved.styles.forEach((style, index) => {
    row.getCell(index + 1).style = cloneValue(style) as ExcelJS.Style;
  });
}

function updateCompilationHeader(sheet: ExcelJS.Worksheet, periodStart: string, periodEnd: string) {
  for (let row = 4; row <= 6; row++) {
    for (let column = 1; column <= Math.max(sheet.columnCount, 19); column++) {
      const cell = sheet.getCell(row, column);
      const text = headerCellText(cell);
      if (cell.isMerged && cell.master.address !== cell.address) continue;
      if (!/per[ií]odo/i.test(text) || parseBrazilianDates(text).length === 0) continue;
      const replacements = [formatBrazilianDate(periodStart), formatBrazilianDate(periodEnd)];
      let count = 0;
      const updated = text.replace(new RegExp(BR_DATE_PATTERN.source, "g"), () => replacements[Math.min(count++, 1)]);
      cell.value = count >= 2 ? updated : `${updated} à ${replacements[1]}`;
      return;
    }
  }
}

export async function buildCompiledOciosityWorkbook(
  periodStart: string,
  periodEnd: string,
  dailyFiles: DailyWorkbookFile[],
): Promise<{ buffer: Buffer; lastDataRow: number; sumRow: number; totalRow: number }> {
  const missing = findMissingOciosityDates(periodStart, periodEnd, dailyFiles.map(file => file.periodStart));
  if (missing.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Faltam os relatórios diários dos dias ${formatMissingDates(missing)}. Envie-os antes de gerar o compilado.` });
  }

  const filesByDate = new Map<string, DailyWorkbookFile>();
  for (const file of dailyFiles) if (!filesByDate.has(file.periodStart)) filesByDate.set(file.periodStart, file);
  const orderedDates: string[] = [];
  for (let day = new Date(`${periodStart}T00:00:00.000Z`), end = new Date(`${periodEnd}T00:00:00.000Z`); day <= end; day = new Date(day.getTime() + 24 * 60 * 60 * 1000)) {
    orderedDates.push(day.toISOString().slice(0, 10));
  }

  const firstFile = filesByDate.get(orderedDates[0]);
  if (!firstFile) throw new TRPCError({ code: "BAD_REQUEST", message: "Não há relatório diário para o primeiro dia do período compilado." });
  const firstWorkbook = await loadWorkbook(firstFile.buffer);
  const firstSheet = reportSheet(firstWorkbook);
  const firstLastDataRow = findLastDataRow(firstSheet);
  const template = await loadOciosityTemplate();
  await restoreTemplateVisuals(firstSheet, firstLastDataRow, template);
  const totalHeaderRow = findTotalHeaderRow(firstSheet, firstLastDataRow)
    ?? createTotalRows(firstSheet, firstLastDataRow, template).headerRow;
  const originalSumRow = totalHeaderRow + 1;
  const originalTotalRow = totalHeaderRow + 2;
  if (originalTotalRow > firstSheet.rowCount) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O relatório diário não contém as linhas originais de totalização." });
  }
  const columnCount = Math.max(firstSheet.columnCount, 19);
  const footerStartRow = firstLastDataRow + 1;
  const footerRows: CapturedRow[] = [];
  for (let rowNumber = footerStartRow; rowNumber <= originalTotalRow; rowNumber++) {
    footerRows.push(captureRow(firstSheet, rowNumber, columnCount));
  }
  const footerMerges = firstSheet.model.merges.filter(reference => {
    const [startAddress, endAddress] = reference.split(":");
    const start = firstSheet.getCell(startAddress);
    const end = firstSheet.getCell(endAddress);
    return Number(start.row) >= footerStartRow && Number(end.row) <= originalTotalRow;
  });
  for (const reference of footerMerges) firstSheet.unMergeCells(reference);
  for (let rowNumber = footerStartRow; rowNumber <= originalTotalRow; rowNumber++) {
    const row = firstSheet.getRow(rowNumber);
    for (let column = 1; column <= columnCount; column++) {
      const cell = row.getCell(column);
      cell.value = null;
      cell.style = {};
    }
    row.height = undefined as unknown as number;
  }

  const rowsToInsert: CapturedRow[] = [];

  for (const date of orderedDates.slice(1)) {
    const dailyFile = filesByDate.get(date);
    if (!dailyFile) continue;
    const dailyWorkbook = await loadWorkbook(dailyFile.buffer);
    const dailySheet = reportSheet(dailyWorkbook);
    const lastRow = findLastDataRow(dailySheet);
    await restoreTemplateVisuals(dailySheet, lastRow, template);
    const dailyColumnCount = Math.max(columnCount, dailySheet.columnCount);
    for (let rowNumber = DATA_START_ROW; rowNumber <= lastRow; rowNumber++) {
      rowsToInsert.push(captureRow(dailySheet, rowNumber, dailyColumnCount));
    }
  }

  for (let index = 0; index < rowsToInsert.length; index++) {
    writeCapturedRow(firstSheet, footerStartRow + index, rowsToInsert[index]);
  }
  const shiftedFooterStart = footerStartRow + rowsToInsert.length;
  for (let index = 0; index < footerRows.length; index++) {
    writeCapturedRow(firstSheet, shiftedFooterStart + index, footerRows[index]);
  }

  const lastDataRow = firstLastDataRow + rowsToInsert.length;
  updateCompilationHeader(firstSheet, periodStart, periodEnd);
  const totals = writeTotals(firstSheet, lastDataRow, template);
  normalizeOciosityHeaderStyles(firstSheet, template);
  const buffer = await serializeOciosityWorkbook(firstWorkbook, template);
  return { buffer, ...totals };
}

export function makeOciosityFilename(type: "daily" | "compiled", periodStart: string, periodEnd: string) {
  return type === "daily"
    ? `Relatório de Ociosidade - ${formatDate(periodStart)}.xlsx`
    : `Relatório de Ociosidade - ${formatDate(periodStart)} à ${formatDate(periodEnd)}.xlsx`;
}

function enumeratePeriod(periodStart: string, periodEnd: string): string[] {
  const result: string[] = [];
  for (let day = new Date(`${periodStart}T00:00:00.000Z`), end = new Date(`${periodEnd}T00:00:00.000Z`); day <= end; day = new Date(day.getTime() + 24 * 60 * 60 * 1000)) {
    result.push(day.toISOString().slice(0, 10));
  }
  return result;
}

export const ociosityService = {
  async processReport(userId: number, input: { buffer: Buffer }) {
    if (!input.buffer.length || input.buffer.length > MAX_OCIOSITY_FILE_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "O ficheiro deve ter entre 1 byte e 20 MB." });
    const detected = await extractOciosityReportPeriod(input.buffer);
    let type = detected.type;
    let periodStart = detected.periodStart;
    const periodEnd = detected.periodEnd;
    let processed: { buffer: Buffer; lastDataRow: number; sumRow: number; totalRow: number };
    const store = storage();

    if (type === "daily") {
      processed = await processOciosityWorkbook(input.buffer);
    } else {
      periodStart = `${detected.periodStart.slice(0, 7)}-01`;
      if (periodEnd.slice(0, 7) !== periodStart.slice(0, 7)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O relatório compilado deve abranger apenas um mês e terminar no mesmo mês iniciado pelo período do cabeçalho." });
      }
      const database = await db();
      const rows = await database.select({ periodStart: ociosityReports.periodStart, processedFileUrl: ociosityReports.processedFileUrl, createdAt: ociosityReports.createdAt })
        .from(ociosityReports)
        .where(and(eq(ociosityReports.userId, userId), eq(ociosityReports.type, "daily"), gte(ociosityReports.periodStart, periodStart), lte(ociosityReports.periodStart, periodEnd)))
        .orderBy(desc(ociosityReports.createdAt))
        .limit(1000);
      const latestByDate = new Map<string, typeof rows[number]>();
      for (const row of rows) if (!latestByDate.has(row.periodStart)) latestByDate.set(row.periodStart, row);
      const requiredDates = enumeratePeriod(periodStart, periodEnd);
      const missing = findMissingOciosityDates(periodStart, periodEnd, latestByDate.keys());
      if (missing.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Faltam os relatórios diários dos dias ${formatMissingDates(missing)}. Envie-os antes de gerar o compilado.` });
      }
      const dailyFiles: DailyWorkbookFile[] = [];
      for (const date of requiredDates) {
        const report = latestByDate.get(date);
        if (!report) continue;
        const { data, error } = await store.download(report.processedFileUrl);
        if (error || !data) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `Não foi possível carregar o relatório diário de ${formatMissingDates([date])}.` });
        dailyFiles.push({ periodStart: date, buffer: Buffer.from(await data.arrayBuffer()) });
      }
      processed = await buildCompiledOciosityWorkbook(periodStart, periodEnd, dailyFiles);
    }

    const filename = makeOciosityFilename(type, periodStart, periodEnd);
    const storageFilename = sanitizeFilename(filename);
    const id = randomUUID();
    const rawPath = `users/${userId}/reports/${id}/original.xlsx`;
    const processedPath = `users/${userId}/reports/${id}/${storageFilename}`;
    const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    let rawUpload: Awaited<ReturnType<typeof store.upload>>;
    try {
      rawUpload = await store.upload(rawPath, input.buffer, { contentType, upsert: false });
    } catch (error) {
      logStorageError("upload_original", error);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o ficheiro original." });
    }
    if (rawUpload.error) {
      logStorageError("upload_original", rawUpload.error);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o ficheiro original." });
    }
    let processedUpload: Awaited<ReturnType<typeof store.upload>>;
    try {
      processedUpload = await store.upload(processedPath, processed.buffer, { contentType, upsert: false });
    } catch (error) {
      logStorageError("upload_processed", error);
      await store.remove([rawPath]);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o relatório processado." });
    }
    if (processedUpload.error) {
      logStorageError("upload_processed", processedUpload.error);
      await store.remove([rawPath]);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o relatório processado." });
    }

    try {
      const signed = await store.createSignedUrl(processedPath, SIGNED_URL_TTL_SECONDS, { download: filename });
      if (signed.error || !signed.data?.signedUrl) throw new Error("Falha ao gerar ligação de download");
      const database = await db();
      const [report] = await database.insert(ociosityReports).values({ id, userId, filename, type, rawFileUrl: rawPath, processedFileUrl: processedPath, periodStart, periodEnd }).returning();
      return { ...report, downloadUrl: signed.data.signedUrl, lastDataRow: processed.lastDataRow };
    } catch (error) {
      await store.remove([rawPath, processedPath]);
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível registar o relatório processado." });
    }
  },
  async listReports(userId: number) {
    const database = await db();
    return database.select({ id: ociosityReports.id, filename: ociosityReports.filename, type: ociosityReports.type, periodStart: ociosityReports.periodStart, periodEnd: ociosityReports.periodEnd, createdAt: ociosityReports.createdAt })
      .from(ociosityReports).where(eq(ociosityReports.userId, userId)).orderBy(desc(ociosityReports.createdAt)).limit(100);
  },
  async createDownloadUrl(userId: number, reportId: string) {
    const database = await db();
    const [report] = await database.select({ filename: ociosityReports.filename, processedFileUrl: ociosityReports.processedFileUrl })
      .from(ociosityReports).where(and(eq(ociosityReports.id, reportId), eq(ociosityReports.userId, userId))).limit(1);
    if (!report) throw new TRPCError({ code: "NOT_FOUND", message: "Relatório não encontrado." });
    const { data, error } = await storage().createSignedUrl(report.processedFileUrl, SIGNED_URL_TTL_SECONDS, { download: report.filename });
    if (error || !data?.signedUrl) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível preparar o download." });
    return { url: data.signedUrl, filename: report.filename };
  },
  async renameReport(userId: number, reportId: string, newFilename: string) {
    const filename = newFilename.trim();
    if (!filename || filename.length > 255) throw new TRPCError({ code: "BAD_REQUEST", message: "O nome deve ter entre 1 e 255 caracteres." });
    const database = await db();
    const [report] = await database.update(ociosityReports).set({ filename })
      .where(and(eq(ociosityReports.id, reportId), eq(ociosityReports.userId, userId)))
      .returning({ id: ociosityReports.id, filename: ociosityReports.filename, type: ociosityReports.type, periodStart: ociosityReports.periodStart, periodEnd: ociosityReports.periodEnd, createdAt: ociosityReports.createdAt });
    if (!report) throw new TRPCError({ code: "NOT_FOUND", message: "Relatório não encontrado." });
    return report;
  },
  async deleteReport(userId: number, reportId: string) {
    const database = await db();
    const [report] = await database.select({ id: ociosityReports.id, rawFileUrl: ociosityReports.rawFileUrl, processedFileUrl: ociosityReports.processedFileUrl })
      .from(ociosityReports).where(and(eq(ociosityReports.id, reportId), eq(ociosityReports.userId, userId))).limit(1);
    if (!report) throw new TRPCError({ code: "NOT_FOUND", message: "Relatório não encontrado." });

    // These columns contain object keys. Refuse unexpected/legacy values rather than risk deleting another object.
    const expectedPrefix = `users/${userId}/reports/${reportId}/`;
    const objectPaths = [report.rawFileUrl, report.processedFileUrl];
    if (objectPaths.some(path => !path.startsWith(expectedPrefix) || path.includes(".."))) {
      console.error("[Ociosidade] Storage error:", { operation: "delete_report", message: "Caminho de objeto inválido para o relatório." });
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível validar os ficheiros deste relatório." });
    }

    try {
      const { error } = await storage().remove(objectPaths);
      if (error) {
        logStorageError("delete_report", error);
        throw new Error("Storage remove returned an error");
      }
    } catch (error) {
      if (!(error instanceof Error && error.message === "Storage remove returned an error")) logStorageError("delete_report", error);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível remover os ficheiros do relatório. O registo foi mantido; tente novamente." });
    }

    const [deleted] = await database.delete(ociosityReports)
      .where(and(eq(ociosityReports.id, reportId), eq(ociosityReports.userId, userId))).returning({ id: ociosityReports.id });
    if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Relatório não encontrado." });
    return { success: true as const, id: deleted.id };
  },
};
