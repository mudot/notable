import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildCompiledOciosityWorkbook,
  extractOciosityReportPeriod,
  findLastDataRow,
  findMissingOciosityDates,
  processOciosityWorkbook,
  sanitizeFilename,
} from "./ociosityService";

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

describe("sanitizeFilename", () => {
  it("removes accents and replaces spaces and unsupported characters", () => {
    expect(sanitizeFilename("Relatório de Ociosidade - 11.12.2026.xlsx"))
      .toBe("Relatorio-de-Ociosidade-11.12.2026.xlsx");
  });
});

async function makeDailyWorkbook(date: string, rowCount = 1) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("OciosidadeReport");
  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = "Relatório de Ociosidade";
  sheet.getCell("F5").value = `Período: ${formatDate(date)} 00:00 à ${formatDate(date)} 23:59`;
  sheet.getCell("B9").value = "Data";
  for (let index = 0; index < rowCount; index++) {
    const row = 10 + index;
    sheet.getCell(row, 2).value = `${date} ${index + 1}`;
    sheet.getCell(row, 8).value = index + 1;
    sheet.getCell(row, 9).value = index + 2;
    sheet.getCell(row, 12).value = index + 3;
    sheet.getCell(row, 13).value = index + 4;
    sheet.getCell(row, 14).value = index + 5;
    sheet.getCell(row, 15).value = index + 6;
    sheet.getCell(row, 17).value = `aux-${date}-${index}`;
    sheet.getCell(row, 18).value = row;
    sheet.getCell(row, 19).value = `keep-${date}-${index}`;
  }
  const lastDataRow = 9 + rowCount;
  sheet.mergeCells(`A${lastDataRow + 3}:G${lastDataRow + 3}`);
  sheet.getCell(`A${lastDataRow + 3}`).value = "Subtotal";
  sheet.mergeCells(`A${lastDataRow + 4}:G${lastDataRow + 4}`);
  sheet.getCell(`A${lastDataRow + 4}`).value = "Total geral";
  const input = Buffer.from(await workbook.xlsx.writeBuffer());
  return (await processOciosityWorkbook(input)).buffer;
}

describe("extractOciosityReportPeriod", () => {
  it("uses column B as the date source and stops at its first empty row", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("F4").value = "Data de emissão: 17/11/2025";
    sheet.getCell("B10").value = "16/11/2025";
    sheet.getCell("B11").value = "16/11/2025";
    sheet.getCell("B13").value = "17/11/2025";
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    expect(findLastDataRow(sheet)).toBe(11);
    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "daily",
      periodStart: "2025-11-16",
      periodEnd: "2025-11-16",
    });
  });

  it("reads an Excel date cell in column B", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("B10").value = new Date(Date.UTC(2025, 10, 16));
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "daily",
      periodStart: "2025-11-16",
      periodEnd: "2025-11-16",
    });
  });

  it("detects a compiled period from different dates in column B", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("B10").value = "01/11/2025";
    sheet.getCell("B11").value = "02/11/2025";
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "compiled",
      periodStart: "2025-11-01",
      periodEnd: "2025-11-02",
    });
  });

  it("detects a daily date from the report header", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("F4").value = "Data de emissão: 19/11/2026";
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "daily",
      periodStart: "2026-11-19",
      periodEnd: "2026-11-19",
    });
  });

  it("treats a same-day period range as daily rather than compiled", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("F5").value = "Período: 19/11/2026 00:00 à 19/11/2026 23:59";
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "daily",
      periodStart: "2026-11-19",
      periodEnd: "2026-11-19",
    });
  });

  it("detects a compiled date range in the period header", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OciosidadeReport");
    sheet.getCell("F5").value = "Período: 01/11/2026 00:00 à 19/11/2026 23:59";
    const input = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(extractOciosityReportPeriod(input)).resolves.toEqual({
      type: "compiled",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-19",
    });
  });
});

describe("compiled Ociosidade reports", () => {
  it("finds missing daily dates in the inclusive monthly range", () => {
    expect(findMissingOciosityDates("2026-11-01", "2026-11-04", ["2026-11-01", "2026-11-02", "2026-11-04"]))
      .toEqual(["2026-11-03"]);
  });

  it("reports missing days clearly before building a compiled workbook", async () => {
    const files = [
      { periodStart: "2026-11-01", buffer: await makeDailyWorkbook("2026-11-01") },
      { periodStart: "2026-11-02", buffer: await makeDailyWorkbook("2026-11-02") },
      { periodStart: "2026-11-04", buffer: await makeDailyWorkbook("2026-11-04") },
    ];
    await expect(buildCompiledOciosityWorkbook("2026-11-01", "2026-11-04", files))
      .rejects.toThrow("Faltam os relatórios diários dos dias 03/11.");
  });

  it("concatenates daily rows, keeps the first header and merges, and recalculates totals", async () => {
    const files = ["2026-11-01", "2026-11-02", "2026-11-03"].map(async date => ({
      periodStart: date,
      buffer: await makeDailyWorkbook(date),
    }));
    const compiled = await buildCompiledOciosityWorkbook("2026-11-01", "2026-11-03", await Promise.all(files));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(compiled.buffer as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("OciosidadeReport")!;

    expect(compiled.lastDataRow).toBe(12);
    expect(compiled.sumRow).toBe(15);
    expect(compiled.totalRow).toBe(16);
    expect(sheet.getCell("A1").value).toBe("Relatório de Ociosidade");
    expect(sheet.getCell("F5").text).toContain("01/11/2026 00:00 à 03/11/2026 23:59");
    expect(sheet.getCell("B10").value).toBe("2026-11-01 1");
    expect(sheet.getCell("B11").value).toBe("2026-11-02 1");
    expect(sheet.getCell("B12").value).toBe("2026-11-03 1");
    expect(sheet.getCell("Q10").value).toBe("aux-2026-11-01-0");
    expect(sheet.getCell("Q12").value).toBe("aux-2026-11-03-0");
    expect(sheet.getCell("H15").value).toEqual({ formula: "SUM(H10:H12)" });
    expect(sheet.getCell("I15").value).toEqual({ formula: "SUM(I10:I12)" });
    expect(sheet.getCell("L15").value).toEqual({ formula: "SUM(L10:L12)" });
    expect(sheet.getCell("M15").value).toEqual({ formula: "SUM(M10:M12)" });
    expect(sheet.getCell("N15").value).toEqual({ formula: "SUM(N10:N12)" });
    expect(sheet.getCell("O15").value).toEqual({ formula: "SUM(O10:O12)" });
    expect(sheet.getCell("H16").value).toEqual({ formula: "SUM(H15:L15)" });
    expect(sheet.getCell("M16").value).toEqual({ formula: "SUM(M15:O15)" });
    expect(sheet.model.merges).toContain("A1:B1");
    expect(sheet.model.merges).toContain("A15:G15");
    expect(sheet.model.merges).toContain("A16:G16");
  });
});

describe("processOciosityWorkbook", () => {
  it("writes styled totals, preserves merged cells and auxiliary columns, and removes strikethrough", async () => {
    const source = new ExcelJS.Workbook();
    const sheet = source.addWorksheet("OciosidadeReport");
    sheet.getCell("B9").value = "Data";
    for (let row = 10; row <= 33; row++) {
      sheet.getCell(row, 2).value = "15/11/2026";
      sheet.getCell(row, 8).value = row;
      sheet.getCell(row, 17).value = `aux-${row}`;
      sheet.getCell(row, 18).value = row;
      sheet.getCell(row, 19).value = `keep-${row}`;
    }
    sheet.getCell("B10").font = { name: "Arial", strike: true };
    sheet.addConditionalFormatting({
      ref: "B10:B33",
      rules: [{ type: "expression", formulae: ["1=1"], priority: 1, style: { font: { strike: true, color: { argb: "FFFF0000" } } } }],
    });
    sheet.getCell("H36").font = { name: "Arial", size: 10 };
    sheet.getCell("H36").border = { top: { style: "hair" } };
    sheet.mergeCells("I36:K36");
    sheet.mergeCells("O36:P36");
    sheet.mergeCells("H37:L37");
    sheet.mergeCells("M37:P37");
    const input = Buffer.from(await source.xlsx.writeBuffer());

    const processed = await processOciosityWorkbook(input);
    const result = new ExcelJS.Workbook();
    await result.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = result.getWorksheet("OciosidadeReport")!;

    expect(processed.lastDataRow).toBe(33);
    expect(output.getCell("H36").value).toEqual({ formula: "SUM(H10:H33)" });
    expect(output.getCell("I36").value).toEqual({ formula: "SUM(I10:I33)" });
    expect(output.getCell("L36").value).toEqual({ formula: "SUM(L10:L33)" });
    expect(output.getCell("M36").value).toEqual({ formula: "SUM(M10:M33)" });
    expect(output.getCell("N36").value).toEqual({ formula: "SUM(N10:N33)" });
    expect(output.getCell("O36").value).toEqual({ formula: "SUM(O10:O33)" });
    expect(output.getCell("H37").value).toEqual({ formula: "SUM(H36:L36)" });
    expect(output.getCell("M37").value).toEqual({ formula: "SUM(M36:O36)" });

    for (const address of ["H36", "I36", "L36", "M36", "N36", "O36", "H37", "M37"]) {
      const cell = output.getCell(address);
      expect(cell.font.bold).toBe(true);
      expect(cell.border.top?.style).toBe("double");
      expect(cell.fill).toMatchObject({ type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } });
      expect(cell.alignment.horizontal).toBe("right");
    }
    expect(output.getCell("B10").font.strike).toBeUndefined();
    const conditionalFormattings = (output as unknown as {
      conditionalFormattings: Array<{ rules: Array<{ style?: { font?: { strike?: boolean; color?: { argb?: string } } } }> }>;
    }).conditionalFormattings;
    expect(conditionalFormattings[0].rules[0].style?.font?.strike).toBeUndefined();
    expect(conditionalFormattings[0].rules[0].style?.font?.color?.argb).toBe("FFFF0000");
    expect(output.getCell("Q33").value).toBe("aux-33");
    expect(output.getCell("R33").value).toBe(33);
    expect(output.getCell("S33").value).toBe("keep-33");
    expect(output.model.merges).toContain("I36:K36");
    expect(output.model.merges).toContain("O36:P36");
    expect(output.model.merges).toContain("H37:L37");
    expect(output.model.merges).toContain("M37:P37");
  });

  it("writes totals in the expected rows and preserves auxiliary columns Q:S", async () => {
    const source = new ExcelJS.Workbook();
    const sheet = source.addWorksheet("OciosidadeReport");
    sheet.getCell("B9").value = "Data";
    for (let row = 10; row <= 465; row++) {
      sheet.getCell(row, 2).value = `2026-11-${String((row % 28) + 1).padStart(2, "0")}`;
      sheet.getCell(row, 17).value = `aux-${row}`;
      sheet.getCell(row, 18).value = row;
      sheet.getCell(row, 19).value = `keep-${row}`;
    }
    const input = Buffer.from(await source.xlsx.writeBuffer());

    const processed = await processOciosityWorkbook(input);
    const result = new ExcelJS.Workbook();
    await result.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = result.getWorksheet("OciosidadeReport")!;

    expect(processed.lastDataRow).toBe(465);
    expect(processed.sumRow).toBe(468);
    expect(processed.totalRow).toBe(469);
    expect(output.getCell("H468").value).toEqual({ formula: "SUM(H10:H465)" });
    expect(output.getCell("I468").value).toEqual({ formula: "SUM(I10:I465)" });
    expect(output.getCell("L468").value).toEqual({ formula: "SUM(L10:L465)" });
    expect(output.getCell("M468").value).toEqual({ formula: "SUM(M10:M465)" });
    expect(output.getCell("N468").value).toEqual({ formula: "SUM(N10:N465)" });
    expect(output.getCell("O468").value).toEqual({ formula: "SUM(O10:O465)" });
    expect(output.getCell("H469").value).toEqual({ formula: "SUM(H468:L468)" });
    expect(output.getCell("M469").value).toEqual({ formula: "SUM(M468:O468)" });
    expect(output.getCell("Q465").value).toBe("aux-465");
    expect(output.getCell("R465").value).toBe(465);
    expect(output.getCell("S465").value).toBe("keep-465");
  });
});
