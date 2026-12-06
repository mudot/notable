import { afterEach, describe, expect, it, vi } from "vitest";
import { upsertUser } from "./db";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runtime PostgreSQL configuration", () => {
  it("requires SUPABASE_DATABASE_URL and never falls back to DATABASE_URL", async () => {
    vi.stubEnv("SUPABASE_DATABASE_URL", "");
    vi.stubEnv("DATABASE_URL", "postgresql://must-not-be-used.invalid/database");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(upsertUser({ openId: "test-user" })).rejects.toThrow(
      "Database is not available: SUPABASE_DATABASE_URL is not configured",
    );

    expect(log).toHaveBeenCalledWith(
      "[Database] SUPABASE_DATABASE_URL is AUSENTE; DATABASE_URL não é fallback de runtime.",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("must-not-be-used.invalid");
  });
});
