import "dotenv/config";
import { attachmentService, ORPHAN_PENDING_AGE_MS } from "../server/taskAttachments";

async function main() {
  if (!attachmentService.isConfigured()) {
    throw new Error("Recurso de anexos não configurado neste ambiente.");
  }
  const cutoff = new Date(Date.now() - ORPHAN_PENDING_AGE_MS);
  const result = await attachmentService.cleanupOrphans(cutoff);
  console.info(`Pendências antigas removidas: ${result.removed}`);
}

main().catch(error => {
  console.error("Falha na limpeza manual de anexos órfãos:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
