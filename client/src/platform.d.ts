export {};
declare global {
  interface Window {
    __MANUS_CONFIG__?: {
      supabaseUrl: string; supabaseAnonKey: string; apiUrl: string; apiBrowserKey: string;
    };
  }
}
