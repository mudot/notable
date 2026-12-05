import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createClient } from "@supabase/supabase-js";
import { scans } from "../drizzle/schema";
import { getDb } from "./db";

const bucket = () => process.env.SUPABASE_SCANS_BUCKET?.trim() || "notable-scans";
function storage() {
  const url = process.env.SUPABASE_URL?.trim(); const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Scanner não configurado neste ambiente." });
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(bucket());
}
async function db() { const value = await getDb(); if (!value) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." }); return value; }
export const scanService = {
 async create(userId:number, input:{name:string; mimeType:string; sizeBytes:number}, subject:string) {
  if (!subject || subject.includes("/") || subject === "." || subject === "..") throw new TRPCError({code:"UNAUTHORIZED",message:"Identidade Supabase inválida para o upload."});
  if (!/^image\/(jpeg|png|webp)$/.test(input.mimeType) || input.sizeBytes < 1 || input.sizeBytes > 25*1024*1024) throw new TRPCError({code:"BAD_REQUEST",message:"Use JPG, PNG ou WebP até 25 MB."});
  const id=randomUUID(), path=`${subject}/scans/${id}`; const store=storage();
  const {data,error}=await store.createSignedUploadUrl(path,{upsert:false});
  if(error||!data?.signedUrl) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível preparar o envio."});
  const database=await db(); await database.insert(scans).values({id,userId,storagePath:path,name:input.name.slice(0,255),mimeType:input.mimeType,sizeBytes:input.sizeBytes});
  return {id,signedUrl:data.signedUrl,path:data.path,token:data.token};
 },
 async confirm(userId:number,id:string) {
  const database=await db(); const [row]=await database.select().from(scans).where(and(eq(scans.id,id),eq(scans.userId,userId))).limit(1);
  if(!row) throw new TRPCError({code:"NOT_FOUND",message:"Digitalização não encontrada."});
  const parts=row.storagePath.split("/"); const objectName=parts.pop()!; const folder=parts.join("/"); const {data,error}=await storage().list(folder,{search:objectName,limit:20});
  const object=data?.find(item=>item.name===objectName); const size=Number(object?.metadata?.size??object?.metadata?.contentLength); const mime=String(object?.metadata?.mimetype??object?.metadata?.contentType??"").toLowerCase();
  if(error||!object||size!==row.sizeBytes||mime!==row.mimeType){await storage().remove([row.storagePath]);await database.delete(scans).where(eq(scans.id,id));throw new TRPCError({code:"BAD_REQUEST",message:"O arquivo não corresponde ao tipo ou tamanho declarado e foi removido."});}
  return {success:true};
 },
 async list(userId:number) { return (await db()).select({id:scans.id,name:scans.name,mimeType:scans.mimeType,sizeBytes:scans.sizeBytes,ocrText:scans.ocrText,createdAt:scans.createdAt}).from(scans).where(eq(scans.userId,userId)).orderBy(desc(scans.createdAt)); },
 async rename(userId:number,id:string,name:string) { await (await db()).update(scans).set({name:name.slice(0,255)}).where(and(eq(scans.id,id),eq(scans.userId,userId))); return {success:true}; },
 async saveOcrText(userId:number,id:string,ocrText:string) { const database=await db(); const [row]=await database.select({id:scans.id}).from(scans).where(and(eq(scans.id,id),eq(scans.userId,userId))).limit(1); if(!row) throw new TRPCError({code:"NOT_FOUND",message:"Digitalização não encontrada."}); await database.update(scans).set({ocrText:ocrText.slice(0,100000)}).where(and(eq(scans.id,id),eq(scans.userId,userId))); return {success:true}; },
 async remove(userId:number,id:string) { const database=await db(); const [row]=await database.select().from(scans).where(and(eq(scans.id,id),eq(scans.userId,userId))).limit(1); if(!row) throw new TRPCError({code:"NOT_FOUND",message:"Digitalização não encontrada."}); const {error}=await storage().remove([row.storagePath]); if(error) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível excluir a imagem."}); await database.delete(scans).where(eq(scans.id,id)); return {success:true}; },
 async cancel(userId:number,id:string) { const database=await db(); const [row]=await database.select().from(scans).where(and(eq(scans.id,id),eq(scans.userId,userId))).limit(1); if(!row) return {success:true}; const {error}=await storage().remove([row.storagePath]); if(error) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível limpar o envio incompleto."}); await database.delete(scans).where(eq(scans.id,id)); return {success:true}; },
 async download(userId:number,id:string) { const [row]=await (await db()).select().from(scans).where(and(eq(scans.id,id),eq(scans.userId,userId))).limit(1); if(!row) throw new TRPCError({code:"NOT_FOUND",message:"Digitalização não encontrada."}); const {data,error}=await storage().createSignedUrl(row.storagePath,300); if(error||!data?.signedUrl) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível abrir a imagem."}); return {url:data.signedUrl}; }
};
