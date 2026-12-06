import { afterEach, describe, expect, it, vi } from "vitest";
import { drawCanvasWithFilter, drawScannerImage, loadLocalScannerImage } from "../client/src/lib/scannerCanvas";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Scanner local image rendering", () => {
  it("draws with natural dimensions and caps the canvas at 2000px", () => {
    const context = { filter: "", drawImage: vi.fn() };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
    } as unknown as HTMLCanvasElement;
    const image = {
      naturalWidth: 4000,
      naturalHeight: 3000,
      width: 400,
      height: 300,
    } as HTMLImageElement;

    const dimensions = drawScannerImage(image, "gray", canvas);

    expect(dimensions).toEqual({
      naturalWidth: 4000,
      naturalHeight: 3000,
      canvasWidth: 2000,
      canvasHeight: 1500,
    });
    expect(canvas.width).toBe(2000);
    expect(canvas.height).toBe(1500);
    expect(context.drawImage).toHaveBeenCalledWith(image, 0, 0, 2000, 1500);
    expect(context.filter).toBe("none");
  });

  it("can draw a separate full-resolution canvas for the final perspective crop", () => {
    const context = { filter: "", drawImage: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) } as unknown as HTMLCanvasElement;
    const image = { naturalWidth: 4032, naturalHeight: 3024, width: 4032, height: 3024 } as HTMLImageElement;

    const dimensions = drawScannerImage(image, "original", canvas, Number.POSITIVE_INFINITY);

    expect(dimensions).toEqual({ naturalWidth: 4032, naturalHeight: 3024, canvasWidth: 4032, canvasHeight: 3024 });
    expect(context.drawImage).toHaveBeenCalledWith(image, 0, 0, 4032, 3024);
  });

  it("waits for the local Object URL image to load and releases the URL", async () => {
    const file = new Blob(["image-bytes"], { type: "image/png" });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:scanner-preview");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL");

    class MockImage {
      naturalWidth = 640;
      naturalHeight = 480;
      width = 640;
      height = 480;
      onload: ((this: GlobalEventHandlers, event: Event) => unknown) | null = null;
      onerror: ((this: GlobalEventHandlers, event: Event) => unknown) | null = null;
      set src(value: string) {
        expect(value).toBe("blob:scanner-preview");
        queueMicrotask(() => this.onload?.call(this as unknown as GlobalEventHandlers, new Event("load")));
      }
    }
    vi.stubGlobal("Image", MockImage);

    const image = await loadLocalScannerImage(file);

    expect(createObjectURL).toHaveBeenCalledWith(file);
    expect(image.naturalWidth).toBe(640);
    expect(image.naturalHeight).toBe(480);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:scanner-preview");
  });

  it("applies the selected filter to a warped canvas without changing its dimensions", () => {
    const filters: string[] = [];
    const context = {
      drawImage: vi.fn(),
      set filter(value: string) { filters.push(value); },
    };
    const source = { width: 1200, height: 800 } as HTMLCanvasElement;
    const target = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
    } as unknown as HTMLCanvasElement;

    drawCanvasWithFilter(source, "bw", target);

    expect(target.width).toBe(1200);
    expect(target.height).toBe(800);
    expect(context.drawImage).toHaveBeenCalledWith(source, 0, 0, 1200, 800);
    expect(filters).toEqual(["grayscale(1) contrast(2)", "none"]);
  });
});
