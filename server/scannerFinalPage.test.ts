import { describe, expect, it } from "vitest";
import {
  initialScannerPageRect,
  resizeScannerPageRect,
  scannerPageRasterScale,
  SCANNER_PAGE_HEIGHT,
  SCANNER_PAGE_WIDTH,
} from "../client/src/lib/scannerFinalPage";

describe("Scanner A4 final layout", () => {
  it("centers the full image inside the printable A4 area while preserving its aspect ratio", () => {
    const rect = initialScannerPageRect(4000, 3000);
    expect(rect.x + rect.width / 2).toBeCloseTo(SCANNER_PAGE_WIDTH / 2);
    expect(rect.y + rect.height / 2).toBeCloseTo(SCANNER_PAGE_HEIGHT / 2);
    expect(rect.width / rect.height).toBeCloseTo(4 / 3);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(SCANNER_PAGE_WIDTH);
    expect(rect.y + rect.height).toBeLessThanOrEqual(SCANNER_PAGE_HEIGHT);
  });

  it("supports expanding and shrinking from a corner without crossing the A4 edges", () => {
    const initial = { x: 300, y: 400, width: 500, height: 700 };
    const expanded = resizeScannerPageRect(initial, "se", 120, 90);
    expect(expanded).toEqual({ x: 300, y: 400, width: 620, height: 790 });
    const shrunk = resizeScannerPageRect(expanded, "nw", 80, 60);
    expect(shrunk).toEqual({ x: 380, y: 460, width: 540, height: 730 });

    const atBounds = resizeScannerPageRect(initial, "nw", -1000, -1000);
    expect(atBounds.x).toBe(0);
    expect(atBounds.y).toBe(0);
    expect(atBounds.x + atBounds.width).toBeLessThanOrEqual(SCANNER_PAGE_WIDTH);
    expect(atBounds.y + atBounds.height).toBeLessThanOrEqual(SCANNER_PAGE_HEIGHT);
  });

  it("resizes the image by individual edges and maintains a minimum usable size", () => {
    const initial = { x: 200, y: 250, width: 500, height: 600 };
    expect(resizeScannerPageRect(initial, "e", 100, 0).width).toBe(600);
    expect(resizeScannerPageRect(initial, "s", 0, 120).height).toBe(720);
    const tiny = resizeScannerPageRect(initial, "nw", 10000, 10000);
    expect(tiny.width).toBe(48);
    expect(tiny.height).toBe(48);
  });

  it("keeps the exported A4 canvas near 300 DPI and caps extreme image dimensions", () => {
    expect(scannerPageRasterScale(1200, 1700)).toBeGreaterThan(1);
    expect(SCANNER_PAGE_HEIGHT * scannerPageRasterScale(1200, 1700)).toBeLessThanOrEqual(3508);
    expect(scannerPageRasterScale(4000, 6000)).toBeLessThanOrEqual(2);
  });

  it("rejects invalid source dimensions instead of creating a broken sheet", () => {
    expect(() => initialScannerPageRect(0, 10)).toThrow(/dimensões válidas/i);
  });
});
