import { lazy, Suspense, useState } from "react";
import { ArrowLeft, FileSpreadsheet, LoaderCircle, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import "@/styles/spreadsheet.css";

const UniverSpreadsheetEditor = lazy(() => import("@/components/UniverSpreadsheetEditor"));

export default function SpreadsheetPage({ onExit }: { onExit?: () => void }) {
  const utils = trpc.useUtils();
  const documents = trpc.spreadsheet.list.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const [activeId, setActiveId] = useState<number | null>(() => {
    const requested = Number(new URLSearchParams(window.location.search).get("open"));
    return Number.isSafeInteger(requested) && requested > 0 ? requested : null;
  });
  const createSpreadsheet = trpc.spreadsheet.create.useMutation({
    onSuccess: async created => {
      await utils.spreadsheet.list.invalidate();
      setActiveId(created.id);
      toast.success("Planilha criada.");
    },
    onError: error => toast.error(error.message),
  });
  const deleteSpreadsheet = trpc.spreadsheet.delete.useMutation({
    onSuccess: async () => {
      await utils.spreadsheet.list.invalidate();
      toast.success("Planilha eliminada.");
    },
    onError: error => toast.error(error.message),
  });

  if (activeId !== null) {
    return <SpreadsheetWorkspace spreadsheetId={activeId} onBack={() => { setActiveId(null); void documents.refetch(); }} />;
  }

  const rows = documents.data ?? [];
  return <section className="spreadsheet-page" aria-label="Planilhas">
    {onExit && <button type="button" className="spreadsheet-exit-button" onClick={onExit}><ArrowLeft size={15}/> Loja de Plugins</button>}
    <header className="spreadsheet-library-hero">
      <div className="spreadsheet-hero-icon"><FileSpreadsheet size={23}/></div>
      <div className="spreadsheet-hero-copy"><span>ESPAÇO DE TRABALHO</span><h2>Ideias em células. Resultados em fórmulas.</h2><p>Crie planilhas para organizar números, acompanhar planos e explorar possibilidades.</p></div>
      <button type="button" className="spreadsheet-create-button" onClick={() => createSpreadsheet.mutate({ name: "Planilha sem título" })} disabled={createSpreadsheet.isPending}>
        {createSpreadsheet.isPending ? <LoaderCircle size={17} className="spreadsheet-spinner"/> : <Plus size={17}/>} Nova planilha
      </button>
    </header>

    <div className="spreadsheet-library-heading"><div><span className="eyebrow">OS SEUS DOCUMENTOS</span><h3>Planilhas recentes</h3></div><span className="spreadsheet-document-count">{rows.length} {rows.length === 1 ? "documento" : "documentos"}</span></div>
    {documents.isLoading ? <div className="spreadsheet-library-state" role="status"><LoaderCircle size={19} className="spreadsheet-spinner"/> A carregar as suas planilhas…</div>
      : documents.isError ? <div className="spreadsheet-library-state spreadsheet-error" role="alert"><p>Não foi possível carregar as planilhas.</p><button type="button" className="button-secondary" onClick={() => void documents.refetch()}>Tentar novamente</button></div>
      : rows.length === 0 ? <div className="spreadsheet-empty"><span className="spreadsheet-empty-icon"><Search size={21}/></span><strong>O seu espaço está pronto para a primeira planilha</strong><p>Crie um documento para começar a editar células e fórmulas.</p><button type="button" className="spreadsheet-create-button" onClick={() => createSpreadsheet.mutate({ name: "Planilha sem título" })}><Plus size={16}/> Criar a primeira planilha</button></div>
      : <div className="spreadsheet-document-list">{rows.map(document => <article className="spreadsheet-document-card" key={document.id}>
        <button type="button" className="spreadsheet-document-open" onClick={() => setActiveId(document.id)}>
          <span className="spreadsheet-file-icon"><FileSpreadsheet size={19}/></span>
          <span className="spreadsheet-document-name"><strong>{document.name}</strong><small>Atualizada em {new Date(document.updatedAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })}</small></span>
          <span className="spreadsheet-open-label">Abrir</span>
        </button>
        <button type="button" className="spreadsheet-delete-button" aria-label={`Eliminar ${document.name}`} title="Eliminar planilha" disabled={deleteSpreadsheet.isPending} onClick={() => { if (window.confirm(`Eliminar “${document.name}”? Esta ação não pode ser desfeita.`)) deleteSpreadsheet.mutate({ id: document.id }); }}><Trash2 size={16}/></button>
      </article>)}</div>}
  </section>;
}

function SpreadsheetWorkspace({ spreadsheetId, onBack }: { spreadsheetId: number; onBack: () => void }) {
  const utils = trpc.useUtils();
  const spreadsheet = trpc.spreadsheet.get.useQuery({ id: spreadsheetId }, { retry: false });
  const saveSpreadsheet = trpc.spreadsheet.save.useMutation({
    onSuccess: async saved => {
      await utils.spreadsheet.list.invalidate();
      toast.success("Alterações guardadas.");
    },
    onError: error => toast.error(error.message),
  });

  if (spreadsheet.isLoading) return <div className="spreadsheet-library-state" role="status"><LoaderCircle size={19} className="spreadsheet-spinner"/> A abrir a planilha…</div>;
  if (spreadsheet.isError || !spreadsheet.data) return <div className="spreadsheet-library-state spreadsheet-error" role="alert"><p>Não foi possível abrir esta planilha.</p><button type="button" className="button-secondary" onClick={onBack}><ArrowLeft size={15}/> Voltar</button></div>;

  return <Suspense fallback={<div className="spreadsheet-library-state" role="status"><LoaderCircle size={19} className="spreadsheet-spinner"/> A carregar o editor Univer…</div>}>
    <UniverSpreadsheetEditor
      name={spreadsheet.data.name}
      content={spreadsheet.data.content}
      saving={saveSpreadsheet.isPending}
      onBack={onBack}
      onSave={(name, content) => saveSpreadsheet.mutate({ id: spreadsheetId, name, content })}
    />
  </Suspense>;
}
