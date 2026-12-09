import { useEffect, useRef, useState } from "react";

const VIEWPORT_WIDTH = 1024;
const VIEWPORT_HEIGHT = 768;

type BrowserStreamMessage = { type: "ready" } | { type: "frame"; data: string };

export default function JiraBrowserScreencast({ ticket }: { ticket: string }) {
  const screenRef = useRef<HTMLImageElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<"connecting" | "streaming" | "error">("connecting");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${window.location.host}/api/jira-browser-stream?ticket=${encodeURIComponent(ticket)}`;
    const socket = new WebSocket(url);
    socketRef.current = socket;
    socket.addEventListener("open", () => console.info("[Jira CDP] WebSocket ligado"));
    socket.addEventListener("message", event => {
      try {
        const message = JSON.parse(String(event.data)) as BrowserStreamMessage;
        if (message.type !== "frame" || typeof message.data !== "string") return;
        const screen = screenRef.current;
        if (!screen) return;
        screen.src = `data:image/jpeg;base64,${message.data}`;
        setStatus("streaming");
        setError(null);
      } catch {
        console.warn("[Jira CDP] Mensagem de screencast inválida");
      }
    });
    socket.addEventListener("error", () => {
      console.error("[Jira CDP] Erro no WebSocket do screencast");
      setStatus("error");
      setError("Não foi possível ligar à transmissão do navegador. Inicie uma nova sessão.");
    });
    socket.addEventListener("close", event => {
      console.info("[Jira CDP] WebSocket encerrado", { code: event.code });
      if (event.code !== 1000) {
        setStatus("error");
        setError("A transmissão do navegador terminou. Inicie uma nova sessão.");
      }
    });
    return () => {
      socketRef.current = null;
      socket.close();
    };
  }, [ticket]);

  const send = (message: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const point = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(VIEWPORT_WIDTH, Math.round((event.clientX - rect.left) * VIEWPORT_WIDTH / rect.width))),
      y: Math.max(0, Math.min(VIEWPORT_HEIGHT, Math.round((event.clientY - rect.top) * VIEWPORT_HEIGHT / rect.height))),
    };
  };

  const modifiers = (event: React.KeyboardEvent<HTMLDivElement>) =>
    (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);

  const sendMouse = (event: React.MouseEvent<HTMLDivElement>, eventType: "mousePressed" | "mouseReleased" | "mouseMoved") => {
    const button = event.button === 0 ? "left" : event.button === 1 ? "middle" : event.button === 2 ? "right" : "none";
    send({ type: "mouse", eventType, ...point(event), button, buttons: event.buttons, clickCount: Math.max(1, event.detail) });
  };

  const sendKey = (event: React.KeyboardEvent<HTMLDivElement>, eventType: "keyDown" | "keyUp") => {
    event.preventDefault();
    const printable = eventType === "keyDown" && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    send({
      type: "key",
      eventType,
      key: event.key,
      code: event.code,
      ...(printable ? { text: event.key } : {}),
      modifiers: modifiers(event),
    });
  };

  return <div
    ref={targetRef}
    className="jira-cdp-frame"
    aria-label="Janela remota de início de sessão Jira"
    role="application"
    tabIndex={0}
    onMouseDown={event => { event.currentTarget.focus(); event.preventDefault(); sendMouse(event, "mousePressed"); }}
    onMouseUp={event => { event.preventDefault(); sendMouse(event, "mouseReleased"); }}
    onMouseMove={event => sendMouse(event, "mouseMoved")}
    onWheel={event => { event.preventDefault(); send({ type: "mouse", eventType: "mouseWheel", ...point(event), button: "none", buttons: event.buttons, deltaX: event.deltaX, deltaY: event.deltaY }); }}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => sendKey(event, "keyDown")}
    onKeyUp={event => sendKey(event, "keyUp")}
  >
    <img ref={screenRef} className="jira-cdp-screen" alt="Ecrã do navegador Jira" draggable={false}/>
    {status === "connecting" && <div className="jira-cdp-overlay" role="status">A ligar ao navegador…</div>}
    {status === "error" && <div className="jira-cdp-overlay jira-cdp-overlay-error" role="alert">{error}</div>}
  </div>;
}
