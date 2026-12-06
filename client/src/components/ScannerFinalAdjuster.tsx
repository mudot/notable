import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import {
  initialScannerPageRect,
  resizeScannerPageRect,
  scannerPageRasterScale,
  SCANNER_PAGE_HEIGHT,
  SCANNER_PAGE_WIDTH,
  type ScannerPageRect,
  type ScannerResizeHandle,
} from "@/lib/scannerFinalPage";

const handles: { id: ScannerResizeHandle; x: (r: ScannerPageRect) => number; y: (r: ScannerPageRect) => number; cursor: string }[] = [
  { id: "nw", x: r => r.x, y: r => r.y, cursor: "nwse-resize" },
  { id: "n", x: r => r.x + r.width / 2, y: r => r.y, cursor: "ns-resize" },
  { id: "ne", x: r => r.x + r.width, y: r => r.y, cursor: "nesw-resize" },
  { id: "e", x: r => r.x + r.width, y: r => r.y + r.height / 2, cursor: "ew-resize" },
  { id: "se", x: r => r.x + r.width, y: r => r.y + r.height, cursor: "nwse-resize" },
  { id: "s", x: r => r.x + r.width / 2, y: r => r.y + r.height, cursor: "ns-resize" },
  { id: "sw", x: r => r.x, y: r => r.y + r.height, cursor: "nesw-resize" },
  { id: "w", x: r => r.x, y: r => r.y + r.height / 2, cursor: "ew-resize" },
];

type DragState = { handle: ScannerResizeHandle; pointerId: number; x: number; y: number; rect: ScannerPageRect };

export default function ScannerFinalAdjuster({ source, onCanvasChange }: {
  source: HTMLCanvasElement;
  onCanvasChange: (canvas: HTMLCanvasElement) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [rect, setRect] = useState(() => initialScannerPageRect(source.width, source.height));
  const [activeHandle, setActiveHandle] = useState<ScannerResizeHandle | null>(null);

  const pagePoint = (clientX: number, clientY: number, box: DOMRect) => {
    if (!box.width || !box.height) return null;
    return {
      x: (clientX - box.left) / box.width * SCANNER_PAGE_WIDTH,
      y: (clientY - box.top) / box.height * SCANNER_PAGE_HEIGHT,
    };
  };
  const beginResize = (event: PointerEvent<SVGGElement>, handle: ScannerResizeHandle) => {
    event.preventDefault();
    event.stopPropagation();
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box) return;
    const point = pagePoint(event.clientX, event.clientY, box);
    if (!point) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    dragRef.current = { handle, pointerId: event.pointerId, ...point, rect };
    setActiveHandle(handle);
  };
  const moveResize = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = pagePoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    if (!point) return;
    setRect(resizeScannerPageRect(drag.rect, drag.handle, point.x - drag.x, point.y - drag.y));
  };
  const endResize = (event: PointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setActiveHandle(null);
  };
  const resizeByKeyboard = (event: KeyboardEvent<SVGGElement>, handle: ScannerResizeHandle) => {
    const step = event.shiftKey ? 50 : 10;
    const delta = { x: event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0, y: event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0 };
    if (!delta.x && !delta.y) return;
    event.preventDefault();
    setRect(current => resizeScannerPageRect(current, handle, delta.x, delta.y));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const rasterScale = activeHandle ? 1 : scannerPageRasterScale(source.width, source.height);
    canvas.width = Math.round(SCANNER_PAGE_WIDTH * rasterScale);
    canvas.height = Math.round(SCANNER_PAGE_HEIGHT * rasterScale);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      source,
      rect.x * rasterScale,
      rect.y * rasterScale,
      rect.width * rasterScale,
      rect.height * rasterScale,
    );
    onCanvasChange(canvas);
  }, [source, rect, activeHandle, onCanvasChange]);

  return <div style={{ width: "min(100%, 420px)", aspectRatio: "210 / 297", position: "relative", margin: "20px auto", background: "#fff", boxShadow: "0 8px 26px #0003", overflow: "visible" }}>
    <canvas ref={canvasRef} width={SCANNER_PAGE_WIDTH} height={SCANNER_PAGE_HEIGHT} aria-label="Prévia A4 com ajuste final da imagem" style={{ position: "absolute", inset: 0, display: "block", width: "100%", height: "100%" }} />
    <svg viewBox={`0 0 ${SCANNER_PAGE_WIDTH} ${SCANNER_PAGE_HEIGHT}`} preserveAspectRatio="none" role="group" aria-label="Redimensionar imagem na folha A4" onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", overflow: "visible" }}>
      <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} fill="rgba(80,70,210,.04)" stroke="#6558d3" strokeWidth={3} vectorEffect="non-scaling-stroke" pointerEvents="none" />
      {handles.map(handle => <g key={handle.id} role="button" tabIndex={0} onKeyDown={event => resizeByKeyboard(event, handle.id)} onPointerDown={event => beginResize(event, handle.id)} style={{ cursor: handle.cursor }} aria-label={`Redimensionar pela alça ${handle.id}`}>
        <circle cx={handle.x(rect)} cy={handle.y(rect)} r={66} fill="#fff" stroke="#6558d3" strokeWidth={6} vectorEffect="non-scaling-stroke" />
      </g>)}
    </svg>
  </div>;
}
