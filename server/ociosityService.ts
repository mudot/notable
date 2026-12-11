import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createClient } from "@supabase/supabase-js";
import { ociosityReports } from "../drizzle/schema";
import { getDb } from "./db";

export const MAX_OCIOSITY_FILE_BYTES = 20 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 300;
const TOTAL_COLUMNS = [8, 9, 12, 13, 14, 15] as const;

function storage() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucketName = process.env.OCIOSITY_STORAGE_BUCKET?.trim();
  if (!url || !key || !bucketName) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O armazenamento privado de relatórios não está configurado. Configure OCIOSITY_STORAGE_BUCKET no servidor." });
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(bucketName);
}

async function db() {
  const value = await getDb();
  if (!value) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." });
  return value;
}

export function findLastDataRow(sheet: ExcelJS.Worksheet): number {
  let lastRow = 9;
  for (let rowNumber = 10; rowNumber <= sheet.rowCount; rowNumber++) {
    const value = sheet.getCell(rowNumber, 3).value;
    if (value !== null && value !== undefined && String(value).trim() !== "") lastRow = rowNumber;
  }
  if (lastRow < 10) throw new TRPCError({ code: "BAD_REQUEST", message: "Não foram encontrados dados na coluna C a partir da linha 10." });
  return lastRow;
}

export async function processOciosityWorkbook(input: Buffer): Promise<{ buffer: Buffer; lastDataRow: number; sumRow: number; totalRow: number }> {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(input as unknown as ArrayBuffer); }
  catch { throw new TRPCError({ code: "BAD_REQUEST", message: "O ficheiro não é um Excel XLSX válido." }); }
  const sheet = workbook.getWorksheet("OciosidadeReport") ?? workbook.worksheets[0];
  if (!sheet) throw new TRPCError({ code: "BAD_REQUEST", message: "O Excel não contém uma folha de cálculo." });
  const lastDataRow = findLastDataRow(sheet);
  const sumRow = lastDataRow + 3;
  const totalRow = lastDataRow + 4;
  for (const column of TOTAL_COLUMNS) {
    const letter = sheet.getColumn(column).letter;
    sheet.getCell(sumRow, column).value = { formula: `SUM(${letter}10:${letter}${lastDataRow})` };
  }
  sheet.getCell(totalRow, 8).value = { formula: `SUM(H${sumRow}:L${sumRow})` };
  sheet.getCell(totalRow, 13).value = { formula: `SUM(M${sumRow}:O${sumRow})` };
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return { buffer: Buffer.from(arrayBuffer), lastDataRow, sumRow, totalRow };
}

function parsePeriod(value: string, label: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `A data ${label} é inválida.` });
  }
  return value;
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

export function makeOciosityFilename(type: "daily" | "compiled", periodStart: string, periodEnd: string) {
  return type === "daily"
    ? `Relatório de Ociosidade - ${formatDate(periodStart)}.xlsx`
    : `Relatório de Ociosidade - ${formatDate(periodStart)} à ${formatDate(periodEnd)}.xlsx`;
}

export const ociosityService = {
  async processReport(userId: number, input: { buffer: Buffer; type: "daily" | "compiled"; periodStart: string; periodEnd: string }) {
    const periodStart = parsePeriod(input.periodStart, "inicial");
    const periodEnd = parsePeriod(input.periodEnd, "final");
    if (periodStart > periodEnd) throw new TRPCError({ code: "BAD_REQUEST", message: "A data inicial não pode ser posterior à data final." });
    if (input.type === "daily" && periodStart !== periodEnd) throw new TRPCError({ code: "BAD_REQUEST", message: "Um relatório diário deve ter a mesma data inicial e final." });
    if (!input.buffer.length || input.buffer.length > MAX_OCIOSITY_FILE_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "O ficheiro deve ter entre 1 byte e 20 MB." });
    const processed = await processOciosityWorkbook(input.buffer);
    const filename = makeOciosityFilename(input.type, periodStart, periodEnd);
    const id = randomUUID();
    const rawPath = `${userId}/ociosity/${id}/original.xlsx`;
    const processedPath = `${userId}/ociosity/${id}/${filename}`;
    const store = storage();
    const rawUpload = await store.upload(rawPath, input.buffer, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
    if (rawUpload.error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o ficheiro original." });
    const processedUpload = await store.upload(processedPath, processed.buffer, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
    if (processedUpload.error) {
      await store.remove([rawPath]);
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar o relatório processado." });
    }
    try {
      const database = await db();
      const [report] = await database.insert(ociosityReports).values({ id, userId, filename, type: input.type, rawFileUrl: rawPath, processedFileUrl: processedPath, periodStart, periodEnd }).returning();
      const signed = await store.createSignedUrl(processedPath, SIGNED_URL_TTL_SECONDS, { download: filename });
      if (signed.error || !signed.data?.signedUrl) throw new Error("Falha ao gerar ligação de download");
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
};
