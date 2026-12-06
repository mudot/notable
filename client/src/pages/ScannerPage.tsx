import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, FileImage, FileText, MoreHorizontal, ScanLine, Trash2, Pencil, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { type ScanFilter } from "@/lib/scannerFilters";
import { drawScannerImage, loadLocalScannerImage } from "@/lib/scannerCanvas";
import ScannerCornerEditor, { imageCorners, type ScannerZoom } from "@/components/ScannerCornerEditor";
import ScannerFinalAdjuster from "@/components/ScannerFinalAdjuster";
import { detectScannerCorners, extractScannerPaper, mapEditorCornersToPixels, cloneScannerCanvas, renderScannerFilter, type ScannerCorners } from "@/lib/scannerEngine";
import { fetchWithSupabaseAuthRetry } from "@/lib/supabaseUploadAuth";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";

type SavedScan = { id: string; name: string; mimeType: string; sizeBytes: number; ocrText: string | null; createdAt: Date };

function ScanCard({ scan, onRefresh }: { scan: SavedScan; onRefresh: () => void }) {
  const download = trpc.scan.download.useMutation();
  const rename = trpc.scan.rename.useMutation({ onSuccess: onRefresh });
  const remove = trpc.scan.delete.useMutation({ onSuccess: onRefresh });
  const [url, setUrl] = useState("");

  useEffect(() => {
    let alive = true;
    download.mutateAsync({ id: scan.id }).then(result => {
      if (alive) setUrl(result.url);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [scan.id]);

  return (
    <article className="settings-card" style={{ padding: 12, position: "relative" }}>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" aria-label={`Abrir ${scan.name}`}>
          <img src={url} alt={scan.name} loading="lazy" style={{ width: "100%", height: 190, objectFit: "cover", borderRadius: 10, background: "#f2f0f5" }} />
        </a>
      ) : <div style={{ height: 190, display: "grid", placeItems: "center" }}><FileImage /></div>}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 10 }}>
        <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={scan.name}>{scan.name}</strong>
        <details>
          <summary aria-label={`Ações para ${scan.name}`} style={{ cursor: "pointer", listStyle: "none" }}><MoreHorizontal /></summary>
          <div style={{ position: "absolute", right: 12, zIndex: 2, background: "var(--card,#fff)", boxShadow: "0 4px 18px #0002", padding: 8, borderRadius: 8, display: "grid", gap: 6 }}>
            <button onClick={() => { const name = window.prompt("Novo nome da digitalização", scan.name); if (name?.trim()) rename.mutate({ id: scan.id, name: name.trim() }); }}><Pencil size={14} /> Renomear</button>
            <button onClick={() => { if (window.confirm(`Excluir “${scan.name}”?`)) remove.mutate({ id: scan.id }); }}><Trash2 size={14} /> Excluir</button>
          </div>
        </details>
      </div>
      <small>{new Date(scan.createdAt).toLocaleDateString("pt-BR")} · {(scan.sizeBytes / 1024 / 1024).toFixed(1)} MB</small>
    </article>
  );
}

export default function ScannerPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const finalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const filteredFinalRef = useRef<HTMLCanvasElement | null>(null);
  const originalFinalRef = useRef<HTMLCanvasElement | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const filterRef = useRef<ScanFilter>("original");
  const confirmRef = useRef<(corners: ScannerCorners, viewWidth: number, viewHeight: number) => Promise<void>>(async () => undefined);
  const confirmingRef = useRef(false);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [sourceSize, setSourceSize] = useState({ width: 1, height: 1 });
  const [corners, setCorners] = useState<ScannerCorners | null>(null);
  const [filter, setFilter] = useState<ScanFilter>("original");
  const [finalized, setFinalized] = useState(false);
  const [finalSourceCanvas, setFinalSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [finalCanvas, setFinalCanvas] = useState<HTMLCanvasElement | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [currentScanId, setCurrentScanId] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState("");
  const [scanTitle, setScanTitle] = useState("");
  const [zoom, setZoom] = useState<ScannerZoom>("fit");
  const [customScale, setCustomScale] = useState(1);
  const utils = trpc.useUtils();
  const list = trpc.scan.list.useQuery();
  const saveOcr = trpc.scan.saveOcrText.useMutation();
  const refresh = () => void utils.scan.list.invalidate();

  useEffect(() => {
    return () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
      imageUrlRef.current = null;
    };
  }, []);

  const persistFinalCanvas = async (canvas: HTMLCanvasElement) => {
    const title = scanTitle.trim();
    if (!title) throw new Error("Informe um nome para o arquivo antes de salvar.");
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error("Não foi possível preparar a imagem final.")), "image/jpeg", 0.92);
    });
    const form = new FormData();
    form.append("title", title);
    form.append("file", blob, "digitalizacao-retificada.jpg");
    const response = await fetchWithSupabaseAuthRetry(supabase, "/api/scans/upload", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Não foi possível salvar a digitalização final.");
    if (typeof payload.id !== "string") throw new Error("Resposta inválida ao salvar a digitalização final.");
    setCurrentScanId(payload.id);
    setHasUnsavedChanges(false);
    if (ocrText.trim()) await saveOcr.mutateAsync({ id: payload.id, ocrText: ocrText.trim() });
    await utils.scan.list.invalidate();
  };

  const finalizeScan = async (editorCorners: ScannerCorners, viewWidth: number, viewHeight: number) => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setBusy(true);
    try {
      if (!image) throw new Error("A imagem original do Scanner não está disponível.");
      const source = document.createElement("canvas");
      const dimensions = drawScannerImage(image, "original", source, Number.POSITIVE_INFINITY);
      const pixelCorners = mapEditorCornersToPixels(editorCorners, viewWidth, viewHeight, dimensions.canvasWidth, dimensions.canvasHeight);
      const rectified = await extractScannerPaper(source, pixelCorners);
      originalFinalRef.current = cloneScannerCanvas(rectified);
      const filteredCanvas = document.createElement("canvas");
      await renderScannerFilter(originalFinalRef.current, filterRef.current, filteredCanvas);
      filteredFinalRef.current = filteredCanvas;
      setFinalSourceCanvas(filteredCanvas);
      setFinalized(true);
      toast.success("Recorte aplicado. Ajuste o tamanho na folha A4 e salve quando estiver pronto.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível finalizar a digitalização.");
    } finally {
      confirmingRef.current = false;
      setBusy(false);
    }
  };
  confirmRef.current = finalizeScan;

  const onFinalCanvasChange = useCallback((canvas: HTMLCanvasElement) => {
    finalCanvasRef.current = canvas;
    setFinalCanvas(canvas);
    setHasUnsavedChanges(true);
  }, []);

  useEffect(() => {
    if (!image || finalized) return;
    const previewCanvas = canvasRef.current;
    if (!previewCanvas) return;

    let cancelled = false;
    const sourceCanvas = document.createElement("canvas");
    let naturalWidth = 0;
    let naturalHeight = 0;
    sourceCanvasRef.current = sourceCanvas;

    try {
      const dimensions = drawScannerImage(image, "original", sourceCanvas);
      naturalWidth = dimensions.naturalWidth;
      naturalHeight = dimensions.naturalHeight;
      setSourceSize({ width: dimensions.naturalWidth, height: dimensions.naturalHeight });
      void renderScannerFilter(sourceCanvas, filterRef.current, previewCanvas);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível mostrar a imagem.");
      return;
    }

    void (async () => {
      const detected = await detectScannerCorners(sourceCanvas);
      if (cancelled) return;
      const naturalCorners = detected
        ? mapEditorCornersToPixels(detected, sourceCanvas.width, sourceCanvas.height, naturalWidth, naturalHeight)
        : null;
      setCorners(naturalCorners ?? imageCorners(naturalWidth, naturalHeight));
    })().catch(() => {
      if (!cancelled) toast.error("A imagem foi carregada, mas não foi possível iniciar o ajuste de cantos.");
    });

    return () => {
      cancelled = true;
      if (sourceCanvasRef.current === sourceCanvas) sourceCanvasRef.current = null;
    };
  }, [image, finalized]);

  useEffect(() => {
    if (!image || finalized || !corners || !canvasRef.current || !sourceCanvasRef.current) return;
    void renderScannerFilter(sourceCanvasRef.current, filterRef.current, canvasRef.current);
  }, [image, finalized, Boolean(corners)]);

  const load = async (file: File) => {
    setBusy(true);
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
    filterRef.current = "original";
    setFilter("original");
    setImage(null);
    setImageUrl(null);
    setCorners(null);
    originalFinalRef.current = null;
    finalCanvasRef.current = null;
    filteredFinalRef.current = null;
    setFinalSourceCanvas(null);
    setFinalCanvas(null);
    setHasUnsavedChanges(false);
    setFinalized(false);
    setCurrentScanId(null);
    setOcrText("");
    setScanTitle(file.name.replace(/\.[^/.]+$/, "").trim() || `Scan_${new Date().toISOString().slice(0, 10)}`);
    setZoom("fit");
    setCustomScale(1);
    try {
      const localImage = await loadLocalScannerImage(file);
      const objectUrl = URL.createObjectURL(file);
      imageUrlRef.current = objectUrl;
      setImageUrl(objectUrl);
      setImage(localImage);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao carregar imagem.");
    } finally {
      setBusy(false);
    }
  };

  const saveAgain = async () => {
    const processedCanvas = finalCanvasRef.current;
    if (!processedCanvas || busy) return;
    setBusy(true);
    try {
      await persistFinalCanvas(processedCanvas);
      toast.success("Digitalização salva.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a digitalização.");
    } finally {
      setBusy(false);
    }
  };

  const startNewScan = () => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
    setImage(null);
    setImageUrl(null);
    setCorners(null);
    originalFinalRef.current = null;
    finalCanvasRef.current = null;
    filteredFinalRef.current = null;
    setFinalCanvas(null);
    setHasUnsavedChanges(false);
    setFinalized(false);
    setCurrentScanId(null);
    setOcrText("");
    setScanTitle("");
    setFinalSourceCanvas(null);
    setZoom("fit");
    setCustomScale(1);
    setFilter("original");
    filterRef.current = "original";
  };

  const exportPdf = async () => {
    const processedCanvas = finalCanvasRef.current;
    if (!processedCanvas) return;
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ orientation: processedCanvas.width > processedCanvas.height ? "landscape" : "portrait" });
    const scale = Math.min(190 / processedCanvas.width, 270 / processedCanvas.height);
    pdf.addImage(processedCanvas.toDataURL("image/jpeg", 0.92), "JPEG", 10, 10, processedCanvas.width * scale, processedCanvas.height * scale, "", "FAST");
    pdf.save("digitalizacao.pdf");
  };

  const exportDocx = async () => {
    const processedCanvas = finalCanvasRef.current;
    if (!processedCanvas) return;
    const { Document, Packer, Paragraph, ImageRun, AlignmentType } = await import("docx");
    const data = Uint8Array.from(atob(processedCanvas.toDataURL("image/png").split(",")[1]), character => character.charCodeAt(0));
    const children = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data, transformation: { width: 500, height: Math.round(500 * processedCanvas.height / processedCanvas.width) } })] }),
      ...(ocrText.trim() ? [new Paragraph({ text: ocrText })] : []),
    ];
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "digitalizacao.docx";
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  };

  const runOcr = async () => {
    const processedCanvas = finalCanvasRef.current;
    if (!processedCanvas) return;
    setBusy(true);
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("por");
      const { data } = await worker.recognize(processedCanvas);
      await worker.terminate();
      const text = data.text.trim();
      setOcrText(text);
      if (currentScanId) {
        await saveOcr.mutateAsync({ id: currentScanId, ocrText: text });
        refresh();
      }
      toast.info(text || "Nenhum texto reconhecido.");
    } catch {
      toast.error("OCR indisponível.");
    } finally {
      setBusy(false);
    }
  };

  const visible = (list.data ?? []).filter(scan => scan.name.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));

  return (
    <section className="scanner-page">
      <div className="page-heading">
        <div><div className="eyebrow">CAPTURA E DOCUMENTOS</div><h1>Scanner</h1><p className="page-subtitle">Digitalize, ajuste e exporte os seus documentos.</p></div>
        <Button onClick={() => fileRef.current?.click()} disabled={busy}><Camera /> {busy ? "A processar…" : "Capturar imagem"}</Button>
      </div>
      <input
        ref={fileRef}
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        disabled={busy}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void load(file);
          event.currentTarget.value = "";
        }}
      />
      <section className="settings-card">
        <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}><FileImage /> Escolher imagem</Button>
        {image && <>
          <label htmlFor="scanner-title" style={{ display: "grid", gap: 6, maxWidth: 480, marginTop: 16 }}>
            <span>Nome do documento:</span>
            <span style={{ position: "relative", display: "block" }}>
              <input id="scanner-title" type="text" required maxLength={255} value={scanTitle} onChange={event => setScanTitle(event.target.value)} placeholder="Ex.: recibo de dezembro" className="h-11 w-full rounded-md border border-input bg-background px-3 py-2 pr-10 text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              <Pencil size={16} aria-hidden="true" style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: "var(--muted-foreground)", pointerEvents: "none" }} />
            </span>
          </label>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", width: "100%", margin: "16px 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 600px", minWidth: 0, overflowX: "auto", paddingBottom: 4, scrollbarWidth: "thin", WebkitOverflowScrolling: "touch" }}>
              {(["original", "gray", "text", "bw", "contrast"] as ScanFilter[]).map(value => (
                <Button key={value} disabled={busy} variant={filter === value ? "default" : "outline"} style={{ height: 50, minHeight: 50, flexShrink: 0, whiteSpace: "nowrap" }} onClick={() => {
                  filterRef.current = value;
                  setFilter(value);
                  const base = finalized ? originalFinalRef.current : sourceCanvasRef.current;
                  if (finalized && base) {
                    const updated = document.createElement("canvas");
                    void renderScannerFilter(base, value, updated).then(() => {
                      filteredFinalRef.current = updated;
                      setFinalSourceCanvas(updated);
                      setHasUnsavedChanges(true);
                    });
                  } else if (base && canvasRef.current) void renderScannerFilter(base, value, canvasRef.current);
                }}>
                  {({ original: "Original", gray: "Cinza", text: "Documento", bw: "P&B adaptativo", contrast: "Contraste/Nitidez" })[value]}
                </Button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, marginLeft: "auto", flexShrink: 0 }}>
              {!finalized && <label htmlFor="scanner-zoom" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>Zoom</span>
                <select id="scanner-zoom" value={zoom} onChange={event => setZoom(event.target.value as ScannerZoom)} className="rounded-md border border-input bg-background px-3 text-foreground" style={{ height: 50, minHeight: 50, boxSizing: "border-box" }}>
                  <option value="fit">Ajustar</option>
                  <option value="custom">Personalizado</option>
                  <option value="10">10%</option>
                  <option value="20">20%</option>
                  <option value="50">50%</option>
                  <option value="70">70%</option>
                  <option value="100">100%</option>
                  <option value="120">120%</option>
                  <option value="150">150%</option>
                </select>
              </label>}
              {!finalized && corners && <Button disabled={busy} onClick={() => void confirmRef.current(corners, sourceSize.width, sourceSize.height)} style={{ height: 50, minHeight: 50, paddingInline: 20, fontSize: 16, fontWeight: 600, whiteSpace: "nowrap" }}><Check size={20} /> Confirmar Recorte</Button>}
            </div>
          </div>
          {!finalized && corners && imageUrl ? <ScannerCornerEditor width={sourceSize.width} height={sourceSize.height} corners={corners} imageSrc={imageUrl} showSourceImage={filter === "original"} zoom={zoom} customScale={customScale} onZoomChange={scale => { setCustomScale(scale); setZoom("custom"); }} onChange={setCorners}><canvas key="scan-canvas" ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} /></ScannerCornerEditor> : finalized && finalSourceCanvas ? <ScannerFinalAdjuster source={finalSourceCanvas} onCanvasChange={onFinalCanvasChange} /> : !finalized ? <canvas key="scan-canvas" ref={canvasRef} style={{ maxWidth: "100%", height: "auto" }} /> : null}
          {finalized ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <Button onClick={() => void exportPdf()}><FileText /> PDF</Button>
              <Button onClick={() => void exportDocx()}>DOCX</Button>
              <Button onClick={() => {
                const processedCanvas = finalCanvasRef.current;
                if (!processedCanvas) return;
                const anchor = document.createElement("a");
                anchor.href = processedCanvas.toDataURL("image/png");
                anchor.download = "digitalizacao.png";
                anchor.click();
              }}>Imagem</Button>
              <Button variant="outline" disabled={busy} onClick={() => void runOcr()}><ScanLine /> OCR</Button>
              <Button variant="outline" disabled={busy || !finalCanvas || (!hasUnsavedChanges && Boolean(currentScanId))} onClick={() => void saveAgain()}>{busy ? "Salvando…" : currentScanId ? "Salvar alterações" : "Salvar no Scanner"}</Button>
              {currentScanId && <span role="status" style={{ alignSelf: "center" }}>Digitalização salva</span>}
              <Button variant="outline" disabled={busy} onClick={() => { setFinalized(false); finalCanvasRef.current = null; setFinalCanvas(null); setHasUnsavedChanges(false); setZoom("fit"); }}>Voltar ao recorte</Button>
              <Button variant="outline" disabled={busy} onClick={startNewScan}>Nova digitalização</Button>
            </div>
          ) : <p style={{ marginTop: 12 }}>Ajuste os cantos nos pontos amarelos e clique em <strong>Confirmar Recorte</strong> na barra superior para avançar.</p>}
          {ocrText && <p style={{ whiteSpace: "pre-wrap", marginTop: 12 }}>{ocrText}</p>}
        </>}
      </section>
      <section style={{ marginTop: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
          <h2>Digitalizações guardadas</h2>
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}><Search size={16} /><input aria-label="Pesquisar digitalizações" placeholder="Pesquisar pelo título" value={search} onChange={event => setSearch(event.target.value)} /></label>
        </div>
        {visible.length ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 14 }}>
            {visible.map(scan => <ScanCard key={scan.id} scan={scan} onRefresh={refresh} />)}
          </div>
        ) : <div className="settings-card"><p>{search ? "Nenhuma digitalização corresponde à pesquisa." : "As digitalizações aparecerão aqui."}</p></div>}
      </section>
    </section>
  );
}
