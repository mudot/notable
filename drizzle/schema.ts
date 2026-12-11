import {
  bigint,
  boolean,
  date,
  decimal,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import type { TaskRecurrenceRule } from "../shared/taskRecurrence";

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const taskPriorityEnum = pgEnum("task_priority", ["low", "medium", "high", "urgent"]);
export const taskStatusEnum = pgEnum("task_status", ["todo", "in_progress", "done"]);
export const attachmentStatusEnum = pgEnum("attachment_status", ["pending", "confirmed"]);
export const calendarSyncDirectionEnum = pgEnum("calendar_sync_direction", ["app", "google"]);
export const teamRoleEnum = pgEnum("team_role", ["owner", "admin", "member"]);
export const teamFeedTypeEnum = pgEnum("team_feed_type", ["message", "poll", "system"]);
export const teamNotificationTypeEnum = pgEnum("team_notification_type", ["task_assigned", "mention", "new_poll", "group_invite", "new_task", "new_message", "task_completed", "subtask_assigned"]);
export const pluginReviewStatusEnum = pgEnum("plugin_review_status", ["pending", "approved", "rejected"]);
export const pluginVisibilityEnum = pgEnum("plugin_visibility", ["public", "private"]);
export const financeTransactionTypeEnum = pgEnum("finance_transaction_type", ["income", "expense"]);
export const ociosityReportTypeEnum = pgEnum("ociosity_report_type", ["daily", "compiled"]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: userRoleEnum("role").default("user").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
});

export const teams = pgTable("teams", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, table => ({ ownerIdx: index("teams_owner_id_idx").on(table.ownerId) }));

export const teamMembers = pgTable("team_members", {
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: teamRoleEnum("role").default("member").notNull(),
  joinedAt: timestamp("joinedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  membershipPk: primaryKey({ name: "team_members_pkey", columns: [table.teamId, table.userId] }),
  userIdx: index("team_members_user_id_idx").on(table.userId),
}));

export const teamTasks = pgTable("team_tasks", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  status: taskStatusEnum("status").default("todo").notNull(),
  priority: taskPriorityEnum("priority").default("medium").notNull(),
  assigneeId: integer("assigneeId").references(() => users.id, { onDelete: "set null" }),
  createdById: integer("createdById").notNull().references(() => users.id, { onDelete: "cascade" }),
  dueDate: timestamp("dueDate", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  teamIdx: index("team_tasks_team_id_idx").on(table.teamId),
  assigneeIdx: index("team_tasks_assignee_id_idx").on(table.assigneeId),
  dueIdx: index("team_tasks_due_date_idx").on(table.dueDate),
}));

export const teamExtensions = pgTable("team_extensions", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  extensionId: varchar("extensionId", { length: 80 }).notNull(),
  isEnabled: boolean("isEnabled").default(true).notNull(),
  settingsJson: jsonb("settingsJson").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ teamExtensionUnique: uniqueIndex("team_extensions_team_extension_unique").on(table.teamId, table.extensionId), teamIdx: index("team_extensions_team_id_idx").on(table.teamId) }));

export const teamJiraConnections = pgTable("team_jira_connections", {
  teamId: integer("teamId").primaryKey().references(() => teams.id, { onDelete: "cascade" }),
  authMethod: varchar("authMethod", { length: 32 }).default("oauth").notNull(),
  apiTokenType: varchar("apiTokenType", { length: 16 }),
  clientId: varchar("clientId", { length: 255 }).notNull(),
  clientSecretCiphertext: text("clientSecretCiphertext").notNull(),
  accessTokenCiphertext: text("accessTokenCiphertext"),
  refreshTokenCiphertext: text("refreshTokenCiphertext"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt", { withTimezone: true, mode: "date" }),
  cloudId: varchar("cloudId", { length: 255 }),
  siteName: varchar("siteName", { length: 255 }),
  siteUrl: varchar("siteUrl", { length: 512 }),
  scope: varchar("scope", { length: 1024 }),
  oauthStateJti: varchar("oauthStateJti", { length: 64 }),
  connectedById: integer("connectedById").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
});

export const teamJiraIssueLinks = pgTable("team_jira_issue_links", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  taskId: integer("taskId").notNull().references(() => teamTasks.id, { onDelete: "cascade" }),
  jiraIssueId: varchar("jiraIssueId", { length: 128 }).notNull(),
  issueKey: varchar("issueKey", { length: 64 }).notNull(),
  issueUrl: varchar("issueUrl", { length: 1024 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  teamIssueUnique: uniqueIndex("team_jira_issue_links_team_issue_unique").on(table.teamId, table.jiraIssueId),
  teamTaskUnique: uniqueIndex("team_jira_issue_links_team_task_unique").on(table.teamId, table.taskId),
  teamIdx: index("team_jira_issue_links_team_id_idx").on(table.teamId),
}));

export const teamJiraServiceRequests = pgTable("team_jira_service_requests", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  issueId: varchar("issueId", { length: 128 }).notNull(),
  issueKey: varchar("issueKey", { length: 64 }).notNull(),
  summary: varchar("summary", { length: 500 }).notNull(),
  status: varchar("status", { length: 255 }),
  reporterName: varchar("reporterName", { length: 255 }),
  requestCreatedAt: timestamp("requestCreatedAt", { withTimezone: true, mode: "date" }),
  assigneeName: varchar("assigneeName", { length: 255 }),
  priorityName: varchar("priorityName", { length: 128 }),
  lastCommentId: varchar("lastCommentId", { length: 128 }),
  lastCommentAt: timestamp("lastCommentAt", { withTimezone: true, mode: "date" }),
  hasNewReply: boolean("hasNewReply").default(false).notNull(),
  syncedAt: timestamp("syncedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  teamIssueUnique: uniqueIndex("team_jira_service_requests_team_issue_unique").on(table.teamId, table.issueId),
  teamIssueKeyUnique: uniqueIndex("team_jira_service_requests_team_issue_key_unique").on(table.teamId, table.issueKey),
  teamCreatedIdx: index("team_jira_service_requests_team_created_idx").on(table.teamId, table.requestCreatedAt),
}));

export const teamJiraBrowserSessions = pgTable("team_jira_browser_sessions", {
  id: uuid("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 32 }).$type<"starting" | "awaiting_login" | "awaiting_approval" | "complete" | "failed" | "expired">().default("starting").notNull(),
  challengeNumber: varchar("challengeNumber", { length: 2 }),
  requests: jsonb("requests").$type<Array<{ issueKey: string; summary: string; status: string; reporter: string; createdAt: string }> | null>(),
  siteUrl: varchar("siteUrl", { length: 512 }),
  storageStateCiphertext: text("storageStateCiphertext"),
  errorMessage: varchar("errorMessage", { length: 512 }),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  userTeamIdx: index("team_jira_browser_sessions_user_team_idx").on(table.userId, table.teamId),
  expiryIdx: index("team_jira_browser_sessions_expiry_idx").on(table.expiresAt),
}));

export const teamTimeSessions = pgTable("team_time_sessions", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  taskId: integer("taskId").notNull().references(() => teamTasks.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  startedAt: timestamp("startedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  endedAt: timestamp("endedAt", { withTimezone: true, mode: "date" }),
}, table => ({ activeUserUnique: uniqueIndex("team_time_sessions_one_active_user_idx").on(table.userId).where(sql`${table.endedAt} is null`), teamUserIdx: index("team_time_sessions_team_user_idx").on(table.teamId, table.userId), taskIdx: index("team_time_sessions_task_idx").on(table.taskId) }));

export const teamPolls = pgTable("team_polls", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  question: varchar("question", { length: 500 }).notNull(),
  createdById: integer("createdById").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ teamIdx: index("team_polls_team_created_idx").on(table.teamId, table.createdAt) }));

export const teamPollOptions = pgTable("team_poll_options", {
  id: serial("id").primaryKey(),
  pollId: integer("pollId").notNull().references(() => teamPolls.id, { onDelete: "cascade" }),
  text: varchar("text", { length: 200 }).notNull(),
  votesCount: integer("votesCount").default(0).notNull(),
}, table => ({
  pollIdx: index("team_poll_options_poll_id_idx").on(table.pollId),
}));

export const teamPollVotes = pgTable("team_poll_votes", {
  id: serial("id").primaryKey(),
  pollId: integer("pollId").notNull().references(() => teamPolls.id, { onDelete: "cascade" }),
  optionId: integer("optionId").notNull().references(() => teamPollOptions.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  oneVotePerUser: uniqueIndex("team_poll_votes_poll_user_unique").on(table.pollId, table.userId),
  optionIdx: index("team_poll_votes_option_id_idx").on(table.optionId),
}));

export const teamFeed = pgTable("team_feed", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  authorId: integer("authorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  type: teamFeedTypeEnum("type").default("message").notNull(),
  pollId: integer("pollId").references(() => teamPolls.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  teamCreatedIdx: index("team_feed_team_created_idx").on(table.teamId, table.createdAt),
  pollUnique: uniqueIndex("team_feed_poll_id_unique").on(table.pollId),
}));

export const teamTaskComments = pgTable("team_task_comments", {
  id: serial("id").primaryKey(),
  taskId: integer("taskId").notNull().references(() => teamTasks.id, { onDelete: "cascade" }),
  authorId: integer("authorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ taskCreatedIdx: index("team_task_comments_task_created_idx").on(table.taskId, table.createdAt) }));

export const teamActivityLog = pgTable("team_activity_log", {
  id: serial("id").primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  action: varchar("action", { length: 64 }).notNull(),
  details: jsonb("details").$type<Record<string, string | number | boolean | null>>().default({}).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ teamCreatedIdx: index("team_activity_log_team_created_idx").on(table.teamId, table.createdAt) }));

export const teamSubtasks = pgTable("team_subtasks", {
  id: serial("id").primaryKey(),
  taskId: integer("taskId").notNull().references(() => teamTasks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 240 }).notNull(),
  isCompleted: boolean("isCompleted").default(false).notNull(),
  assigneeId: integer("assigneeId").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ taskIdx: index("team_subtasks_task_id_idx").on(table.taskId), assigneeIdx: index("team_subtasks_assignee_id_idx").on(table.assigneeId) }));

export const teamAttachments = pgTable("team_attachments", {
  id: uuid("id").defaultRandom().primaryKey(),
  teamId: integer("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  taskId: integer("taskId").references(() => teamTasks.id, { onDelete: "cascade" }),
  feedId: integer("feedId").references(() => teamFeed.id, { onDelete: "cascade" }),
  uploaderId: integer("uploaderId").notNull().references(() => users.id, { onDelete: "cascade" }),
  fileUrl: varchar("fileUrl", { length: 512 }).notNull().unique(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  fileType: varchar("fileType", { length: 127 }).notNull(),
  sizeBytes: bigint("sizeBytes", { mode: "number" }).notNull(),
  status: attachmentStatusEnum("status").default("pending").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ teamCreatedIdx: index("team_attachments_team_created_idx").on(table.teamId, table.createdAt), taskIdx: index("team_attachments_task_idx").on(table.taskId), feedIdx: index("team_attachments_feed_idx").on(table.feedId) }));

export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  teamId: integer("teamId").references(() => teams.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 180 }).notNull(),
  message: text("message").notNull(),
  type: teamNotificationTypeEnum("type").notNull(),
  isRead: boolean("isRead").default(false).notNull(),
  link: varchar("link", { length: 512 }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ userCreatedIdx: index("notifications_user_created_idx").on(table.userId, table.createdAt), unreadIdx: index("notifications_user_unread_idx").on(table.userId, table.isRead, table.createdAt) }));

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  color: varchar("color", { length: 24 }).notNull().default("#8B7CE8"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerIdx: index("categories_user_id_idx").on(table.userId) }));

export const taskBoards = pgTable("task_boards", {
  id: serial("id").primaryKey(),
  ownerId: integer("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerUnique: uniqueIndex("task_boards_owner_unique").on(table.ownerId) }));

export const taskBoardColumns = pgTable("task_board_columns", {
  id: serial("id").primaryKey(),
  boardId: integer("board_id").notNull().references(() => taskBoards.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  position: integer("position").notNull(),
  color: varchar("color", { length: 7 }).notNull().default("#8B7CE8"),
  status: taskStatusEnum("status"),
}, table => ({ boardPositionUnique: uniqueIndex("task_board_columns_board_position_unique").on(table.boardId, table.position), boardIdx: index("task_board_columns_board_id_idx").on(table.boardId) }));

export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: integer("categoryId").references(() => categories.id, { onDelete: "set null" }),
  columnId: integer("columnId").references(() => taskBoardColumns.id, { onDelete: "set null" }),
  financeTransactionId: integer("financeTransactionId").references(() => financeTransactions.id, { onDelete: "set null" }),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  contentJson: jsonb("contentJson").$type<Record<string, unknown> | null>(),
  dueAt: timestamp("dueAt", { withTimezone: true, mode: "date" }),
  reminderMinutes: integer("reminderMinutes").default(15),
  priority: taskPriorityEnum("priority").default("medium").notNull(),
  status: taskStatusEnum("status").default("todo").notNull(),
  recurrenceRule: jsonb("recurrenceRule").$type<TaskRecurrenceRule | null>(),
  parentTaskId: integer("parentTaskId").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, table => ({ ownerIdx: index("tasks_user_id_idx").on(table.userId), dueIdx: index("tasks_due_at_idx").on(table.dueAt), parentIdx: index("tasks_parent_task_id_idx").on(table.parentTaskId) }));

export const taskShares = pgTable("task_shares", {
  id: serial("id").primaryKey(),
  taskId: integer("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  sharedWithUserId: integer("sharedWithUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdById: integer("createdById").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  taskRecipientUnique: uniqueIndex("task_shares_task_recipient_unique").on(table.taskId, table.sharedWithUserId),
  recipientIdx: index("task_shares_recipient_id_idx").on(table.sharedWithUserId),
  taskIdx: index("task_shares_task_id_idx").on(table.taskId),
}));

export const subtasks = pgTable("subtasks", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: integer("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 240 }).notNull(),
  done: boolean("done").default(false).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ taskIdx: index("subtasks_task_id_idx").on(table.taskId), ownerIdx: index("subtasks_user_id_idx").on(table.userId) }));

export const taskTemplates = pgTable("task_templates", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: integer("categoryId").references(() => categories.id, { onDelete: "set null" }),
  name: varchar("name", { length: 120 }).notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  priority: taskPriorityEnum("priority").default("medium").notNull(),
  checklist: text("checklist"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerIdx: index("task_templates_user_id_idx").on(table.userId) }));

export const plugins = pgTable("plugins", {
	id: varchar("id", { length: 64 }).primaryKey(),
	name: varchar("name", { length: 120 }).notNull(),
	description: varchar("description", { length: 1000 }).notNull(),
	authorId: integer("authorId").references(() => users.id, { onDelete: "set null" }),
	iconUrl: varchar("iconUrl", { length: 2048 }),
	repoUrl: varchar("repoUrl", { length: 2048 }).notNull(),
	category: varchar("category", { length: 80 }).notNull(),
	visibility: pluginVisibilityEnum("visibility").default("public").notNull(),
	manifest: jsonb("manifest").$type<Record<string, unknown> | null>(),
	status: pluginReviewStatusEnum("status").default("pending").notNull(),
	createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ statusCreatedIdx: index("plugins_status_created_idx").on(table.status, table.createdAt), authorIdx: index("plugins_author_id_idx").on(table.authorId) }));

export const financeTransactions = pgTable("finance_transactions", {
	id: serial("id").primaryKey(),
	userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
	type: financeTransactionTypeEnum("type").notNull(),
	amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
	description: varchar("description", { length: 240 }).notNull(),
  category: varchar("category", { length: 80 }).notNull(),
  date: date("date").notNull(),
  isPaid: boolean("isPaid").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerDateIdx: index("finance_transactions_user_date_idx").on(table.userId, table.date), ownerIdx: index("finance_transactions_user_id_idx").on(table.userId) }));

export const spreadsheets = pgTable("spreadsheets", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, table => ({ ownerUpdatedIdx: index("spreadsheets_user_updated_idx").on(table.userId, table.updatedAt) }));

export const ociosityReports = pgTable("ociosity_reports", {
  id: uuid("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  filename: varchar("filename", { length: 255 }).notNull(),
  type: ociosityReportTypeEnum("type").notNull(),
  rawFileUrl: text("rawFileUrl").notNull(),
  processedFileUrl: text("processedFileUrl").notNull(),
  periodStart: date("periodStart").notNull(),
  periodEnd: date("periodEnd").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerCreatedIdx: index("ociosity_reports_user_created_idx").on(table.userId, table.createdAt) }));

export const developerApiKeys = pgTable("developer_api_keys", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  apiKeyHash: varchar("apiKeyHash", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  lastUsedAt: timestamp("lastUsedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerIdx: index("developer_api_keys_user_id_idx").on(table.userId) }));

export const userPlugins = pgTable("user_plugins", {
	id: serial("id").primaryKey(),
	userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
	pluginId: varchar("pluginId", { length: 64 }).notNull().references(() => plugins.id, { onDelete: "cascade" }),
  isEnabled: boolean("isEnabled").default(true).notNull(),
  settingsJson: jsonb("settingsJson").$type<Record<string, unknown>>().default({}).notNull(),
  installedAt: timestamp("installedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  ownerPluginUnique: uniqueIndex("user_plugins_user_plugin_unique").on(table.userId, table.pluginId),
  ownerIdx: index("user_plugins_user_id_idx").on(table.userId),
}));

export const googleCalendarConnections = pgTable("google_calendar_connections", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessTokenCiphertext: text("accessTokenCiphertext").notNull(),
  refreshTokenCiphertext: text("refreshTokenCiphertext").notNull(),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  scope: varchar("scope", { length: 512 }).notNull(),
  syncToken: text("syncToken"),
  channelId: varchar("channelId", { length: 255 }),
  resourceId: varchar("resourceId", { length: 512 }),
  channelExpiresAt: timestamp("channelExpiresAt", { withTimezone: true, mode: "date" }),
  channelTokenHash: varchar("channelTokenHash", { length: 64 }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, table => ({
  userUnique: uniqueIndex("google_calendar_connections_user_unique").on(table.userId),
  channelUnique: uniqueIndex("google_calendar_connections_channel_unique").on(table.channelId),
}));

export const taskCalendarEvents = pgTable("task_calendar_events", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: integer("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  eventId: varchar("eventId", { length: 512 }).notNull(),
  syncedTitle: varchar("syncedTitle", { length: 240 }).notNull(),
  syncedDescription: text("syncedDescription"),
  syncedStartAt: timestamp("syncedStartAt", { withTimezone: true, mode: "date" }).notNull(),
  syncedEndAt: timestamp("syncedEndAt", { withTimezone: true, mode: "date" }).notNull(),
  lastSyncedAt: timestamp("lastSyncedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  syncDirection: calendarSyncDirectionEnum("syncDirection").default("app").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, table => ({
  userTaskUnique: uniqueIndex("task_calendar_events_user_task_unique").on(table.userId, table.taskId),
  userEventUnique: uniqueIndex("task_calendar_events_user_event_unique").on(table.userId, table.eventId),
  ownerIdx: index("task_calendar_events_user_id_idx").on(table.userId),
}));

export const taskAttachments = pgTable("task_attachments", {
  id: varchar("id", { length: 36 }).primaryKey(),
  taskId: integer("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  storagePath: varchar("storagePath", { length: 512 }).notNull().unique(),
  originalName: varchar("originalName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 127 }).notNull(),
  sizeBytes: bigint("sizeBytes", { mode: "number" }).notNull(),
  status: attachmentStatusEnum("status").default("pending").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  taskIdx: index("task_attachments_task_id_idx").on(table.taskId),
  ownerIdx: index("task_attachments_user_id_idx").on(table.userId),
  ownerCreatedIdx: index("task_attachments_user_created_idx").on(table.userId, table.createdAt),
  quotaIdx: index("task_attachments_quota_idx").on(table.userId, table.status),
}));

export const scans = pgTable("scans", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  storagePath: varchar("storagePath", { length: 512 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 127 }).notNull(),
  sizeBytes: bigint("sizeBytes", { mode: "number" }).notNull(),
  ocrText: text("ocrText"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({ ownerCreatedIdx: index("scans_user_created_idx").on(table.userId, table.createdAt) }));

export const usersRelations = relations(users, ({ many }) => ({ tasks: many(tasks), categories: many(categories), subtasks: many(subtasks), taskTemplates: many(taskTemplates), calendarConnections: many(googleCalendarConnections), calendarEvents: many(taskCalendarEvents), attachments: many(taskAttachments), financeTransactions: many(financeTransactions), spreadsheets: many(spreadsheets), ociosityReports: many(ociosityReports), ownedTeams: many(teams), teamMemberships: many(teamMembers), assignedTeamTasks: many(teamTasks, { relationName: "teamTaskAssignee" }), createdTeamTasks: many(teamTasks, { relationName: "teamTaskCreator" }), notifications: many(notifications), activityEntries: many(teamActivityLog), uploadedTeamAttachments: many(teamAttachments), teamTimeSessions: many(teamTimeSessions) }));
export const teamsRelations = relations(teams, ({ one, many }) => ({ owner: one(users, { fields: [teams.ownerId], references: [users.id] }), members: many(teamMembers), extensions: many(teamExtensions), timeSessions: many(teamTimeSessions) }));
export const teamMembersRelations = relations(teamMembers, ({ one }) => ({ team: one(teams, { fields: [teamMembers.teamId], references: [teams.id] }), user: one(users, { fields: [teamMembers.userId], references: [users.id] }) }));
export const teamTasksRelations = relations(teamTasks, ({ one, many }) => ({ team: one(teams, { fields: [teamTasks.teamId], references: [teams.id] }), assignee: one(users, { fields: [teamTasks.assigneeId], references: [users.id], relationName: "teamTaskAssignee" }), creator: one(users, { fields: [teamTasks.createdById], references: [users.id], relationName: "teamTaskCreator" }), subtasks: many(teamSubtasks), attachments: many(teamAttachments), timeSessions: many(teamTimeSessions) }));
export const teamExtensionsRelations = relations(teamExtensions, ({ one }) => ({ team: one(teams, { fields: [teamExtensions.teamId], references: [teams.id] }) }));
export const teamTimeSessionsRelations = relations(teamTimeSessions, ({ one }) => ({ team: one(teams, { fields: [teamTimeSessions.teamId], references: [teams.id] }), task: one(teamTasks, { fields: [teamTimeSessions.taskId], references: [teamTasks.id] }), user: one(users, { fields: [teamTimeSessions.userId], references: [users.id] }) }));
export const teamPollsRelations = relations(teamPolls, ({ one, many }) => ({ team: one(teams, { fields: [teamPolls.teamId], references: [teams.id] }), creator: one(users, { fields: [teamPolls.createdById], references: [users.id] }), options: many(teamPollOptions), votes: many(teamPollVotes) }));
export const teamPollOptionsRelations = relations(teamPollOptions, ({ one, many }) => ({ poll: one(teamPolls, { fields: [teamPollOptions.pollId], references: [teamPolls.id] }), votes: many(teamPollVotes) }));
export const teamPollVotesRelations = relations(teamPollVotes, ({ one }) => ({ poll: one(teamPolls, { fields: [teamPollVotes.pollId], references: [teamPolls.id] }), option: one(teamPollOptions, { fields: [teamPollVotes.optionId], references: [teamPollOptions.id] }), user: one(users, { fields: [teamPollVotes.userId], references: [users.id] }) }));
export const teamFeedRelations = relations(teamFeed, ({ one, many }) => ({ team: one(teams, { fields: [teamFeed.teamId], references: [teams.id] }), author: one(users, { fields: [teamFeed.authorId], references: [users.id] }), poll: one(teamPolls, { fields: [teamFeed.pollId], references: [teamPolls.id] }), attachments: many(teamAttachments) }));
export const teamTaskCommentsRelations = relations(teamTaskComments, ({ one }) => ({ task: one(teamTasks, { fields: [teamTaskComments.taskId], references: [teamTasks.id] }), author: one(users, { fields: [teamTaskComments.authorId], references: [users.id] }) }));
export const teamActivityLogRelations = relations(teamActivityLog, ({ one }) => ({ team: one(teams, { fields: [teamActivityLog.teamId], references: [teams.id] }), user: one(users, { fields: [teamActivityLog.userId], references: [users.id] }) }));
export const teamSubtasksRelations = relations(teamSubtasks, ({ one }) => ({ task: one(teamTasks, { fields: [teamSubtasks.taskId], references: [teamTasks.id] }), assignee: one(users, { fields: [teamSubtasks.assigneeId], references: [users.id] }) }));
export const teamAttachmentsRelations = relations(teamAttachments, ({ one }) => ({ team: one(teams, { fields: [teamAttachments.teamId], references: [teams.id] }), task: one(teamTasks, { fields: [teamAttachments.taskId], references: [teamTasks.id] }), feedPost: one(teamFeed, { fields: [teamAttachments.feedId], references: [teamFeed.id] }), uploader: one(users, { fields: [teamAttachments.uploaderId], references: [users.id] }) }));
export const notificationsRelations = relations(notifications, ({ one }) => ({ user: one(users, { fields: [notifications.userId], references: [users.id] }), team: one(teams, { fields: [notifications.teamId], references: [teams.id] }) }));
export const tasksRelations = relations(tasks, ({ one, many }) => ({ user: one(users, { fields: [tasks.userId], references: [users.id] }), category: one(categories, { fields: [tasks.categoryId], references: [categories.id] }), financeTransaction: one(financeTransactions, { fields: [tasks.financeTransactionId], references: [financeTransactions.id] }), subtasks: many(subtasks), attachments: many(taskAttachments) }));
export const categoriesRelations = relations(categories, ({ one, many }) => ({ user: one(users, { fields: [categories.userId], references: [users.id] }), tasks: many(tasks), taskTemplates: many(taskTemplates) }));
export const subtasksRelations = relations(subtasks, ({ one }) => ({ user: one(users, { fields: [subtasks.userId], references: [users.id] }), task: one(tasks, { fields: [subtasks.taskId], references: [tasks.id] }) }));
export const taskTemplatesRelations = relations(taskTemplates, ({ one }) => ({ user: one(users, { fields: [taskTemplates.userId], references: [users.id] }), category: one(categories, { fields: [taskTemplates.categoryId], references: [categories.id] }) }));
export const googleCalendarConnectionsRelations = relations(googleCalendarConnections, ({ one }) => ({ user: one(users, { fields: [googleCalendarConnections.userId], references: [users.id] }) }));
export const taskCalendarEventsRelations = relations(taskCalendarEvents, ({ one }) => ({ user: one(users, { fields: [taskCalendarEvents.userId], references: [users.id] }), task: one(tasks, { fields: [taskCalendarEvents.taskId], references: [tasks.id] }) }));
export const taskAttachmentsRelations = relations(taskAttachments, ({ one }) => ({ user: one(users, { fields: [taskAttachments.userId], references: [users.id] }), task: one(tasks, { fields: [taskAttachments.taskId], references: [tasks.id] }) }));
export const financeTransactionsRelations = relations(financeTransactions, ({ one }) => ({ user: one(users, { fields: [financeTransactions.userId], references: [users.id] }) }));
export const spreadsheetsRelations = relations(spreadsheets, ({ one }) => ({ user: one(users, { fields: [spreadsheets.userId], references: [users.id] }) }));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Team = typeof teams.$inferSelect;
export type TeamMember = typeof teamMembers.$inferSelect;
export type TeamTask = typeof teamTasks.$inferSelect;
export type TeamExtension = typeof teamExtensions.$inferSelect;
export type TeamTimeSession = typeof teamTimeSessions.$inferSelect;
export type TeamFeedPost = typeof teamFeed.$inferSelect;
export type TeamPoll = typeof teamPolls.$inferSelect;
export type TeamPollOption = typeof teamPollOptions.$inferSelect;
export type TeamPollVote = typeof teamPollVotes.$inferSelect;
export type TeamTaskComment = typeof teamTaskComments.$inferSelect;
export type TeamActivity = typeof teamActivityLog.$inferSelect;
export type TeamSubtask = typeof teamSubtasks.$inferSelect;
export type TeamAttachment = typeof teamAttachments.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Subtask = typeof subtasks.$inferSelect;
export type TaskTemplate = typeof taskTemplates.$inferSelect;
export type GoogleCalendarConnection = typeof googleCalendarConnections.$inferSelect;
export type TaskCalendarEvent = typeof taskCalendarEvents.$inferSelect;
export type TaskAttachment = typeof taskAttachments.$inferSelect;
export type Scan = typeof scans.$inferSelect;
