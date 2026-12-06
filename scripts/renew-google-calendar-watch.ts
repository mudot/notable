import "dotenv/config";
import { closeDb } from "../server/db";
import { renewExpiringGoogleCalendarWatches } from "../server/googleCalendarService";

async function main() {
  try {
    const summary = await renewExpiringGoogleCalendarWatches();
    console.log("[Google Calendar watch renewal]", JSON.stringify(summary));
    if (summary.needsReconnect > 0) {
      console.warn("[Google Calendar watch renewal] contas aguardando reconexão; renovação ignorada para essas contas", { count: summary.needsReconnect });
    }
    if (summary.failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error("[Google Calendar watch renewal] execução falhou", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  } finally {
    await closeDb().catch(() => undefined);
  }
}

void main();
