export type AuthSession = { access_token:string; expires_at?:number };
export type AuthResponse = { data:{session:AuthSession|null}; error:unknown|null };
export type SupabaseAuthSessionClient = {
 auth:{
  getSession:()=>Promise<AuthResponse>;
  refreshSession:()=>Promise<AuthResponse>;
 }
};

/** Obtém JWT ativo; renova preventivamente quando expira no próximo minuto. */
export async function getActiveSupabaseAccessToken(client:SupabaseAuthSessionClient, nowSeconds=Math.floor(Date.now()/1000)) {
 let result=await client.auth.getSession();
 if(result.error) throw new Error("Não foi possível validar sua sessão. Entre novamente.");
 let session=result.data.session;
 if(session && session.expires_at!==undefined && session.expires_at<=nowSeconds+60){
  result=await client.auth.refreshSession();
  if(result.error) throw new Error("Sua sessão expirou e não pôde ser renovada. Entre novamente.");
  session=result.data.session;
 }
 if(!session?.access_token) throw new Error("Sua sessão não está ativa. Entre novamente para enviar a imagem.");
 return session.access_token;
}

export async function putToSupabaseSignedUpload(url:string, token:string, body:Blob, mimeType:string, fetcher:typeof fetch=fetch) {
 const response=await fetcher(url,{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":mimeType},body});
 if(!response.ok) throw new Error(response.status===401?"Sessão do Supabase inválida. Entre novamente e tente o envio.":"O envio falhou. Tente novamente.");
 return response;
}
