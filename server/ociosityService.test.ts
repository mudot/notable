import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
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

function comparableStyle(style: Partial<ExcelJS.Style>) {
  const normalized = JSON.parse(JSON.stringify(style)) as Record<string, any>;
  if (normalized.numFmt === "General") delete normalized.numFmt;
  if (normalized.alignment) {
    if (normalized.alignment.indent === 0) delete normalized.alignment.indent;
    if (normalized.alignment.shrinkToFit === false) delete normalized.alignment.shrinkToFit;
    if (normalized.alignment.textRotation === 0) delete normalized.alignment.textRotation;
  }
  return normalized;
}

describe("sanitizeFilename", () => {
  it("removes accents and replaces spaces and unsupported characters", () => {
    expect(sanitizeFilename("Relatório de Ociosidade - 11.12.2026.xlsx"))
      .toBe("Relatorio-de-Ociosidade-11.12.2026.xlsx");
  });
});

async function makeDailyWorkbook(date: string, rowCount = 24) {
  const workbook = new ExcelJS.Workbook();
  const reference = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
  await workbook.xlsx.load(reference as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet("OciosidadeReport")!;
  sheet.getCell("F5").value = `Período: ${formatDate(date)} 00:00 à ${formatDate(date)} 23:59`;
  const rows = Math.min(rowCount, 24);
  for (let index = 0; index < rows; index++) {
    const row = 10 + index;
    sheet.getCell(row, 2).value = formatDate(date);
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

  it("concatenates daily rows while moving the original footer and merges to rows 467-469", async () => {
    const dates = Array.from({ length: 19 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`);
    const files = await Promise.all(dates.map(async date => ({
      periodStart: date,
      buffer: await makeDailyWorkbook(date),
    })));
    const compiled = await buildCompiledOciosityWorkbook("2026-11-01", "2026-11-19", files);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(compiled.buffer as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("OciosidadeReport")!;
    const referenceWorkbook = new ExcelJS.Workbook();
    await referenceWorkbook.xlsx.load(await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url)) as unknown as ArrayBuffer);
    const referenceSheet = referenceWorkbook.getWorksheet("OciosidadeReport")!;

    expect(compiled.lastDataRow).toBe(465);
    expect(compiled.sumRow).toBe(468);
    expect(compiled.totalRow).toBe(469);
    expect(sheet.getCell("A1").value).toBe("Relatório Estatístico de Ociosidade");
    expect(sheet.getCell("F5").text).toContain("01/11/2026 00:00 à 19/11/2026 23:59");
    expect(sheet.getCell("H467").value).toBe("Qtd. Veiculos Entrada Rotativo");
    expect(sheet.getCell("B10").value).toBe("01/11/2026");
    expect(sheet.getCell("B34").value).toBe("02/11/2026");
    expect(sheet.getCell("B465").value).toBe("19/11/2026");
    expect(sheet.getCell("Q10").value).toBe("aux-2026-11-01-0");
    expect(sheet.getCell("Q465").value).toBe("aux-2026-11-19-23");
    expect(sheet.getCell("H468").value).toEqual({ formula: "SUM(H10:H465)" });
    expect(sheet.getCell("I468").value).toEqual({ formula: "SUM(I10:I465)" });
    expect(sheet.getCell("L468").value).toEqual({ formula: "SUM(L10:L465)" });
    expect(sheet.getCell("M468").value).toEqual({ formula: "SUM(M10:M465)" });
    expect(sheet.getCell("N468").value).toEqual({ formula: "SUM(N10:N465)" });
    expect(sheet.getCell("O468").value).toEqual({ formula: "SUM(O10:O465)" });
    expect(sheet.getCell("H469").value).toEqual({ formula: "SUM(H468:L468)" });
    expect(sheet.getCell("M469").value).toEqual({ formula: "SUM(M468:O468)" });
    expect(sheet.getCell("H467").font).toEqual(referenceSheet.getCell("H35").font);
    expect(sheet.getCell("H467").border).toEqual(referenceSheet.getCell("H35").border);
    expect(sheet.getCell("H467").fill).toEqual(referenceSheet.getCell("H35").fill);
    expect(sheet.getCell("H468").font).toEqual(referenceSheet.getCell("H36").font);
    expect(sheet.getCell("H468").border).toEqual(referenceSheet.getCell("H36").border);
    expect(sheet.getCell("H468").fill).toEqual(referenceSheet.getCell("H36").fill);
    expect(sheet.getCell("H469").font).toEqual(referenceSheet.getCell("H37").font);
    expect(sheet.getCell("H469").border).toEqual(referenceSheet.getCell("H37").border);
    expect(sheet.getCell("H469").fill).toEqual(referenceSheet.getCell("H37").fill);

    const expectedMerges = [
      "A1:O1", "C3:E3", "F3:I3", "C4:E4", "F4:I4", "C5:E5", "F5:I5", "C6:E6", "F6:I6", "B9:C9", "E9:F9", "I9:K9", "O9:P9",
      ...Array.from({ length: 456 }, (_, index) => {
        const row = index + 10;
        return [`B${row}:C${row}`, `E${row}:F${row}`, `I${row}:K${row}`, `O${row}:P${row}`];
      }).flat(),
      "I467:K467", "O467:P467", "I468:K468", "O468:P468", "H469:L469", "M469:P469",
    ].sort();
    expect([...sheet.model.merges].sort()).toEqual(expectedMerges);
  }, 20_000);
});

describe("processOciosityWorkbook", () => {
  it("reapplies header styles after reopening the serialized workbook and logs the final buffer styles", async () => {
    const input = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(input as unknown as ArrayBuffer);
    const sourceSheet = source.getWorksheet("OciosidadeReport")!;
    sourceSheet.getCell("E9").font = { ...sourceSheet.getCell("E9").font, italic: true };
    sourceSheet.getCell("Q9").font = { ...sourceSheet.getCell("Q9").font, strike: true };
    sourceSheet.getCell("R9").font = { ...sourceSheet.getCell("R9").font, strike: true };
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    try {
      const processed = await processOciosityWorkbook(Buffer.from(await source.xlsx.writeBuffer()));
      const outputWorkbook = new ExcelJS.Workbook();
      await outputWorkbook.xlsx.load(processed.buffer as unknown as ArrayBuffer);
      const output = outputWorkbook.getWorksheet("OciosidadeReport")!;
      for (const address of ["E9", "F9", "Q9", "R9"]) {
        const cell = output.getCell(address);
        expect(cell.font.bold).toBe(true);
        expect(cell.font.italic ?? false).toBe(false);
        expect(cell.font.strike ?? false).toBe(false);
        expect(cell.alignment.wrapText).toBe(true);
        expect(cell.alignment.horizontal).toBe("center");
      }

      const logCall = infoSpy.mock.calls.find(([message]) => message === "[Ociosidade] Estilos dos cabeçalhos imediatamente antes da gravação final:");
      expect(logCall).toBeDefined();
      const loggedStyles = logCall?.[1] as Record<string, { bold: boolean; italic: boolean; strike: boolean; alignment: ExcelJS.Alignment }>;
      for (const address of ["E9", "F9", "Q9", "R9"]) {
        expect(loggedStyles[address]).toMatchObject({ bold: true, italic: false, strike: false });
        expect(loggedStyles[address].alignment).toMatchObject({ horizontal: "center", wrapText: true });
      }
    } finally {
      infoSpy.mockRestore();
    }
  });

  it("restores the full reference layout on a styleless raw workbook without changing values or Q:S", async () => {
    const reference = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(reference as unknown as ArrayBuffer);
    const sheet = source.getWorksheet("OciosidadeReport")!;
    for (const merge of [...sheet.model.merges]) sheet.unMergeCells(merge);
    for (let row = 1; row <= 37; row++) {
      for (let column = 1; column <= 19; column++) sheet.getCell(row, column).style = {};
    }
    for (const [row, label] of [[3, "Nome da Garagem:"], [4, "Emissão:"], [5, "Período:"], [6, "Vagas consideradas (TODOS) :"]] as const) {
      sheet.getCell(row, 1).value = label;
      sheet.getCell(row, 3).value = null;
    }
    for (let row = 34; row <= 37; row++) {
      for (let column = 1; column <= 19; column++) sheet.getCell(row, column).value = null;
    }
    for (let index = 0; index < 24; index++) {
      const row = 10 + index;
      sheet.getCell(row, 2).value = "15/11/2026";
      sheet.getCell(row, 8).value = index + 1;
      sheet.getCell(row, 17).value = `q-${index}`;
      sheet.getCell(row, 18).value = `r-${index}`;
      sheet.getCell(row, 19).value = `s-${index}`;
    }
    const sourceValues = new Map<string, ExcelJS.CellValue>();
    for (let row = 1; row <= 33; row++) {
      for (let column = 1; column <= 19; column++) {
        const cell = sheet.getCell(row, column);
        if (cell.value !== null && cell.value !== undefined && !(row >= 3 && row <= 6 && column <= 5)) {
          sourceValues.set(cell.address, cell.value);
        }
      }
    }

    const processed = await processOciosityWorkbook(Buffer.from(await source.xlsx.writeBuffer()));
    const outputWorkbook = new ExcelJS.Workbook();
    await outputWorkbook.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = outputWorkbook.getWorksheet("OciosidadeReport")!;
    const templateWorkbook = new ExcelJS.Workbook();
    await templateWorkbook.xlsx.load(reference as unknown as ArrayBuffer);
    const template = templateWorkbook.getWorksheet("OciosidadeReport")!;

    for (const address of ["A1", "C3", "F3", "C4", "F4", "C5", "F5", "C6", "F6", "H35", "H36", "H37"]) {
      expect(comparableStyle(output.getCell(address).style)).toEqual(comparableStyle(template.getCell(address).style));
    }
    for (let column = 1; column <= 19; column++) {
      const letter = output.getColumn(column).letter;
      expect(comparableStyle(output.getCell(`${letter}9`).style)).toEqual(comparableStyle(template.getCell(`${letter}9`).style));
      for (let row = 10; row <= 33; row++) {
        expect(comparableStyle(output.getCell(row, column).style)).toEqual(comparableStyle(template.getCell(10, column).style));
      }
    }
    for (const address of ["E9", "F9", "Q9", "R9"]) {
      const outputCell = output.getCell(address);
      const referenceCell = template.getCell(address);
      expect(outputCell.font.bold).toBe(true);
      expect(outputCell.font.italic ?? false).toBe(false);
      expect(outputCell.font.strike ?? false).toBe(false);
      expect(outputCell.alignment.wrapText).toBe(true);
      expect(outputCell.alignment.horizontal).toBe("center");
      expect(comparableStyle(outputCell.style)).toEqual(comparableStyle(referenceCell.style));



    }
    expect(output.model.merges).toContain("E9:F9");
    for (let row = 35; row <= 37; row++) {
      for (let column = 1; column <= 19; column++) {
        expect(comparableStyle(output.getCell(row, column).style)).toEqual(comparableStyle(template.getCell(row, column).style));
      }
    }
    expect(output.getCell("A3").value).toBeNull();
    expect(output.getCell("A4").value).toBeNull();
    expect(output.getCell("A5").value).toBeNull();
    expect(output.getCell("A6").value).toBeNull();
    expect(output.getCell("C3").value).toBe("Nome da Garagem:");
    expect(output.getCell("C4").value).toBe("Emissão:");
    expect(output.getCell("C5").value).toBe("Período:");
    expect(output.getCell("C6").value).toBe("Vagas consideradas (TODOS) :");
    for (const address of ["F3", "F4", "F5", "F6"]) {
      expect(output.getCell(address).value).toEqual(template.getCell(address).value);
    }
    expect(output.getCell("H36").value).toEqual({ formula: "SUM(H10:H33)" });
    expect(output.getCell("H37").value).toEqual({ formula: "SUM(H36:L36)" });
    expect(output.getCell("D10").numFmt).toBe(template.getCell("D10").numFmt);
    expect(output.getCell("H9").font.bold).toBe(template.getCell("H9").font.bold);
    expect(output.getCell("H9").font.color).toEqual(template.getCell("H9").font.color);
    for (const [address, templateAddress] of [["H9", "H9"], ["H35", "H35"], ["H36", "H36"], ["H37", "H37"]]) {
      expect(output.getCell(address).fill.fgColor?.argb).toBe(template.getCell(templateAddress).fill.fgColor?.argb);
    }
    for (const [address, value] of sourceValues) expect(output.getCell(address).value).toEqual(value);
    expect(output.getCell("Q33").value).toBe("q-23");
    expect(output.getCell("R33").value).toBe("r-23");
    expect(output.getCell("S33").value).toBe("s-23");
    expect([...output.model.merges].sort()).toEqual([...template.model.merges].sort());
  });

  it("creates styled total rows for a raw workbook without the original footer", async () => {
    const reference = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(reference as unknown as ArrayBuffer);
    const sheet = source.getWorksheet("OciosidadeReport")!;
    for (const merge of [...sheet.model.merges]) {
      const [startAddress] = merge.split(":");
      if (sheet.getCell(startAddress).row > 33) sheet.unMergeCells(merge);
    }
    for (let row = 34; row <= 37; row++) {
      const target = sheet.getRow(row);
      for (let column = 1; column <= 19; column++) {
        target.getCell(column).value = null;
        target.getCell(column).style = {};
      }
    }
    for (let index = 0; index < 24; index++) {
      sheet.getCell(10 + index, 2).value = `15/11/2026`;
      sheet.getCell(10 + index, 8).value = index + 1;
      sheet.getCell(10 + index, 9).value = index + 2;
      sheet.getCell(10 + index, 12).value = index + 3;
      sheet.getCell(10 + index, 13).value = index + 4;
      sheet.getCell(10 + index, 14).value = index + 5;
      sheet.getCell(10 + index, 15).value = index + 6;
      sheet.getCell(10 + index, 17).value = `extra-q-${index}`;
      sheet.getCell(10 + index, 18).value = `extra-r-${index}`;
      sheet.getCell(10 + index, 19).value = `extra-s-${index}`;
    }

    const processed = await processOciosityWorkbook(Buffer.from(await source.xlsx.writeBuffer()));
    const result = new ExcelJS.Workbook();
    await result.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = result.getWorksheet("OciosidadeReport")!;
    const templateWorkbook = new ExcelJS.Workbook();
    await templateWorkbook.xlsx.load(reference as unknown as ArrayBuffer);
    const templateSheet = templateWorkbook.getWorksheet("OciosidadeReport")!;
    const headerValues: Record<string, string> = {
      H35: "Qtd. Veiculos Entrada Rotativo",
      I35: "Qtd. Veiculos Entrada Credenciado",
      L35: "Qtd. Veiculos Entrada Mensalista",
      M35: "Qtd. Veiculos Saida Rotativo",
      N35: "Qtd. Veiculos Saida Credenciado",
      O35: "Qtd. Veiculos Saida Mensalista",
    };
    for (const [address, value] of Object.entries(headerValues)) {
      expect(output.getCell(address).value).toBe(value);
      expect(comparableStyle(output.getCell(address).style)).toEqual(comparableStyle(templateSheet.getCell(address).style));
    }
    for (const [address, formula] of Object.entries({
      H36: "SUM(H10:H33)", I36: "SUM(I10:I33)", L36: "SUM(L10:L33)",
      M36: "SUM(M10:M33)", N36: "SUM(N10:N33)", O36: "SUM(O10:O33)",
      H37: "SUM(H36:L36)", M37: "SUM(M36:O36)",
    })) {
      expect(output.getCell(address).value).toEqual({ formula });
      const templateAddress = address === "H37" || address === "M37" ? address : address.replace(/\d+$/, "36");
      expect(comparableStyle(output.getCell(address).style)).toEqual(comparableStyle(templateSheet.getCell(templateAddress).style));
    }
    expect(output.getCell("Q33").value).toBe("extra-q-23");
    expect(output.getCell("R33").value).toBe("extra-r-23");
    expect(output.getCell("S33").value).toBe("extra-s-23");
    expect(output.model.merges).toEqual(expect.arrayContaining([
      "I35:K35", "O35:P35", "I36:K36", "O36:P36", "H37:L37", "M37:P37",
    ]));
    expect(processed.sumRow).toBe(36);
    expect(processed.totalRow).toBe(37);
  });

  it("restores every existing footer style from the template without changing its labels or formulas", async () => {
    const reference = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(reference as unknown as ArrayBuffer);
    const sourceSheet = source.getWorksheet("OciosidadeReport")!;
    const expectedLabels = ["H35", "I35", "L35", "M35", "N35", "O35"].map(address => sourceSheet.getCell(address).value);
    const expectedFormulas = ["H36", "I36", "L36", "M36", "N36", "O36", "H37", "M37"]
      .map(address => sourceSheet.getCell(address).value);
    for (let row = 35; row <= 37; row++) {
      for (let column = 1; column <= 19; column++) sourceSheet.getCell(row, column).style = {};
    }

    const processed = await processOciosityWorkbook(Buffer.from(await source.xlsx.writeBuffer()));
    const outputWorkbook = new ExcelJS.Workbook();
    await outputWorkbook.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = outputWorkbook.getWorksheet("OciosidadeReport")!;
    const templateWorkbook = new ExcelJS.Workbook();
    await templateWorkbook.xlsx.load(reference as unknown as ArrayBuffer);
    const template = templateWorkbook.getWorksheet("OciosidadeReport")!;
    for (let row = 35; row <= 37; row++) {
      for (let column = 1; column <= 19; column++) {
        expect(comparableStyle(output.getCell(row, column).style)).toEqual(comparableStyle(template.getCell(row, column).style));
      }
    }
    expect(["H35", "I35", "L35", "M35", "N35", "O35"].map(address => output.getCell(address).value)).toEqual(expectedLabels);
    expect(["H36", "I36", "L36", "M36", "N36", "O36", "H37", "M37"]
      .map(address => output.getCell(address).value)).toEqual(expectedFormulas);
  });

  it("preserves the reference header values, formulas, styles, merges, and non-target cell values", async () => {
    const input = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(input as unknown as ArrayBuffer);
    const original = source.getWorksheet("OciosidadeReport")!;

    const processed = await processOciosityWorkbook(Buffer.from(input));
    const result = new ExcelJS.Workbook();
    await result.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = result.getWorksheet("OciosidadeReport")!;
    const headerCells = ["H35", "I35", "L35", "M35", "N35", "O35"];
    const sumCells = ["H36", "I36", "L36", "M36", "N36", "O36"];
    const formulaCells = [...sumCells, "H37", "M37"];

    expect(processed.lastDataRow).toBe(33);
    expect(processed.sumRow).toBe(36);
    expect(processed.totalRow).toBe(37);
    for (const address of headerCells) expect(output.getCell(address).value).toEqual(original.getCell(address).value);
    for (const address of formulaCells) {
      expect(output.getCell(address).value?.formula).toBe(original.getCell(address).value?.formula);
      expect(output.getCell(address).font).toEqual(original.getCell(address).font);
      expect(output.getCell(address).border).toEqual(original.getCell(address).border);
      expect(output.getCell(address).fill).toEqual(original.getCell(address).fill);
    }
    expect(output.model.merges).toEqual(original.model.merges);

    const updatedAnchors = new Set(formulaCells);
    for (let row = 1; row <= original.rowCount; row++) {
      for (let column = 1; column <= original.columnCount; column++) {
        const sourceCell = original.getCell(row, column);
        const anchor = sourceCell.isMerged ? sourceCell.master.address : sourceCell.address;
        const outputCell = output.getCell(row, column);
        expect(comparableStyle(outputCell.style)).toEqual(comparableStyle(sourceCell.style));
        if (!updatedAnchors.has(anchor)) expect(outputCell.value).toEqual(sourceCell.value);
      }
    }
  });

  it("removes only strikethrough from data styles and conditional rules touching data", async () => {
    const reference = await readFile(new URL("./fixtures/ocioso-reference-daily.xlsx", import.meta.url));
    const source = new ExcelJS.Workbook();
    await source.xlsx.load(reference as unknown as ArrayBuffer);
    const sheet = source.getWorksheet("OciosidadeReport")!;
    const originalDataFont = { ...sheet.getCell("B10").font };
    sheet.getCell("B10").font = { ...originalDataFont, strike: true };
    const preservedDataFont = { ...originalDataFont };
    sheet.getCell("H35").font = { ...sheet.getCell("H35").font, strike: true };
    sheet.addConditionalFormatting({
      ref: "B10:B33",
      rules: [{ type: "expression", formulae: ["1=1"], priority: 1, style: { font: { strike: true, color: { argb: "FFFF0000" } } } }],
    });
    sheet.addConditionalFormatting({
      ref: "H35:H35",
      rules: [{ type: "expression", formulae: ["1=1"], priority: 2, style: { font: { strike: true, color: { argb: "FF0000FF" } } } }],
    });

    const input = Buffer.from(await source.xlsx.writeBuffer());
    const processed = await processOciosityWorkbook(input);
    const outputWorkbook = new ExcelJS.Workbook();
    await outputWorkbook.xlsx.load(processed.buffer as unknown as ArrayBuffer);
    const output = outputWorkbook.getWorksheet("OciosidadeReport")!;
    expect(output.getCell("B10").font).toEqual(preservedDataFont);
    expect(output.getCell("H35").font.strike).toBeUndefined();
    const conditionalFormattings = (output as unknown as {
      conditionalFormattings: Array<{
        rules: Array<{ style?: { font?: { strike?: boolean; color?: { argb?: string } } } }>;
      }>;
    }).conditionalFormattings;
    expect(conditionalFormattings[0].rules[0].style?.font?.strike).toBeUndefined();
    expect(conditionalFormattings[0].rules[0].style?.font?.color?.argb).toBe("FFFF0000");
    expect(conditionalFormattings[1].rules[0].style?.font?.strike).toBe(true);
    expect(conditionalFormattings[1].rules[0].style?.font?.color?.argb).toBe("FF0000FF");
  });
});
