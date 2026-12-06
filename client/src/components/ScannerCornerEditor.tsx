import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PointerEvent } from "react";
import { isValidScannerCorners, mapDisplayedPointToPixels, type ScannerCorners } from "@/lib/scannerEngine";

const names = ["topLeftCorner", "topRightCorner", "bottomRightCorner", "bottomLeftCorner"] as const;
type CornerName = typeof names[number];
export type ScannerZoom = "fit" | "25" | "50" | "75" | "100" | "150";

export function imageCorners(width: number, height: number): ScannerCorners {
  return {
    topLeftCorner: { x: 0, y: 0 },
    topRightCorner: { x: width, y: 0 },
    bottomRightCorner: { x: width, y: height },
    bottomLeftCorner: { x: 0, y: height },
  };
}

export default function ScannerCornerEditor({
  width, height, corners, imageSrc, showSourceImage, zoom, onChange, onConfirm, children,
}: {
  width: number;
  height: number;
  corners: ScannerCorners;
  imageSrc: string;
  showSourceImage: boolean;
  zoom: ScannerZoom;
  onChange: (corners: ScannerCorners) => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const [active, setActive] = useState<CornerName | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const pointsReady = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 && isValidScannerCorners(corners);

  useEffect(() => {
    const wrapper = scrollRef.current;
    if (!wrapper) return;
    const update = () => setViewport({ width: wrapper.clientWidth, height: wrapper.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  const fallbackViewportHeight = typeof window === "undefined" ? 600 : window.innerHeight * 0.6;
  const fallbackScale = Math.min(1, 800 / Math.max(width, 1), fallbackViewportHeight / Math.max(height, 1));
  const fitScale = viewport.width > 0 && viewport.height > 0
    ? Math.min(1, viewport.width / Math.max(width, 1), viewport.height / Math.max(height, 1))
    : fallbackScale;
  const scale = zoom === "fit" ? fitScale : Number(zoom) / 100;
  const stageWidth = Math.max(1, Math.round(width * scale));
  const stageHeight = Math.max(1, Math.round(height * scale));

  const pointFromEvent = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    // Divide by the rendered-to-natural zoom ratio through the shared mapping helper.
    return mapDisplayedPointToPixels(
      { x: event.clientX - box.left, y: event.clientY - box.top },
      box.width, box.height, width, height,
    );
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!active || !pointsReady) return;
    const point = pointFromEvent(event);
    if (point) onChange({ ...corners, [active]: point });
  };

  return <div ref={scrollRef} style={{ width: "100%", height: "60vh", maxHeight: "60vh", minWidth: 0, minHeight: 0, overflow: "auto", display: "flex", justifyContent: "flex-start", alignItems: "flex-start", lineHeight: 0, borderRadius: 8, background: "#111" }}>
    <div style={{ position: "relative", display: "block", flex: "none", width: stageWidth, height: stageHeight, margin: "auto", lineHeight: 0 }}>
      <img
        src={imageSrc}
        alt="Imagem selecionada para digitalização"
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          objectFit: "fill",
          visibility: showSourceImage ? "visible" : "hidden",
        }}
      />
      <div style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: showSourceImage ? "none" : "block" }}>{children}</div>
      {pointsReady && <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="group" aria-label="Ajustar cantos do documento" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", overflow: "visible" }} onPointerMove={move} onPointerUp={() => setActive(null)} onPointerCancel={() => setActive(null)}>
        <polygon points={names.map(name => `${corners[name].x},${corners[name].y}`).join(" ")} fill="rgba(255,210,70,.14)" stroke="#ffcc3d" strokeWidth={Math.max(width, height) / 350} vectorEffect="non-scaling-stroke" />
        {names.map((name, index) => <g key={name} onPointerDown={event => { event.preventDefault(); event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId); setActive(name); }} style={{ cursor: "grab" }} aria-label={`Canto ${index + 1}`}>
          <circle cx={corners[name].x} cy={corners[name].y} r={Math.max(width, height) / 60} fill="transparent" />
          <circle cx={corners[name].x} cy={corners[name].y} r={Math.max(width, height) / 110} fill="#ffcc3d" stroke="#fff" strokeWidth={Math.max(width, height) / 500} />
        </g>)}
      </svg>}
      <button type="button" disabled={!pointsReady} onClick={() => { if (pointsReady) onConfirm(); }} style={{ position: "absolute", right: 12, bottom: 12, zIndex: 2, border: 0, borderRadius: 24, minWidth: 48, minHeight: 48, background: "#6558d3", color: "white", fontSize: 22, cursor: pointsReady ? "pointer" : "not-allowed" }} aria-label="Confirmar recorte">✓</button>
    </div>
  </div>;
}
