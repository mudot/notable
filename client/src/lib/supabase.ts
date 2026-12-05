import { createClient } from "@supabase/supabase-js";

const config = typeof window === "undefined" ? undefined : window.__MANUS_CONFIG__;
export const supabase = createClient(config?.supabaseUrl || "https://invalid.supabase.co", config?.supabaseAnonKey || "missing-anon-key", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
