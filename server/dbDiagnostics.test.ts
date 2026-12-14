import { describe, expect, it } from "vitest";
import { databaseTargetForLog, pluginListErrorDetails } from "./dbDiagnostics";

describe("database startup target logging", () => {
  it("identifies the Supabase project on a shared pooler without exposing credentials", () => {
    const result = databaseTargetForLog(
      "postgresql://postgres.pidyuctwxpabgenxsdfy:secret-password@aws-0-us-west-2.pooler.supabase.com:5432/postgres",
    );

    expect(result).toEqual({
      host: "aws-0-us-west-2.pooler.supabase.com:5432",
      projectRef: "pidyuctwxpabgenxsdfy",
    });
    expect(JSON.stringify(result)).not.toContain("secret-password");
    expect(JSON.stringify(result)).not.toContain("postgres.");
  });

  it("extracts the project reference from a direct Supabase database host", () => {
    expect(databaseTargetForLog("postgresql://postgres:secret@db.pidyuctwxpabgenxsdfy.supabase.co:5432/postgres")).toEqual({
      host: "db.pidyuctwxpabgenxsdfy.supabase.co:5432",
      projectRef: "pidyuctwxpabgenxsdfy",
    });
  });

  it("does not print a malformed or missing connection string", () => {
    expect(databaseTargetForLog(undefined)).toEqual({ host: "not configured", projectRef: null });
    expect(databaseTargetForLog("not-a-url")).toEqual({ host: "invalid URL", projectRef: null });
  });

  it("keeps plugin.list message, code and stack while redacting credentials", () => {
    const error = Object.assign(
      new Error("connect failed: postgresql://postgres.ref:top-secret@db.example.test/postgres?password=another-secret Bearer abc123"),
      { code: "ECONNREFUSED" },
    );

    const details = pluginListErrorDetails(error);
    expect(details.code).toBe("ECONNREFUSED");
    expect(details.message).toContain("connect failed");
    expect(details.stack).toContain("Error: connect failed");
    expect(JSON.stringify(details)).not.toContain("top-secret");
    expect(JSON.stringify(details)).not.toContain("another-secret");
    expect(JSON.stringify(details)).not.toContain("abc123");
  });
});
