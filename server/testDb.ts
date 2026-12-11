import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../drizzle/schema";
import { installDbForTests, type TestDatabase } from "./db";

/** Each E2E suite gets a fresh in-memory PostgreSQL-compatible database and baseline. */
export async function createPgliteTestDb(): Promise<TestDatabase> {
  const client = new PGlite();
  try {
    const migration = await readFile(resolve(process.cwd(), "drizzle/postgres/0000_postgres_baseline.sql"), "utf8");
    await client.exec(migration.replace(/--> statement-breakpoint/g, ""));
    const scansMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0001_scans.sql"), "utf8");
    await client.exec(scansMigration);
    const calendarMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0002_google_calendar_bidirectional.sql"), "utf8");
    await client.exec(calendarMigration);
    const teamsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0003_teams_foundation.sql"), "utf8");
    await client.exec(teamsMigration.replace(/--> statement-breakpoint/g, ""));
    const teamTasksMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0004_team_tasks.sql"), "utf8");
    await client.exec(teamTasksMigration.replace(/--> statement-breakpoint/g, ""));
    const teamCommunicationMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0005_team_communication.sql"), "utf8");
    await client.exec(teamCommunicationMigration.replace(/--> statement-breakpoint/g, ""));
    const teamActivityMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0006_team_activity_subtasks_attachments_notifications.sql"), "utf8");
    await client.exec(teamActivityMigration.replace(/--> statement-breakpoint/g, ""));
    const teamExtensionsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0007_team_extensions_time_tracking.sql"), "utf8");
    await client.exec(teamExtensionsMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0008_team_jira_integration.sql"), "utf8");
    await client.exec(teamJiraMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraApiTokenMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0009_team_jira_api_token.sql"), "utf8");
    await client.exec(teamJiraApiTokenMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraApiTokenTypeMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0010_team_jira_api_token_type.sql"), "utf8");
    await client.exec(teamJiraApiTokenTypeMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraServiceRequestsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0011_team_jira_service_requests.sql"), "utf8");
    await client.exec(teamJiraServiceRequestsMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraBrowserMfaMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0012_team_jira_browser_mfa_sessions.sql"), "utf8");
    await client.exec(teamJiraBrowserMfaMigration.replace(/--> statement-breakpoint/g, ""));
    const teamJiraBrowserStorageMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0013_team_jira_browser_storage_state.sql"), "utf8");
    await client.exec(teamJiraBrowserStorageMigration.replace(/--> statement-breakpoint/g, ""));
    const taskContentMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0014_task_content_json.sql"), "utf8");
    await client.exec(taskContentMigration.replace(/--> statement-breakpoint/g, ""));
    const taskBoardsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0015_task_boards.sql"), "utf8");
    await client.exec(taskBoardsMigration);
    const userPluginsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0016_user_plugins.sql"), "utf8");
    await client.exec(userPluginsMigration.replace(/--> statement-breakpoint/g, ""));
    const pluginMarketplaceMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0017_plugin_marketplace.sql"), "utf8");
    await client.exec(pluginMarketplaceMigration.replace(/--> statement-breakpoint/g, ""));
    const taskSharesMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0018_task_shares.sql"), "utf8");
    await client.exec(taskSharesMigration.replace(/--> statement-breakpoint/g, ""));
    const pluginVisibilityMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0019_bent_miracleman.sql"), "utf8");
    await client.exec(pluginVisibilityMigration.replace(/--> statement-breakpoint/g, ""));
    const developerApiMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0020_chunky_war_machine.sql"), "utf8");
    await client.exec(developerApiMigration.replace(/--> statement-breakpoint/g, ""));
    const financeMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0021_finance_transactions.sql"), "utf8");
    await client.exec(financeMigration.replace(/--> statement-breakpoint/g, ""));
    const spreadsheetMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0022_silent_machine_man.sql"), "utf8");
    await client.exec(spreadsheetMigration.replace(/--> statement-breakpoint/g, ""));
    const taskFinanceLinkMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0023_task_finance_transaction_link.sql"), "utf8");
    await client.exec(taskFinanceLinkMigration.replace(/--> statement-breakpoint/g, ""));
    const financePaidMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0024_finance_transaction_paid_status.sql"), "utf8");
    await client.exec(financePaidMigration.replace(/--> statement-breakpoint/g, ""));
    const ociosityReportsMigration = await readFile(resolve(process.cwd(), "drizzle/postgres/0025_ociosity_reports.sql"), "utf8");
    await client.exec(ociosityReportsMigration.replace(/--> statement-breakpoint/g, ""));
    const database = drizzle(client, { schema });
    installDbForTests(database as unknown as TestDatabase, () => client.close());
    return database as unknown as TestDatabase;
  } catch (error) {
    await client.close();
    throw error;
  }
}
