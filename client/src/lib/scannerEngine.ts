import type { ScanFilter } from "./scannerFilters";

export type Point = { x: number; y: number };
export type ScannerCorners = { topLeftCorner: Point; topRightCorner: Point; bottomRightCorner: Point; bottomLeftCorner: Point };
const cornerNames = ["topLeftCorner", "topRightCorner", "bottomRightCorner", "bottomLeftCorner"] as const;
export function isValidScannerCorners(value: unknown): value is ScannerCorners {
  if (!value || typeof value !== "object") return false;
  const corners = value as Record<string, unknown>;
  return cornerNames.every(name => {
    const point = corners[name];
    if (!point || typeof point !== "object") return false;
    const { x, y } = point as Record<string, unknown>;
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y);
  });
}
type Jscanifier = { findPaperContour(image: unknown): unknown; getCornerPoints(contour: unknown, image?: unknown): ScannerCorners; extractPaper(image: HTMLCanvasElement, width: number, height: number, corners: ScannerCorners): HTMLCanvasElement | null };
type ScannerCore = { applyFilterToCanvas(canvas: HTMLCanvasElement, filter: "text" | "bw"): HTMLCanvasElement };

declare global { interface Window { cv?: { Mat: new () => unknown; imread: (source: HTMLCanvasElement) => unknown; [key: string]: unknown }; jscanify?: new () => Jscanifier } }

let enginePromise: Promise<Jscanifier> | undefined;
let corePromise: Promise<ScannerCore> | undefined;
function loadClassicScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Não foi possível carregar o motor de digitalização."));
    document.head.appendChild(script);
  });
}

export async function loadScannerEngine(): Promise<Jscanifier> {
  if (!enginePromise) enginePromise = (async () => {
    if (typeof window === "undefined") throw new Error("O Scanner precisa ser aberto em um navegador.");
    if (!window.cv) await loadClassicScript("https://unpkg.com/jscanify@1.4.3/src/opencv.js");
    const cv = window.cv as (Window["cv"] & { onRuntimeInitialized?: (() => void) | null }) | undefined;
    if (!cv?.Mat) await new Promise<void>((resolve, reject) => {
      const current = window.cv as (Window["cv"] & { onRuntimeInitialized?: (() => void) | null }) | undefined;
      if (!current) { reject(new Error("OpenCV não foi inicializado.")); return; }
      const prior = current.onRuntimeInitialized;
      current.onRuntimeInitialized = () => { prior?.(); resolve(); };
      window.setTimeout(() => current.Mat ? resolve() : reject(new Error("O OpenCV demorou para inicializar.")), 30000);
    });
    await import("jscanify/client");
    const module = await import("jscanify/client") as { default?: new () => Jscanifier };
    if (!module.default && !window.jscanify) await loadClassicScript("https://unpkg.com/jscanify@1.4.3/src/jscanify.js");
    const Constructor = module.default ?? window.jscanify;
    if (!Constructor) throw new Error("A biblioteca de digitalização não foi carregada.");
    return new Constructor();
  })();
  return enginePromise;
}

export async function detectScannerCorners(canvas: HTMLCanvasElement): Promise<ScannerCorners | null> {
  try {
    const scanner = await loadScannerEngine();
    const cv = window.cv;
    if (!cv) return null;
    const image = cv.imread(canvas);
    try {
      const contour = scanner.findPaperContour(image);
      if (!contour) return null;
      const detected = scanner.getCornerPoints(contour, image);
      return isValidScannerCorners(detected) ? detected : null;
    } finally { (image as { delete?: () => void })?.delete?.(); }
  } catch { return null; }
}

export function mapEditorCornersToPixels(corners: ScannerCorners, viewWidth: number, viewHeight: number, pixelWidth: number, pixelHeight: number): ScannerCorners {
  if (!isValidScannerCorners(corners)) throw new Error("Os quatro cantos do documento não estão prontos. Reposicione a imagem e tente novamente.");
  if (![viewWidth, viewHeight, pixelWidth, pixelHeight].every(value => Number.isFinite(value) && value > 0)) throw new Error("As dimensões da imagem ainda não estão disponíveis.");
  const scaleX = pixelWidth / viewWidth, scaleY = pixelHeight / viewHeight;
  return Object.fromEntries(Object.entries(corners).map(([key, point]) => [key, { x: Math.round(point.x * scaleX), y: Math.round(point.y * scaleY) }])) as ScannerCorners;
}

export function mapDisplayedPointToPixels(point: Point, displayWidth: number, displayHeight: number, pixelWidth: number, pixelHeight: number): Point {
  if (![point.x, point.y, displayWidth, displayHeight, pixelWidth, pixelHeight].every(Number.isFinite) || displayWidth <= 0 || displayHeight <= 0 || pixelWidth <= 0 || pixelHeight <= 0) {
    throw new Error("As dimensões do editor ainda não estão disponíveis.");
  }
  return {
    x: Math.max(0, Math.min(pixelWidth, (point.x / displayWidth) * pixelWidth)),
    y: Math.max(0, Math.min(pixelHeight, (point.y / displayHeight) * pixelHeight)),
  };
}

export async function extractScannerPaper(source: HTMLCanvasElement, corners: ScannerCorners): Promise<HTMLCanvasElement> {
  if (!isValidScannerCorners(corners)) throw new Error("Os quatro cantos do documento não estão prontos.");
  if (!source.width || !source.height) throw new Error("A imagem original ainda não tem dimensões válidas.");
  const scanner = await loadScannerEngine();
  const width = Math.max(1, Math.round(Math.hypot(corners.topRightCorner.x - corners.topLeftCorner.x, corners.topRightCorner.y - corners.topLeftCorner.y)));
  const height = Math.max(1, Math.round(Math.hypot(corners.bottomLeftCorner.x - corners.topLeftCorner.x, corners.bottomLeftCorner.y - corners.topLeftCorner.y)));
  const result = scanner.extractPaper(source, width, height, corners);
  if (!result) throw new Error("Não foi possível retificar a imagem. Ajuste os cantos e tente novamente.");
  return result;
}

export function cloneScannerCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement("canvas"); copy.width = source.width; copy.height = source.height;
  const context = copy.getContext("2d"); if (!context) throw new Error("Não foi possível preservar o recorte original.");
  context.drawImage(source, 0, 0); return copy;
}

export async function renderScannerFilter(original: HTMLCanvasElement, filter: ScanFilter, target: HTMLCanvasElement): Promise<void> {
  target.width = original.width; target.height = original.height;
  const context = target.getContext("2d"); if (!context) throw new Error("Não foi possível renderizar o filtro.");
  context.clearRect(0, 0, target.width, target.height); context.drawImage(original, 0, 0);
  if (filter === "original") return;
  if (filter === "text" || filter === "bw") {
    if (!corePromise) corePromise = import("@jg-stevan/scanner-core/image-processor") as Promise<ScannerCore>;
    (await corePromise).applyFilterToCanvas(target, filter);
    return;
  }
  const image = context.getImageData(0, 0, target.width, target.height), data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i], g = data[i + 1], b = data[i + 2];
    if (filter === "gray") { const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b); r = g = b = gray; }
    else { r = Math.max(0, Math.min(255, (r - 128) * 1.35 + 128)); g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128)); b = Math.max(0, Math.min(255, (b - 128) * 1.35 + 128)); }
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
  context.putImageData(image, 0, 0);
}
