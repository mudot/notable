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
  if(result.error || !result.data.session?.access_token) throw new Error("Sua sessão expirou e não pôde ser renovada. Entre novamente.");
  session=result.data.session;
 }
 if(!session?.access_token) throw new Error("Sua sessão não está ativa. Entre novamente para enviar a imagem.");
 return session.access_token;
}

/** Produz o header Bearer para chamadas tRPC; renova preventivamente tokens quase expirados. */
export async function getSupabaseTrpcHeaders(client:SupabaseAuthSessionClient, nowSeconds=Math.floor(Date.now()/1000)) {
 let result=await client.auth.getSession();
 if(result.error) throw new Error("Não foi possível validar sua sessão para acessar o servidor.");
 let session=result.data.session;
 if(!session?.access_token) return {};
 if(session.expires_at!==undefined && session.expires_at<=nowSeconds+60){
  result=await client.auth.refreshSession();
  if(result.error || !result.data.session?.access_token) throw new Error("Sua sessão expirou e não pôde ser renovada. Entre novamente.");
  session=result.data.session;
 }
 return { Authorization:`Bearer ${session.access_token}` };
}

/** Envia com o access token atual; se o servidor devolver 401, renova e repete uma única vez. */
export async function fetchWithSupabaseAuthRetry(
 client:SupabaseAuthSessionClient,
 input:RequestInfo|URL,
 init:RequestInit,
 fetcher:typeof fetch=fetch,
) {
 const send=async(token:string)=>{
  const headers=new Headers(init.headers);
  headers.set("Authorization",`Bearer ${token}`);
  return fetcher(input,{...init,headers});
 };
 const accessToken=await getActiveSupabaseAccessToken(client);
 const response=await send(accessToken);
 if(response.status!==401) return response;
 const refreshed=await client.auth.refreshSession();
 if(refreshed.error||!refreshed.data.session?.access_token){
  throw new Error("Sua sessão expirou e não pôde ser renovada. Entre novamente.");
 }
 return send(refreshed.data.session.access_token);
}
