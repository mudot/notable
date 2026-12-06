import type { Express, RequestHandler } from "express";
import multer from "multer";
import { TRPCError } from "@trpc/server";
import type { User } from "../drizzle/schema";
import { scanService, MAX_SCAN_BYTES, scannerErrorDetails } from "./scanService";
import { sdk } from "./_core/sdk";
import { ENV } from "./_core/env";

const receiveImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SCAN_BYTES, files: 1, fields: 1, parts: 2 },
});

const requireSupabaseUser: RequestHandler = (req, res, next) => {
  const authorization = req.headers.authorization;
  // Temporary diagnostic only: never log the token or its contents.
  console.info("[scanner-upload-auth] Authorization header", {
    present: typeof authorization === "string" && authorization.length > 0,
    bearer: typeof authorization === "string" && /^Bearer\s+\S+$/i.test(authorization),
  });
  if (!ENV.supabaseUrl || !ENV.supabaseAnonKey) {
    res.status(503).json({ error: "Autenticação Supabase não está configurada no servidor." });
    return;
  }
  void sdk.authenticateRequest(req).then(user => {
    res.locals.authenticatedUser = user;
    next();
  }).catch(() => {
    res.status(401).json({ error: "Access token Supabase ausente, inválido ou expirado. Atualize a sessão e tente novamente." });
  });
};

const parseMultipartImage: RequestHandler = (req, res, next) => {
  try {
    receiveImage.single("file")(req, res, error => {
      if (!error) return next();
      console.error("[scanner-upload] multipart parser failed", scannerErrorDetails(error));
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      const status = tooLarge ? 413 : 400;
      res.status(status).json({ error: tooLarge ? "A imagem pode ter no máximo 25 MB." : "Não foi possível ler o ficheiro enviado." });
    });
  } catch (error) {
    console.error("[scanner-upload] multipart middleware threw", scannerErrorDetails(error));
    res.status(400).json({ error: "Não foi possível ler o ficheiro enviado." });
  }
};

const statusFor = (error: unknown) => {
  if (!(error instanceof TRPCError)) return 500;
  switch (error.code) {
    case "BAD_REQUEST": return 400;
    case "UNAUTHORIZED": return 401;
    case "FORBIDDEN": return 403;
    case "NOT_FOUND": return 404;
    case "PAYLOAD_TOO_LARGE": return 413;
    case "PRECONDITION_FAILED":
    case "SERVICE_UNAVAILABLE": return 503;
    default: return 500;
  }
};

const upload: RequestHandler = (req, res) => {
  void (async () => {
    const user = res.locals.authenticatedUser as User | undefined;
    if (!user) {
      res.status(401).json({ error: "Access token Supabase ausente, inválido ou expirado. Atualize a sessão e tente novamente." });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Selecione uma imagem JPG, PNG ou WebP." });
      return;
    }
    const result = await scanService.uploadFile(user.id, user.openId, {
      originalName: file.originalname,
      title: typeof req.body?.title === "string" ? req.body.title : "",
      mimeType: file.mimetype,
      buffer: file.buffer,
    });
    res.status(201).json(result);
  })().catch(error => {
    console.error("[scanner-upload] request failed", scannerErrorDetails(error));
    const status = statusFor(error);
    const message = error instanceof TRPCError ? error.message : "Falha interna ao guardar a imagem.";
    res.status(status).json({ error: message });
  });
};

export function registerScannerUploadRoute(app: Express) {
  // Authenticate before parsing the multipart body so unauthenticated requests do not
  // cause image files to be buffered in memory.
  app.post("/api/scans/upload", (req, res, next) => {
    console.info("[scanner-upload] Recebendo arquivo...");
    next();
  }, requireSupabaseUser, parseMultipartImage, upload);
}
