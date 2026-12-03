import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, Image as ImageIcon, LoaderCircle, Moon, Paperclip, Sun, Upload } from "lucide-react";

const states = [
  { id: "empty", label: "Lista vazia" },
  { id: "uploading", label: "Enviando" },
  { id: "files", label: "Imagem + PDF" },
  { id: "quota", label: "Erro de quota" },
] as const;
type FixtureState = (typeof states)[number]["id"];

function formatState(value: string | null): FixtureState {
  return states.some(state => state.id === value) ? value as FixtureState : "empty";
}

export default function AttachmentsVisualFixture() {
  const params = new URLSearchParams(window.location.search);
  const [theme, setTheme] = useState<"light" | "dark">(params.get("theme") === "dark" ? "dark" : "light");
  const [state, setState] = useState<FixtureState>(formatState(params.get("state")));

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.body.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const change = (next: FixtureState) => {
    setState(next);
    const nextParams = new URLSearchParams(window.location.search);
    nextParams.set("state", next);
    nextParams.set("theme", theme);
    window.history.replaceState({}, "", `${window.location.pathname}?${nextParams.toString()}`);
  };

  return <main className="app-shell attachment-fixture-shell">
    <div className="attachment-fixture">
      <header className="attachment-fixture-header">
        <div><span className="eyebrow">FIXTURE VISUAL · DEV</span><h1>Anexos da tarefa</h1><p>Visualização estática local — sem autenticação, API ou gravação de dados.</p></div>
        <button className="button-secondary" onClick={() => setTheme(current => current === "light" ? "dark" : "light")} aria-label="Alternar tema">{theme === "light" ? <Moon size={16}/> : <Sun size={16}/>} Tema {theme === "light" ? "escuro" : "claro"}</button>
      </header>
      <nav className="attachment-fixture-tabs" aria-label="Estados de demonstração">{states.map(item => <button type="button" key={item.id} className={state === item.id ? "active" : ""} onClick={() => change(item.id)}>{item.label}</button>)}</nav>
      <section className="attachment-fixture-task">
        <span className="attachment-fixture-check"><CheckCircle2 size={17}/></span>
        <div><span className="eyebrow">TAREFA · HOJE, 15:30</span><h2>Enviar proposta para a equipe</h2><p>Revisar os documentos e compartilhar a versão final.</p></div>
      </section>
      <section className="attachment-panel attachment-fixture-panel" aria-label="Anexos">
        <div className="attachment-title"><div><Paperclip size={15}/><b>Anexos</b><span>{state === "files" ? 2 : 0}</span></div><button type="button" className="button-secondary attachment-add"><Upload size={14}/> Anexar arquivo</button></div>
        <p className="attachment-hint">JPG, PNG, WebP, GIF ou PDF · até 10 MB por arquivo</p>
        {state === "empty" && <div className="attachment-empty"><Paperclip size={19}/><span>Nenhum arquivo anexado ainda.</span><small>Adicione um comprovante, imagem ou documento.</small></div>}
        {state === "uploading" && <div className="attachment-upload-state fixture-upload"><LoaderCircle size={16} className="attachment-spinner"/><span>Enviando comprovante.pdf…</span><b>Enviando</b></div>}
        {state === "files" && <ul className="attachment-list">
          <li className="attachment-item"><span className="attachment-file-icon is-image"><ImageIcon size={16}/></span><span className="attachment-file-info"><b>referencia-visual.webp</b><small>1,8 MB · Imagem</small></span><button type="button" className="icon-button attachment-action" aria-label="Baixar imagem">↓</button><button type="button" className="icon-button attachment-action attachment-delete" aria-label="Excluir imagem">×</button></li>
          <li className="attachment-item"><span className="attachment-file-icon is-pdf"><FileText size={16}/></span><span className="attachment-file-info"><b>proposta-final.pdf</b><small>842 KB · PDF</small></span><button type="button" className="icon-button attachment-action" aria-label="Baixar PDF">↓</button><button type="button" className="icon-button attachment-action attachment-delete" aria-label="Excluir PDF">×</button></li>
        </ul>}
        {state === "quota" && <div className="attachment-quota-error" role="alert"><AlertTriangle size={17}/><div><b>Limite de armazenamento atingido</b><span>A conta atingiu o limite de 100 MB para anexos. Espaço disponível: 0,00 MB.</span></div></div>}
      </section>
      <p className="attachment-fixture-footnote">Os estados são fixtures para revisão visual; não representam arquivos reais.</p>
    </div>
  </main>;
}
