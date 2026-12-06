export const SCANNER_PAGE_WIDTH = 1240;
export const SCANNER_PAGE_HEIGHT = 1754;
const MAX_PAGE_RASTER_HEIGHT = 3508;
const PAGE_MARGIN_RATIO = 0.84;
export type ScannerPageRect = { x: number; y: number; width: number; height: number };
export type ScannerResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export function initialScannerPageRect(sourceWidth: number, sourceHeight: number): ScannerPageRect {
  if (![sourceWidth, sourceHeight].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error("A imagem retificada não possui dimensões válidas.");
  }
  const fit = Math.min(
    SCANNER_PAGE_WIDTH * PAGE_MARGIN_RATIO / sourceWidth,
    SCANNER_PAGE_HEIGHT * PAGE_MARGIN_RATIO / sourceHeight,
  );
  const width = sourceWidth * fit;
  const height = sourceHeight * fit;
  return { x: (SCANNER_PAGE_WIDTH - width) / 2, y: (SCANNER_PAGE_HEIGHT - height) / 2, width, height };
}

export function resizeScannerPageRect(
  original: ScannerPageRect,
  handle: ScannerResizeHandle,
  deltaX: number,
  deltaY: number,
): ScannerPageRect {
  const minimum = 48;
  let { x, y, width, height } = original;
  if (handle.includes("w")) {
    const right = x + width;
    x = Math.max(0, Math.min(right - minimum, x + deltaX));
    width = right - x;
  }
  if (handle.includes("e")) width = Math.max(minimum, Math.min(SCANNER_PAGE_WIDTH - x, width + deltaX));
  if (handle.includes("n")) {
    const bottom = y + height;
    y = Math.max(0, Math.min(bottom - minimum, y + deltaY));
    height = bottom - y;
  }
  if (handle.includes("s")) height = Math.max(minimum, Math.min(SCANNER_PAGE_HEIGHT - y, height + deltaY));
  return { x, y, width, height };
}

export function scannerPageRasterScale(sourceWidth: number, sourceHeight: number): number {
  const initial = initialScannerPageRect(sourceWidth, sourceHeight);
  const preserveNatural = Math.max(sourceWidth / initial.width, sourceHeight / initial.height, 1);
  return Math.min(preserveNatural, MAX_PAGE_RASTER_HEIGHT / SCANNER_PAGE_HEIGHT);
}
