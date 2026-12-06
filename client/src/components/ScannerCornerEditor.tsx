import { useState } from "react";
import type { ReactNode } from "react";
import type { PointerEvent } from "react";
import { isValidScannerCorners, type ScannerCorners } from "@/lib/scannerEngine";

const names = ["topLeftCorner", "topRightCorner", "bottomRightCorner", "bottomLeftCorner"] as const;
type CornerName = typeof names[number];
export function imageCorners(width: number, height: number): ScannerCorners {
  return { topLeftCorner: { x: 0, y: 0 }, topRightCorner: { x: width, y: 0 }, bottomRightCorner: { x: width, y: height }, bottomLeftCorner: { x: 0, y: height } };
}
export default function ScannerCornerEditor({ width, height, corners, imageSrc, showSourceImage, onChange, onConfirm, children }: { width: number; height: number; corners: ScannerCorners; imageSrc: string; showSourceImage: boolean; onChange: (corners: ScannerCorners) => void; onConfirm: () => void; children: ReactNode }) {
  const [active, setActive] = useState<CornerName | null>(null);
  const pointsReady = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 && isValidScannerCorners(corners);
  const pointFromEvent = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(width, ((event.clientX - box.left) / box.width) * width)), y: Math.max(0, Math.min(height, ((event.clientY - box.top) / box.height) * height)) };
  };
  const move = (event: PointerEvent<SVGSVGElement>) => { if (active && pointsReady) onChange({ ...corners, [active]: pointFromEvent(event) }); };
  return <div style={{ position: "relative", width: "min(100%, 800px)", lineHeight: 0 }}>
    <img src={imageSrc} alt="Imagem selecionada para digitalização" style={{ display: showSourceImage ? "block" : "none", width: "100%", height: "auto", objectFit: "contain" }} />
    {!showSourceImage && children}
    {pointsReady && <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="group" aria-label="Ajustar cantos do documento" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", overflow: "visible" }} onPointerMove={move} onPointerUp={() => setActive(null)} onPointerCancel={() => setActive(null)}>
      <polygon points={names.map(name => `${corners[name].x},${corners[name].y}`).join(" ")} fill="rgba(255,210,70,.14)" stroke="#ffcc3d" strokeWidth={Math.max(width, height) / 350} vectorEffect="non-scaling-stroke" />
      {names.map((name, index) => <g key={name} onPointerDown={event => { event.preventDefault(); event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId); setActive(name); }} style={{ cursor: "grab" }} aria-label={`Canto ${index + 1}`}>
        <circle cx={corners[name].x} cy={corners[name].y} r={Math.max(width, height) / 60} fill="transparent" />
        <circle cx={corners[name].x} cy={corners[name].y} r={Math.max(width, height) / 110} fill="#ffcc3d" stroke="#fff" strokeWidth={Math.max(width, height) / 500} />
      </g>)}
    </svg>}
    <button type="button" disabled={!pointsReady} onClick={() => { if (pointsReady) onConfirm(); }} style={{ position: "absolute", right: 12, bottom: 12, zIndex: 2, border: 0, borderRadius: 24, minWidth: 48, minHeight: 48, background: "#6558d3", color: "white", fontSize: 22, cursor: pointsReady ? "pointer" : "not-allowed" }} aria-label="Confirmar recorte">✓</button>
  </div>;
}
