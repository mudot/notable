import { useEffect, useState } from "react";
import { CalendarDays, Link2, Moon, Sun } from "lucide-react";

export default function CalendarVisualFixture() {
  const [theme, setTheme] = useState<"light" | "dark">(() => new URLSearchParams(window.location.search).get("theme") === "dark" ? "dark" : "light");
  const focus = new URLSearchParams(window.location.search).get("focus");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.body.classList.toggle("dark", theme === "dark");
  }, [theme]);
  return <main className="app-shell" style={{ minHeight: "100vh", padding: 32 }}>
    <div className="settings-stack" style={{ maxWidth: 780, margin: "0 auto" }}>
      <header className="page-heading" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div><span className="eyebrow">FIXTURE VISUAL · DEV</span><h1>Calendário</h1><p>Estado desconectado e indicador de sincronização</p></div>
        <button className="button-secondary" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Alternar tema">{theme === "light" ? <Moon size={16}/> : <Sun size={16}/>} Tema {theme === "light" ? "escuro" : "claro"}</button>
      </header>
      {(!focus || focus === "connection") && <section className="settings-card calendar-settings">
        <div className="settings-title"><div className="settings-icon"><CalendarDays size={18}/></div><div><h3>Google Calendar</h3><p>Envie tarefas com data e hora quando quiser. Nenhum evento é criado automaticamente.</p></div></div>
        <div className="setting-row"><div><b>Estado da conexão</b><small>Desconectado — o arquivo .ics continua disponível.</small></div><button className="button-primary"><Link2 size={14}/>Conectar Google Calendar</button></div>
      </section>}
      {(!focus || focus === "indicator") && <section className="settings-card"><div className="settings-title"><div className="settings-icon"><CalendarDays size={18}/></div><div><h3>Tarefas</h3><p>Exemplo visual com fixture local, sem persistência.</p></div></div>
        <article className="task-row"><button className="task-check" aria-label="Concluir tarefa"/><button className="task-main"><span className="task-title">Revisar proposta comercial</span><span className="task-description">Enviar a versão final para a equipe</span><span className="task-meta"><span className="due-meta"><CalendarDays size={12}/>Amanhã, 10:30</span><span className="calendar-sync-indicator" title="Sincronizada com o calendário"><Link2 size={11}/> Calendário</span></span></button><div className="priority-marker medium"><span/>Média</div></article>
      </section>}
      <p className="privacy-note">Fixture exclusiva do Preview de desenvolvimento; não usa API nem altera tarefas.</p>
    </div>
  </main>;
}
