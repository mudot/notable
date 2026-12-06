import { canvasFilter, resizedDimensions, type ScanFilter } from "./scannerFilters";

export type ScannerCanvasDimensions = {
  naturalWidth: number;
  naturalHeight: number;
  canvasWidth: number;
  canvasHeight: number;
};

export function loadLocalScannerImage(file: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(file);

  return new Promise((resolve, reject) => {
    const image = new Image();
    const releaseObjectUrl = () => URL.revokeObjectURL(objectUrl);

    image.onload = () => {
      releaseObjectUrl();
      resolve(image);
    };
    image.onerror = () => {
      releaseObjectUrl();
      reject(new Error("Não foi possível carregar a imagem selecionada."));
    };

    try {
      image.src = objectUrl;
    } catch (error) {
      releaseObjectUrl();
      reject(error);
    }
  });
}

export function drawScannerImage(
  image: HTMLImageElement,
  filter: ScanFilter,
  canvas: HTMLCanvasElement,
  maxDimension = 2000,
): ScannerCanvasDimensions {
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) {
    throw new Error("A imagem carregada não possui dimensões válidas.");
  }

  const dimensions = resizedDimensions(naturalWidth, naturalHeight, maxDimension);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Não foi possível inicializar o canvas do Scanner.");

  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  context.filter = canvasFilter(filter);
  context.drawImage(image, 0, 0, dimensions.width, dimensions.height);
  context.filter = "none";

  return {
    naturalWidth,
    naturalHeight,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
  };
}

export function drawCanvasWithFilter(
  source: HTMLCanvasElement,
  filter: ScanFilter,
  target: HTMLCanvasElement,
): void {
  if (!source.width || !source.height) {
    throw new Error("A imagem retificada não possui dimensões válidas.");
  }

  const context = target.getContext("2d");
  if (!context) throw new Error("Não foi possível inicializar o canvas final do Scanner.");

  target.width = source.width;
  target.height = source.height;
  context.filter = canvasFilter(filter);
  context.drawImage(source, 0, 0, target.width, target.height);
  context.filter = "none";
}
