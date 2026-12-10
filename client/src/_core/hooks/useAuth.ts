import { supabase } from "@/lib/supabase";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export function useAuth() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Awaited<ReturnType<typeof supabase.auth.getSession>>["data"]["session"]>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) { setSession(data.session); setLoading(false); } });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession); setLoading(false);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);
  const user = session?.user ? {
    id: session.user.id,
    openId: session.user.id,
    email: session.user.email ?? null,
    name: String(session.user.user_metadata?.full_name ?? session.user.user_metadata?.name ?? session.user.email ?? ""),
  } : null;
  return { user, loading, isAuthenticated: Boolean(session), logout: async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    await queryClient.cancelQueries();
    queryClient.clear();
  } };
}
