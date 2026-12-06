import { useEffect, useRef, useState } from "react";
import type { CornerPoints } from "scanic";
import { Camera, FileImage, FileText, MoreHorizontal, ScanLine, Trash2, Pencil, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { resizedDimensions, type ScanFilter } from "@/lib/scannerFilters";
import { drawScannerImage, loadLocalScannerImage } from "@/lib/scannerCanvas";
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
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [filter, setFilter] = useState<ScanFilter>("original");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [currentScanId, setCurrentScanId] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState("");
  const utils = trpc.useUtils();
  const list = trpc.scan.list.useQuery();
  const saveOcr = trpc.scan.saveOcrText.useMutation();
  const refresh = () => void utils.scan.list.invalidate();

  const resize = async (file: File) => {
    const bitmap = await createImageBitmap(file);
    const size = resizedDimensions(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      throw new Error("Não foi possível preparar a imagem para envio.");
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Imagem inválida")), "image/jpeg", 0.88);
    });
  };

  useEffect(() => {
    if (!image) return;
    const canvas = canvasRef.current;
    const container = editorContainerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let editor: { destroy: () => void } | undefined;
    try {
      const dimensions = drawScannerImage(image, "original", canvas);
      console.debug("[scanner-editor] imagem desenhada no canvas", dimensions);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível mostrar a imagem.");
      return;
    }

    void (async () => {
      const { scanDocument, createCornerEditor } = await import("scanic");
      let corners: CornerPoints | undefined;
      try {
        corners = (await scanDocument(canvas, { output: "canvas", maxProcessingDimension: 2000 })).corners ?? undefined;
      } catch {
        // A detecção automática é opcional; o editor manual continua disponível.
      }
      if (cancelled) return;
      editor = createCornerEditor({
        container,
        image: canvas,
        ...(corners ? { corners } : {}),
        handleHitArea: 48,
      });
    })().catch(() => {
      if (!cancelled) toast.error("A imagem foi carregada, mas não foi possível iniciar o ajuste de cantos.");
    });

    return () => {
      cancelled = true;
      editor?.destroy();
      container.replaceChildren();
    };
  }, [image]);

  const load = async (file: File) => {
    setBusy(true);
    setFilter("original");
    setImage(null);
    setCurrentScanId(null);
    setOcrText("");
    try {
      // Show the selected local file first; the editor does not depend on Storage or CORS.
      const localImage = await loadLocalScannerImage(file);
      setImage(localImage);

      const blob = await resize(file);
      const form = new FormData();
      form.append("file", blob, file.name);
      const response = await fetchWithSupabaseAuthRetry(supabase, "/api/scans/upload", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Não foi possível enviar a imagem.");
      if (typeof payload.id !== "string") throw new Error("Resposta inválida ao guardar a imagem.");
      setCurrentScanId(payload.id);
      await utils.scan.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao carregar imagem.");
    } finally {
      setBusy(false);
    }
  };

  const exportPdf = async () => {
    if (!canvasRef.current) return;
    const { jsPDF } = await import("jspdf");
    const canvas = canvasRef.current;
    const pdf = new jsPDF({ orientation: canvas.width > canvas.height ? "landscape" : "portrait" });
    const scale = Math.min(190 / canvas.width, 270 / canvas.height);
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 10, 10, canvas.width * scale, canvas.height * scale, "", "FAST");
    pdf.save("digitalizacao.pdf");
  };

  const exportDocx = async () => {
    if (!canvasRef.current) return;
    const { Document, Packer, Paragraph, ImageRun, AlignmentType } = await import("docx");
    const canvas = canvasRef.current;
    const data = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), character => character.charCodeAt(0));
    const children = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data, transformation: { width: 500, height: Math.round(500 * canvas.height / canvas.width) } })] }),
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
    if (!canvasRef.current) return;
    setBusy(true);
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("por");
      const { data } = await worker.recognize(canvasRef.current);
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
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "16px 0" }}>
            {(["original", "gray", "bw", "contrast"] as ScanFilter[]).map(value => (
              <Button key={value} variant={filter === value ? "default" : "outline"} onClick={() => {
                setFilter(value);
                if (canvasRef.current) drawScannerImage(image, value, canvasRef.current);
              }}>
                {({ original: "Original", gray: "Cinza", bw: "P&B", contrast: "Contraste/Nitidez" })[value]}
              </Button>
            ))}
          </div>
          <div ref={editorContainerRef} style={{ maxWidth: 800 }} />
          <canvas ref={canvasRef} style={{ maxWidth: "100%", height: "auto" }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <Button onClick={() => void exportPdf()}><FileText /> PDF</Button>
            <Button onClick={() => void exportDocx()}>DOCX</Button>
            <Button onClick={() => {
              if (!canvasRef.current) return;
              const anchor = document.createElement("a");
              anchor.href = canvasRef.current.toDataURL("image/png");
              anchor.download = "digitalizacao.png";
              anchor.click();
            }}>Imagem</Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOcr()}><ScanLine /> OCR</Button>
          </div>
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
