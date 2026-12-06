// Platform values are read at use time. See the Webdev service/authentication skills.
export const ENV = {
  get databaseUrl() { return process.env.SUPABASE_DATABASE_URL ?? ""; },
  get supabaseUrl() { return process.env.SUPABASE_URL ?? ""; },
  get supabaseAnonKey() { return process.env.SUPABASE_ANON_KEY ?? ""; },
  get supabaseServiceRoleKey() { return process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""; },
  get googleOAuthStateSecret() { return process.env.GOOGLE_OAUTH_STATE_SECRET ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
  get googleCalendarClientId() { return process.env.GOOGLE_CLIENT_ID ?? process.env.GOOGLE_CALENDAR_CLIENT_ID ?? ""; },
  get googleCalendarClientSecret() { return process.env.GOOGLE_CLIENT_SECRET ?? process.env.GOOGLE_CALENDAR_CLIENT_SECRET ?? ""; },
  get googleCalendarRedirectUri() { return process.env.GOOGLE_REDIRECT_URI ?? process.env.GOOGLE_CALENDAR_REDIRECT_URI ?? ""; },
  get googleCalendarWebhookUrl() { return process.env.GOOGLE_CALENDAR_WEBHOOK_URL ?? ""; },
};
