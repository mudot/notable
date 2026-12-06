import { useEffect, useRef, useState } from "react";
import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import { isValidScannerCorners, mapDisplayedPointToPixels, type ScannerCorners } from "@/lib/scannerEngine";

const names = ["topLeftCorner", "topRightCorner", "bottomRightCorner", "bottomLeftCorner"] as const;
type CornerName = typeof names[number];
export type ScannerZoom = "fit" | "10" | "20" | "50" | "70" | "100" | "120" | "150" | "custom";

type PanDrag = { pointerId: number; clientX: number; clientY: number; panX: number; panY: number };

export function imageCorners(width: number, height: number): ScannerCorners {
  return {
    topLeftCorner: { x: 0, y: 0 },
    topRightCorner: { x: width, y: 0 },
    bottomRightCorner: { x: width, y: height },
    bottomLeftCorner: { x: 0, y: height },
  };
}

export default function ScannerCornerEditor({
  width, height, corners, imageSrc, showSourceImage, zoom, customScale, onZoomChange, onChange, children,
}: {
  width: number;
  height: number;
  corners: ScannerCorners;
  imageSrc: string;
  showSourceImage: boolean;
  zoom: ScannerZoom;
  customScale: number;
  onZoomChange: (scale: number) => void;
  onChange: (corners: ScannerCorners) => void;
  children: ReactNode;
}) {
  const [active, setActive] = useState<CornerName | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const panDragRef = useRef<PanDrag | null>(null);
  const pointsReady = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 && isValidScannerCorners(corners);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const updateSize = () => setViewport({ width: element.clientWidth, height: element.clientHeight });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => setPan({ x: 0, y: 0 }), [zoom]);

  const browserWidth = typeof window === "undefined" ? 800 : window.innerWidth;
  const browserHeight = typeof window === "undefined" ? 600 : window.innerHeight * 0.6;
  const viewportWidth = viewport.width || browserWidth;
  const viewportHeight = viewport.height || browserHeight;
  const fitScale = Math.min(
    1,
    Math.max(1, viewportWidth - 64) / Math.max(width, 1),
    Math.max(1, viewportHeight - 64) / Math.max(height, 1),
  );
  const scale = zoom === "fit" ? fitScale : zoom === "custom" ? customScale : Number(zoom) / 100;

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      const nextScale = Math.max(0.05, Math.min(3, scale * Math.exp(-event.deltaY * 0.001)));
      onZoomChange(nextScale);
    };
    element.addEventListener("wheel", handleWheel, { passive: false, capture: true });
    return () => element.removeEventListener("wheel", handleWheel, true);
  }, [scale, onZoomChange]);

  useEffect(() => {
    const handlePointerMove = (event: globalThis.PointerEvent) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      setPan({ x: drag.panX + event.clientX - drag.clientX, y: drag.panY + event.clientY - drag.clientY });
    };
    const finishPointer = (event: globalThis.PointerEvent) => {
      if (panDragRef.current?.pointerId !== event.pointerId) return;
      panDragRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", finishPointer);
    window.addEventListener("pointercancel", finishPointer);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishPointer);
      window.removeEventListener("pointercancel", finishPointer);
    };
  }, []);

  const pointFromEvent = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return mapDisplayedPointToPixels(
      { x: event.clientX - box.left, y: event.clientY - box.top },
      box.width, box.height, width, height,
    );
  };
  const moveCorner = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!active || !pointsReady) return;
    const point = pointFromEvent(event);
    if (point) onChange({ ...corners, [active]: point });
  };
  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    panDragRef.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, panX: pan.x, panY: pan.y };
    setIsPanning(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // O listener global de pointer continua como fallback se a captura não for suportada.
    }
  };

  return <div
    ref={viewportRef}
    onPointerDown={startPan}
    style={{ width: "100%", height: "60vh", minHeight: 300, maxHeight: "60vh", overflow: "hidden", overscrollBehavior: "none", position: "relative", touchAction: "none", borderRadius: 8, background: "#111", cursor: isPanning ? "grabbing" : "grab" }}
    aria-label="Viewport de recorte: arraste para mover e use a roda do mouse para zoom"
  >
    <div style={{ position: "absolute", left: "50%", top: "50%", width, height, transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${scale})`, transformOrigin: "center center", lineHeight: 0 }}>
      <img src={imageSrc} alt="Imagem selecionada para digitalização" draggable={false} style={{ display: "block", width: "100%", height: "100%", objectFit: "fill", visibility: showSourceImage ? "visible" : "hidden", pointerEvents: "none", userSelect: "none" }} />
      <div style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: showSourceImage ? "none" : "block", pointerEvents: "none" }}>{children}</div>
      {pointsReady && <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="group" aria-label="Ajustar cantos do documento" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", overflow: "visible" }} onPointerMove={moveCorner} onPointerUp={() => setActive(null)} onPointerCancel={() => setActive(null)}>
        <polygon points={names.map(name => `${corners[name].x},${corners[name].y}`).join(" ")} fill="rgba(255,210,70,.14)" stroke="#ffcc3d" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {names.map((name, index) => <g key={name} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId); setActive(name); }} style={{ cursor: "grab" }} aria-label={`Canto ${index + 1}`}>
          <circle cx={corners[name].x} cy={corners[name].y} r={22 / scale} fill="transparent" />
          <circle cx={corners[name].x} cy={corners[name].y} r={8 / scale} fill="#ffcc3d" stroke="#fff" strokeWidth={2 / scale} />
        </g>)}
      </svg>}
    </div>
  </div>;
}
