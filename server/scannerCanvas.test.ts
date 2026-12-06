import { afterEach, describe, expect, it, vi } from "vitest";
import { drawScannerImage, loadLocalScannerImage } from "../client/src/lib/scannerCanvas";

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
});
