import { describe,expect,it,vi } from "vitest";
import { getActiveSupabaseAccessToken, putToSupabaseSignedUpload, type SupabaseAuthSessionClient } from "../client/src/lib/supabaseUploadAuth";

function fakeAuth(session:{access_token:string;expires_at?:number}|null, refreshed?:{access_token:string;expires_at?:number}|null):SupabaseAuthSessionClient {
 return {auth:{getSession:vi.fn(async()=>({data:{session},error:null})),refreshSession:vi.fn(async()=>({data:{session:refreshed??null},error:null}))}};
}
describe("Supabase Auth token for Scanner uploads",()=>{
 it("uses access token of active session without refreshing",async()=>{const auth=fakeAuth({access_token:"jwt-valid",expires_at:5000});await expect(getActiveSupabaseAccessToken(auth,1000)).resolves.toBe("jwt-valid");expect(auth.auth.refreshSession).not.toHaveBeenCalled();});
 it("renews session when expiry is within one minute",async()=>{const auth=fakeAuth({access_token:"jwt-old",expires_at:1050},{access_token:"jwt-refreshed",expires_at:5000});await expect(getActiveSupabaseAccessToken(auth,1000)).resolves.toBe("jwt-refreshed");expect(auth.auth.refreshSession).toHaveBeenCalledOnce();});
 it("rejects missing session rather than sending anonymous upload",async()=>{const auth=fakeAuth(null);await expect(getActiveSupabaseAccessToken(auth,1000)).rejects.toThrow("não está ativa");});
 it("uses the exact signed URL, bearer JWT, and declared MIME on PUT",async()=>{const fetcher=vi.fn(async()=>new Response(null,{status:200}));const blob=new Blob(["pixels"],{type:"image/jpeg"});await putToSupabaseSignedUpload("https://storage.test/object/upload/sign/bucket/path?token=opaque","jwt-user",blob,"image/jpeg",fetcher as unknown as typeof fetch);expect(fetcher).toHaveBeenCalledWith("https://storage.test/object/upload/sign/bucket/path?token=opaque",expect.objectContaining({method:"PUT",body:blob,headers:{Authorization:"Bearer jwt-user","Content-Type":"image/jpeg"}}));});
});
