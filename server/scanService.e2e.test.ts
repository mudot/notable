import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { scans, users } from "../drizzle/schema";
import { scanService } from "./scanService";
import { createPgliteTestDb } from "./testDb";
import { closeDbForTests } from "./db";

const mocks=vi.hoisted(()=>({objects:new Map<string,{name:string;metadata:{size:number;mimetype:string}}>(), remove:vi.fn(),upload:vi.fn()}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({storage:{from:()=>({createSignedUploadUrl:async(path:string)=>({data:{signedUrl:`https://storage.test/${encodeURIComponent(path)}`,path,token:"t"},error:null}),list:async(folder:string)=>({data:[...mocks.objects.values()].filter(o=>o.name&&[...mocks.objects.keys()].some(k=>k.startsWith(folder)&&k.endsWith(o.name))),error:null}),remove:async(paths:string[])=>{mocks.remove(paths);paths.forEach(p=>mocks.objects.delete(p));return {data:[],error:null}},createSignedUrl:async()=>({data:{signedUrl:"https://storage.test/private"},error:null})})}})}));

describe("Scanner E2E com PGlite e Storage mockado",()=>{
 let db:Awaited<ReturnType<typeof createPgliteTestDb>>; let owner:number; let ownerSub:string;
 beforeAll(async()=>{process.env.SUPABASE_URL="https://storage.test";process.env.SUPABASE_SERVICE_ROLE_KEY="test-only";db=await createPgliteTestDb();});
 beforeEach(async()=>{mocks.objects.clear();mocks.remove.mockClear();await db.delete(scans);await db.delete(users);ownerSub=`scan-${randomUUID()}`;const [u]=await db.insert(users).values({openId:ownerSub}).returning({id:users.id});owner=u.id;});
 afterAll(async()=>{await closeDbForTests().catch(()=>undefined);delete process.env.SUPABASE_SERVICE_ROLE_KEY;},30000);
 it("reserva upload privado isolado no caminho do utilizador",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20},ownerSub);expect(r.signedUrl).toContain("storage.test");expect(r.path).toBe(`${ownerSub}/scans/${r.id}`);const [row]=await db.select().from(scans).where(eq(scans.id,r.id));expect(row).toMatchObject({userId:owner,name:"foto.jpg",sizeBytes:20});});
 it("confirma metadados reais e remove objeto e registo ao excluir",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20},ownerSub);const path=`${ownerSub}/scans/${r.id}`;mocks.objects.set(path,{name:r.id,metadata:{size:20,mimetype:"image/jpeg"}});await expect(scanService.confirm(owner,r.id)).resolves.toEqual({success:true});await expect(scanService.remove(owner,r.id)).resolves.toEqual({success:true});expect(mocks.remove).toHaveBeenCalledWith([path]);expect(await db.select().from(scans)).toEqual([]);});
 it("remove upload inconsistente e a respetiva reserva",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20},ownerSub);mocks.objects.set(`${ownerSub}/scans/${r.id}`,{name:r.id,metadata:{size:19,mimetype:"image/jpeg"}});await expect(scanService.confirm(owner,r.id)).rejects.toMatchObject({code:"BAD_REQUEST"});expect(await db.select().from(scans)).toEqual([]);});
 it("persiste texto OCR e impede escrita por outro utilizador",async()=>{const r=await scanService.create(owner,{name:"nota.jpg",mimeType:"image/jpeg",sizeBytes:20},ownerSub);await expect(scanService.saveOcrText(owner,r.id,"texto reconhecido")).resolves.toEqual({success:true});const [saved]=await db.select().from(scans).where(eq(scans.id,r.id));expect(saved.ocrText).toBe("texto reconhecido");await expect(scanService.saveOcrText(owner+1000,r.id,"indevido")).rejects.toMatchObject({code:"NOT_FOUND"});});
 it("renomeia a digitalização apenas dentro do âmbito do seu proprietário",async()=>{const r=await scanService.create(owner,{name:"antes.jpg",mimeType:"image/jpeg",sizeBytes:20},ownerSub);await expect(scanService.rename(owner,r.id,"depois.jpg")).resolves.toEqual({success:true});const [saved]=await db.select().from(scans).where(eq(scans.id,r.id));expect(saved.name).toBe("depois.jpg");await expect(scanService.rename(owner+1000,r.id,"alheio.jpg")).resolves.toEqual({success:true});const [unchanged]=await db.select().from(scans).where(eq(scans.id,r.id));expect(unchanged.name).toBe("depois.jpg");});
});
