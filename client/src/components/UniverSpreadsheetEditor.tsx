import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, FileSpreadsheet, LoaderCircle, Save } from "lucide-react";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@/styles/spreadsheet.css";

type Snapshot = Record<string, unknown>;
type SaveHandler = (name: string, content: Snapshot) => void;
type UniverApiLike = { getActiveWorkbook: () => { save: () => unknown } | null };
type UniverInstanceLike = { dispose: () => void };

export default function UniverSpreadsheetEditor({
  name,
  content,
  saving,
  onBack,
  onSave,
}: {
  name: string;
  content: Snapshot;
  saving: boolean;
  onBack: () => void;
  onSave: SaveHandler;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<UniverApiLike | null>(null);
  const univerRef = useRef<UniverInstanceLike | null>(null);
  const onSaveRef = useRef(onSave);
  const [documentName, setDocumentName] = useState(name);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => { onSaveRef.current = onSave; }, [onSave]);
  useEffect(() => { setDocumentName(name); }, [name]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;

    void (async () => {
      const [{ createUniver, LocaleType, mergeLocales }, { UniverSheetsCorePreset }, localePack] = await Promise.all([
        import("@univerjs/presets"),
        import("@univerjs/preset-sheets-core"),
        import("@univerjs/preset-sheets-core/locales/pt-BR"),
      ]);
      if (cancelled) return;
      const { univer, univerAPI } = createUniver({
        locale: LocaleType.PT_BR,
        locales: { [LocaleType.PT_BR]: mergeLocales(localePack.default) },
        presets: [UniverSheetsCorePreset({ container })],
      });
      univerRef.current = univer;
      apiRef.current = univerAPI;
      const initialData = Object.keys(content).length > 0 ? content : {};
      univerAPI.createWorkbook(initialData as never);
      if (!cancelled) setReady(true);
      else univer.dispose();
    })().catch(error => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : "Não foi possível iniciar o editor.");
    });

    return () => {
      cancelled = true;
      apiRef.current = null;
      univerRef.current?.dispose();
      univerRef.current = null;
    };
  }, [content]);

  const save = useCallback(() => {
    const workbook = apiRef.current?.getActiveWorkbook();
    if (!workbook) {
      setLoadError("A planilha ainda não está pronta para ser guardada.");
      return;
    }
    const snapshot = JSON.parse(JSON.stringify(workbook.save())) as Snapshot;
    onSaveRef.current(documentName.trim() || "Planilha sem título", snapshot);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  }, [documentName]);

  return <section className="spreadsheet-workspace" aria-label={`Editor de planilhas: ${documentName}`}>
    <header className="spreadsheet-editor-toolbar">
      <button type="button" className="spreadsheet-back-button" onClick={onBack} aria-label="Voltar às planilhas"><ArrowLeft size={17}/></button>
      <span className="spreadsheet-file-icon"><FileSpreadsheet size={18}/></span>
      <label className="spreadsheet-title-field"><span className="sr-only">Nome da planilha</span><input maxLength={120} value={documentName} onChange={event => setDocumentName(event.target.value)} onBlur={() => setDocumentName(value => value.trim() || "Planilha sem título")}/></label>
      <span className="spreadsheet-save-status" aria-live="polite">{saving ? <><LoaderCircle size={14} className="spreadsheet-spinner"/> A guardar…</> : justSaved ? <><Check size={14}/> Guardado</> : ""}</span>
      <button type="button" className="spreadsheet-save-button" onClick={save} disabled={!ready || saving}>
        {saving ? <LoaderCircle size={16} className="spreadsheet-spinner"/> : <Save size={16}/>} Guardar
      </button>
    </header>
    {loadError && <div className="spreadsheet-editor-alert" role="alert">{loadError}</div>}
    <div className="spreadsheet-editor-shell">
      {!ready && !loadError && <div className="spreadsheet-editor-loading" role="status"><LoaderCircle size={21} className="spreadsheet-spinner"/><span>A preparar a grelha e o motor de fórmulas…</span></div>}
      <div className="spreadsheet-univer-container" ref={containerRef} aria-label="Grelha editável da planilha" />
    </div>
  </section>;
}
