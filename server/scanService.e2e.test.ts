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
 let db:Awaited<ReturnType<typeof createPgliteTestDb>>; let owner:number;
 beforeAll(async()=>{process.env.SUPABASE_URL="https://storage.test";process.env.SUPABASE_SERVICE_ROLE_KEY="test-only";db=await createPgliteTestDb();});
 beforeEach(async()=>{mocks.objects.clear();mocks.remove.mockClear();await db.delete(scans);await db.delete(users);const [u]=await db.insert(users).values({openId:`scan-${randomUUID()}`}).returning({id:users.id});owner=u.id;});
 afterAll(async()=>{await closeDbForTests().catch(()=>undefined);delete process.env.SUPABASE_SERVICE_ROLE_KEY;},30000);
 it("reserva upload privado isolado no caminho do utilizador",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20});expect(r.signedUrl).toContain("storage.test");const [row]=await db.select().from(scans).where(eq(scans.id,r.id));expect(row).toMatchObject({userId:owner,name:"foto.jpg",sizeBytes:20});});
 it("confirma metadados reais e remove objeto e registo ao excluir",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20});const path=`users/${owner}/scans/${r.id}`;mocks.objects.set(path,{name:r.id,metadata:{size:20,mimetype:"image/jpeg"}});await expect(scanService.confirm(owner,r.id)).resolves.toEqual({success:true});await expect(scanService.remove(owner,r.id)).resolves.toEqual({success:true});expect(mocks.remove).toHaveBeenCalledWith([path]);expect(await db.select().from(scans)).toEqual([]);});
 it("remove upload inconsistente e a respetiva reserva",async()=>{const r=await scanService.create(owner,{name:"foto.jpg",mimeType:"image/jpeg",sizeBytes:20});mocks.objects.set(`users/${owner}/scans/${r.id}`,{name:r.id,metadata:{size:19,mimetype:"image/jpeg"}});await expect(scanService.confirm(owner,r.id)).rejects.toMatchObject({code:"BAD_REQUEST"});expect(await db.select().from(scans)).toEqual([]);});
});
