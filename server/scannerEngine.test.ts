import { afterEach, describe, expect, it, vi } from "vitest";
import { detectScannerCorners, extractScannerPaper, isValidScannerCorners, mapDisplayedPointToPixels, mapEditorCornersToPixels, renderScannerFilter, type ScannerCorners } from "../client/src/lib/scannerEngine";

const filterMock = vi.hoisted(() => vi.fn((canvas: HTMLCanvasElement, filter: "text" | "bw") => { (canvas as unknown as { selected: string }).selected = filter; return canvas; }));
const extractMock = vi.hoisted(() => vi.fn());
const cornerMock = vi.hoisted(() => vi.fn());
const contourMock = vi.hoisted(() => vi.fn());
vi.mock("jscanify/client", () => ({ default: class { extractPaper(...args: unknown[]) { return extractMock(...args); } findPaperContour() { return contourMock(); } getCornerPoints() { return cornerMock(); } } }));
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
  it("converts screen coordinates back to natural pixels at any zoom without scaling twice", () => {
    expect(mapDisplayedPointToPixels({ x: 250, y: 125 }, 1000, 750, 4000, 3000)).toEqual({ x: 1000, y: 500 });
    expect(mapDisplayedPointToPixels({ x: 6000, y: 4500 }, 6000, 4500, 4000, 3000)).toEqual({ x: 4000, y: 3000 });
  });
  it("rejects incomplete or non-finite detected corners and skips the SVG/warp path", async () => {
    const incomplete = { ...corners, bottomRightCorner: undefined };
    expect(isValidScannerCorners(incomplete)).toBe(false);
    expect(() => mapEditorCornersToPixels(incomplete as unknown as ScannerCorners, 10, 10, 200, 100)).toThrow(/quatro cantos/i);
    vi.stubGlobal("window", { cv: { Mat: class {}, imread: () => ({ delete: vi.fn() }) } });
    contourMock.mockReturnValue({ contour: true });
    cornerMock.mockReturnValue(incomplete);
    await expect(detectScannerCorners({ width: 20, height: 20 } as HTMLCanvasElement)).resolves.toBeNull();
    expect(extractMock).not.toHaveBeenCalled();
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
