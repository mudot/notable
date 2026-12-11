import { TRPCError } from "@trpc/server";

const allowedNodes = new Set(["doc", "paragraph", "text", "hardBreak", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "blockquote", "codeBlock", "horizontalRule", "image", "youtube", "spreadsheetMention", "userMention"]);
const allowedMarks = new Set(["bold", "italic", "strike", "code", "link"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type JsonObject = Record<string, unknown>;

export function validateTaskContentJson(input: unknown): JsonObject | null {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new TRPCError({ code: "BAD_REQUEST", message: "O conteúdo da tarefa não está num formato válido." });
  let encoded = "";
  try { encoded = JSON.stringify(input); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "O conteúdo da tarefa não está num formato válido." }); }
  if (encoded.length > 150_000) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "O conteúdo da tarefa excede o limite de 150 KB." });
  let nodes = 0;
  let textSize = 0;
  const visit = (value: unknown, depth: number): JsonObject => {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > 20 || ++nodes > 3000) throw new TRPCError({ code: "BAD_REQUEST", message: "O conteúdo da tarefa contém uma estrutura inválida." });
    const node = value as JsonObject;
    if (typeof node.type !== "string" || !allowedNodes.has(node.type)) throw new TRPCError({ code: "BAD_REQUEST", message: "O conteúdo contém um bloco não suportado." });
    const result: JsonObject = { type: node.type };
    if (node.type === "doc" && depth !== 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Documento Tiptap inválido." });
    if (node.type === "userMention") {
      const attrs = node.attrs as JsonObject | undefined;
      const userId = attrs?.userId;
      const name = attrs?.name;
      const email = attrs?.email;
      if (!Number.isSafeInteger(userId) || Number(userId) < 1 || typeof name !== "string" || !name.trim() || name.length > 160 || typeof email !== "string" || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A menção de pessoa não está num formato válido." });
      }
      result.attrs = { userId: Number(userId), name: name.trim(), email: email.toLowerCase() };
    }
    if (node.type === "spreadsheetMention") {
      const attrs = node.attrs as JsonObject | undefined;
      const spreadsheetId = attrs?.spreadsheetId;
      const name = attrs?.name;
      if (!Number.isSafeInteger(spreadsheetId) || Number(spreadsheetId) < 1 || typeof name !== "string" || name.length > 120) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A menção de planilha não está num formato válido." });
      }
      result.attrs = { spreadsheetId: Number(spreadsheetId), name: name.trim() || "Planilha" };
    }
    if (node.type === "text") {
      if (typeof node.text !== "string") throw new TRPCError({ code: "BAD_REQUEST", message: "Texto Tiptap inválido." });
      textSize += node.text.length;
      if (textSize > 50_000) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "O conteúdo da tarefa excede o limite de texto." });
      result.text = node.text;
    }
    if (node.attrs != null) {
      if (typeof node.attrs !== "object" || Array.isArray(node.attrs)) throw new TRPCError({ code: "BAD_REQUEST", message: "Atributos Tiptap inválidos." });
      const attrs = node.attrs as JsonObject;
      if (node.type === "heading" && [2, 3].includes(Number(attrs.level))) result.attrs = { level: Number(attrs.level) };
      if (node.type === "taskItem") result.attrs = { checked: attrs.checked === true };
      if (node.type === "orderedList" && Number.isInteger(attrs.start) && Number(attrs.start) > 0 && Number(attrs.start) <= 999) result.attrs = { start: Number(attrs.start) };
      if (node.type === "image") {
        const attachmentId = typeof attrs.attachmentId === "string" && uuidPattern.test(attrs.attachmentId) ? attrs.attachmentId : null;
        const src = ""; // Never persist temporary or externally hosted image URLs.
        result.attrs = { src, alt: typeof attrs.alt === "string" ? attrs.alt.slice(0, 300) : null, title: typeof attrs.title === "string" ? attrs.title.slice(0, 300) : null, ...(attachmentId ? { attachmentId } : {}) };
      }
      if (node.type === "youtube") {
        const src = typeof attrs.src === "string" ? attrs.src : "";
        if (!/^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/.test(src)) throw new TRPCError({ code: "BAD_REQUEST", message: "O conteúdo contém um endereço de vídeo não permitido." });
        result.attrs = { src, width: 640, height: 360 };
      }
    }
    if (Array.isArray(node.marks)) {
      result.marks = node.marks.filter(mark => mark && typeof mark === "object" && allowedMarks.has((mark as JsonObject).type as string)).map(mark => {
        const item = mark as JsonObject;
        if (item.type === "link") {
          const href = (item.attrs as JsonObject | undefined)?.href;
          if (typeof href !== "string" || !/^https:\/\//i.test(href) || href.length > 2048) return null;
          return { type: "link", attrs: { href } };
        }
        return { type: item.type };
      }).filter(Boolean);
    }
    if (Array.isArray(node.content)) result.content = node.content.map(child => visit(child, depth + 1));
    return result;
  };
  const safe = visit(input, 0);
  if (safe.type !== "doc" || !Array.isArray(safe.content)) throw new TRPCError({ code: "BAD_REQUEST", message: "Documento Tiptap inválido." });
  return safe;
}

export function legacyDescriptionDocument(description: string | null | undefined) {
  return { type: "doc", content: (description ?? "").split(/\r?\n/).map(text => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) })) };
}
