import type { Express, RequestHandler } from "express";
import multer from "multer";
import { TRPCError } from "@trpc/server";
import type { User } from "../drizzle/schema";
import { sdk } from "./_core/sdk";
import { ENV } from "./_core/env";
import { MAX_OCIOSITY_FILE_BYTES, ociosityService } from "./ociosityService";

const receiveWorkbook = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_OCIOSITY_FILE_BYTES, files: 1, fields: 4, parts: 5 } });

const authenticate: RequestHandler = (req, res, next) => {
  if (!ENV.supabaseUrl || !ENV.supabaseAnonKey) { res.status(503).json({ error: "Autenticação não está configurada no servidor." }); return; }
  void sdk.authenticateRequest(req).then(user => { res.locals.authenticatedUser = user; next(); })
    .catch(() => res.status(401).json({ error: "Sessão inválida ou expirada. Inicie sessão novamente." }));
};

const parseWorkbook: RequestHandler = (req, res, next) => {
  receiveWorkbook.single("file")(req, res, error => {
    if (!error) return next();
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "O ficheiro pode ter no máximo 20 MB." : "Não foi possível receber o ficheiro enviado." });
  });
};

const process: RequestHandler = (req, res) => {
  void (async () => {
    const user = res.locals.authenticatedUser as User | undefined;
    if (!user) { res.status(401).json({ error: "Sessão inválida ou expirada." }); return; }
    const file = req.file;
    if (!file || !file.originalname.toLowerCase().endsWith(".xlsx") || file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      res.status(400).json({ error: "Selecione um ficheiro XLSX válido." }); return;
    }
    const type = req.body?.type;
    if (type !== "daily" && type !== "compiled") { res.status(400).json({ error: "Indique se o relatório é diário ou compilado." }); return; }
    const periodStart = typeof req.body?.periodStart === "string" ? req.body.periodStart : "";
    const periodEnd = typeof req.body?.periodEnd === "string" ? req.body.periodEnd : "";
    const result = await ociosityService.processReport(user.id, { buffer: file.buffer, type, periodStart, periodEnd });
    res.status(201).json(result);
  })().catch(error => {
    const status = error instanceof TRPCError ? (error.code === "BAD_REQUEST" ? 400 : error.code === "PAYLOAD_TOO_LARGE" ? 413 : error.code === "PRECONDITION_FAILED" || error.code === "SERVICE_UNAVAILABLE" ? 503 : 500) : 500;
    res.status(status).json({ error: error instanceof TRPCError ? error.message : "Falha ao processar o relatório." });
  });
};

export function registerOciosityUploadRoute(app: Express) {
  app.post("/api/ociosity/process", authenticate, parseWorkbook, process);
}
