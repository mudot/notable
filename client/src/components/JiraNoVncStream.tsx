import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import RFB from "@novnc/novnc";

export default function JiraNoVncStream({ ticket }: { ticket: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!hostRef.current) return;
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${window.location.host}/api/jira-browser-stream?ticket=${encodeURIComponent(ticket)}`;
    const rfb = new RFB(hostRef.current, url);
    rfb.scaleViewport = true;
    rfb.resizeSession = false;
    rfb.viewOnly = false;
    rfb.focusOnClick = true;
    rfb.qualityLevel = 4;
    rfb.compressionLevel = 5;
    rfb.addEventListener("connect", () => {
      console.info("[Jira noVNC] Ligação estabelecida");
      setError(null);
    });
    rfb.addEventListener("disconnect", event => {
      console.warn("[Jira noVNC] Ligação terminada", { clean: event.detail.clean });
      setError(event.detail.clean ? "A ligação ao navegador foi encerrada." : "A ligação ao navegador falhou. Gere uma nova ligação.");
    });
    rfb.addEventListener("securityfailure", () => {
      console.warn("[Jira noVNC] Falha de segurança na ligação");
      setError("A sessão segura do navegador expirou. Gere uma nova ligação.");
    });
    return () => rfb.disconnect();
  }, [ticket]);
  return <div className="jira-novnc-frame" aria-label="Janela remota de início de sessão Jira">
    <div ref={hostRef} className="jira-novnc-screen" />
    {error && <p className="jira-novnc-error" role="alert">{error}</p>}
  </div>;
}
