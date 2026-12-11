import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { processOciosityWorkbook } from "./ociosityService";

describe("processOciosityWorkbook", () => {
  it("writes totals at the confirmed compiled-report rows and preserves Q:S", async () => {
    const source = new ExcelJS.Workbook();
    const sheet = source.addWorksheet("OciosidadeReport");
    sheet.getCell("C9").value = "Data";
    for (let row = 10; row <= 465; row++) {
      sheet.getCell(row, 3).value = `2026-11-${String((row % 28) + 1).padStart(2, "0")}`;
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
