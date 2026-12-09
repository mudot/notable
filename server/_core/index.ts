import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { connect as connectTcp } from "net";
import { WebSocketServer } from "ws";
import { Agent, setGlobalDispatcher } from "undici";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerGoogleCalendarOAuthRoutes } from "../googleCalendarOAuth";
import { registerTeamJiraOAuthRoute } from "../teamJiraService";
import { registerGoogleCalendarWebhookRoute } from "../googleCalendarWebhook";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { registerScannerUploadRoute } from "../scanUploadRoute";
import { consumeJsmBrowserStreamTicket, isJsmBrowserSessionActive, releaseJsmBrowserStream } from "../teamJiraBrowserService";

setGlobalDispatcher(new Agent({
  headersTimeout: 120_000,
  bodyTimeout: 120_000,
  keepAliveTimeout: 60_000,
}));

async function startServer() {
  const app = express();
  const server = createServer(app);
  const streamServer = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  server.on("upgrade", (request, socket, head) => {
    let url: URL;
    try { url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`); } catch { socket.destroy(); return; }
    if (url.pathname === "/api/jira-browser-stream") {
      console.info("[Jira browser stream] Pedido de upgrade:", { method: request.method, path: url.pathname });
    }
    if (url.pathname !== "/api/jira-browser-stream") { socket.destroy(); return; }
    const origin = request.headers.origin;
    try { if (!origin || new URL(origin).host !== request.headers.host || url.searchParams.getAll("ticket").length !== 1) { socket.destroy(); return; } }
    catch { socket.destroy(); return; }
    const ticket = url.searchParams.get("ticket") ?? "";
    const stream = /^[A-Za-z0-9_-]{40,50}$/.test(ticket) ? consumeJsmBrowserStreamTicket(ticket) : null;
    if (!stream) { console.warn("[Jira browser stream] Ligação recusada: ticket inválido, expirado ou já utilizado"); socket.destroy(); return; }
    const forwardedProto = request.headers["x-forwarded-proto"]?.toString().split(",")[0]?.trim();
    const websocketScheme = forwardedProto === "https" ? "wss" : "ws";
    console.info("[Jira browser stream] Ticket aceite; a ligar ao VNC local:", {
      teamId: stream.teamId,
      userId: stream.userId,
      websocketUrl: `${websocketScheme}://${request.headers.host}${url.pathname}`,
      playwrightSessionStatus: isJsmBrowserSessionActive(stream.sessionId) ? "active" : "inactive",
    });
    streamServer.handleUpgrade(request, socket, head, ws => {
      const vnc = connectTcp(Number(process.env.JIRA_VNC_PORT || 5900), "127.0.0.1");
      const release = () => releaseJsmBrowserStream(stream.sessionId);
      vnc.on("data", data => { if (ws.readyState === ws.OPEN) ws.send(data, { binary: true }); });
      ws.on("message", (data, binary) => { if (binary && !vnc.destroyed) vnc.write(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)); });
      ws.on("close", () => { release(); vnc.destroy(); });
      ws.on("error", () => { release(); vnc.destroy(); });
      vnc.on("error", error => { console.error("[Jira browser stream] Falha ao ligar a 127.0.0.1:5900:", error.message); release(); ws.close(1011, "VNC indisponível"); });
      vnc.on("close", () => { release(); if (ws.readyState === ws.OPEN) ws.close(1000, "Sessão encerrada"); });
    });
  });
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerScannerUploadRoute(app);
  registerGoogleCalendarOAuthRoutes(app);
  registerTeamJiraOAuthRoute(app);
  registerGoogleCalendarWebhookRoute(app);
  app.all("/api/jira-browser-stream", (req, res) => {
    console.warn("[Jira browser stream] Pedido HTTP sem upgrade WebSocket:", {
      method: req.method,
      path: req.path,
      upgrade: req.get("upgrade")?.toLowerCase() ?? null,
    });
    res.status(426).json({ error: "É necessária uma ligação WebSocket para este caminho." });
  });
  app.use("/api/trpc/team.jira.browserStreamTicket", (req, _res, next) => {
    console.info("[Jira browser stream] Pedido de emissão de ticket:", {
      method: req.method,
      path: req.originalUrl.split("?")[0],
    });
    next();
  });
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
