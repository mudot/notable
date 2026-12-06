import { afterEach, describe, expect, it, vi } from "vitest";
import { extractScannerPaper, mapEditorCornersToPixels, renderScannerFilter, type ScannerCorners } from "../client/src/lib/scannerEngine";

const filterMock = vi.hoisted(() => vi.fn((canvas: HTMLCanvasElement, filter: "text" | "bw") => { (canvas as unknown as { selected: string }).selected = filter; return canvas; }));
const extractMock = vi.hoisted(() => vi.fn());
vi.mock("jscanify/client", () => ({ default: class { extractPaper(...args: unknown[]) { return extractMock(...args); } findPaperContour() { return null; } getCornerPoints() { return null; } } }));
vi.mock("@jg-stevan/scanner-core/image-processor", () => ({ applyFilterToCanvas: filterMock }));

afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });
const corners: ScannerCorners = { topLeftCorner: { x: 1, y: 2 }, topRightCorner: { x: 9, y: 2 }, bottomRightCorner: { x: 9, y: 8 }, bottomLeftCorner: { x: 1, y: 8 } };
describe("Scanner engine helpers", () => {
  it("uses the dynamically mocked jscanify client to extract the selected quadrilateral", async () => {
    vi.stubGlobal("window", { cv: { Mat: class {} } });
    const output = { width: 8, height: 6 } as HTMLCanvasElement; extractMock.mockReturnValue(output);
    const source = { width: 20, height: 20 } as HTMLCanvasElement;
    const result = await extractScannerPaper(source, corners);
    expect(result).toBe(output); expect(extractMock).toHaveBeenCalledWith(source, 8, 6, corners);
  });
  it("maps SVG editor coordinates into source canvas pixels", () => {
    expect(mapEditorCornersToPixels(corners, 10, 10, 200, 100)).toEqual({ topLeftCorner: { x: 20, y: 20 }, topRightCorner: { x: 180, y: 20 }, bottomRightCorner: { x: 180, y: 80 }, bottomLeftCorner: { x: 20, y: 80 } });
  });
  it("applies scanner-core text/bw presets to a fresh target canvas", async () => {
    const context = { clearRect: vi.fn(), drawImage: vi.fn(), getImageData: vi.fn(), putImageData: vi.fn() };
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
    const original = { width: 120, height: 80 } as HTMLCanvasElement;
    const target = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
    await renderScannerFilter(original, "text", target);
    expect(target.width).toBe(120); expect(target.height).toBe(80);
    expect(context.drawImage).toHaveBeenCalledWith(original, 0, 0);
    expect(filterMock).toHaveBeenCalledWith(target, "text");
  });
  it("preserves the unmodified canvas for Original without loading scanner-core", async () => {
    const context = { clearRect: vi.fn(), drawImage: vi.fn() };
    const original = { width: 15, height: 12 } as HTMLCanvasElement;
    const target = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
    await renderScannerFilter(original, "original", target);
    expect(target.width).toBe(15); expect(context.drawImage).toHaveBeenCalledWith(original, 0, 0);
    expect(filterMock).not.toHaveBeenCalled();
  });
});
