import { bigint, int, mysqlEnum, mysqlTable, text, timestamp, varchar, datetime, index, boolean, uniqueIndex, json, type AnyMySqlColumn } from "drizzle-orm/mysql-core";
import { relations } from "drizzle-orm";
import type { TaskRecurrenceRule } from "../shared/taskRecurrence";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const categories = mysqlTable("categories", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  color: varchar("color", { length: 24 }).notNull().default("#8B7CE8"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({ ownerIdx: index("categories_user_id_idx").on(table.userId) }));

export const tasks = mysqlTable("tasks", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: int("categoryId").references(() => categories.id, { onDelete: "set null" }),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  dueAt: datetime("dueAt", { mode: "date" }),
  reminderMinutes: int("reminderMinutes").default(15),
  priority: mysqlEnum("priority", ["low", "medium", "high", "urgent"]).default("medium").notNull(),
  status: mysqlEnum("status", ["todo", "in_progress", "done"]).default("todo").notNull(),
  recurrenceRule: json("recurrenceRule").$type<TaskRecurrenceRule | null>(),
  parentTaskId: int("parentTaskId").references((): AnyMySqlColumn => tasks.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({ ownerIdx: index("tasks_user_id_idx").on(table.userId), dueIdx: index("tasks_due_at_idx").on(table.dueAt), parentIdx: index("tasks_parent_task_id_idx").on(table.parentTaskId) }));

export const subtasks = mysqlTable("subtasks", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: int("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 240 }).notNull(),
  done: boolean("done").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({ taskIdx: index("subtasks_task_id_idx").on(table.taskId), ownerIdx: index("subtasks_user_id_idx").on(table.userId) }));

export const taskTemplates = mysqlTable("task_templates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: int("categoryId").references(() => categories.id, { onDelete: "set null" }),
  name: varchar("name", { length: 120 }).notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  priority: mysqlEnum("priority", ["low", "medium", "high", "urgent"]).default("medium").notNull(),
  checklist: text("checklist"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({ ownerIdx: index("task_templates_user_id_idx").on(table.userId) }));

export const googleCalendarConnections = mysqlTable("google_calendar_connections", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessTokenCiphertext: text("accessTokenCiphertext").notNull(),
  refreshTokenCiphertext: text("refreshTokenCiphertext").notNull(),
  expiresAt: datetime("expiresAt", { mode: "date" }).notNull(),
  scope: varchar("scope", { length: 512 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({ userUnique: uniqueIndex("google_calendar_connections_user_unique").on(table.userId) }));

export const taskCalendarEvents = mysqlTable("task_calendar_events", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: int("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  eventId: varchar("eventId", { length: 512 }).notNull(),
  syncedTitle: varchar("syncedTitle", { length: 240 }).notNull(),
  syncedDescription: text("syncedDescription"),
  syncedStartAt: datetime("syncedStartAt", { mode: "date" }).notNull(),
  syncedEndAt: datetime("syncedEndAt", { mode: "date" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userTaskUnique: uniqueIndex("task_calendar_events_user_task_unique").on(table.userId, table.taskId),
  ownerIdx: index("task_calendar_events_user_id_idx").on(table.userId),
}));

export const taskAttachments = mysqlTable("task_attachments", {
  id: varchar("id", { length: 36 }).primaryKey(),
  taskId: int("taskId").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  storagePath: varchar("storagePath", { length: 512 }).notNull().unique(),
  originalName: varchar("originalName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 127 }).notNull(),
  sizeBytes: bigint("sizeBytes", { mode: "number" }).notNull(),
  status: mysqlEnum("status", ["pending", "confirmed"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  taskIdx: index("task_attachments_task_id_idx").on(table.taskId),
  ownerIdx: index("task_attachments_user_id_idx").on(table.userId),
  ownerCreatedIdx: index("task_attachments_user_created_idx").on(table.userId, table.createdAt),
  quotaIdx: index("task_attachments_quota_idx").on(table.userId, table.status),
}));

export const usersRelations = relations(users, ({ many }) => ({ tasks: many(tasks), categories: many(categories), subtasks: many(subtasks), taskTemplates: many(taskTemplates), calendarConnections: many(googleCalendarConnections), calendarEvents: many(taskCalendarEvents), attachments: many(taskAttachments) }));
export const tasksRelations = relations(tasks, ({ one, many }) => ({ user: one(users, { fields: [tasks.userId], references: [users.id] }), category: one(categories, { fields: [tasks.categoryId], references: [categories.id] }), subtasks: many(subtasks), attachments: many(taskAttachments) }));
export const categoriesRelations = relations(categories, ({ one, many }) => ({ user: one(users, { fields: [categories.userId], references: [users.id] }), tasks: many(tasks), taskTemplates: many(taskTemplates) }));
export const subtasksRelations = relations(subtasks, ({ one }) => ({ user: one(users, { fields: [subtasks.userId], references: [users.id] }), task: one(tasks, { fields: [subtasks.taskId], references: [tasks.id] }) }));
export const taskTemplatesRelations = relations(taskTemplates, ({ one }) => ({ user: one(users, { fields: [taskTemplates.userId], references: [users.id] }), category: one(categories, { fields: [taskTemplates.categoryId], references: [categories.id] }) }));
export const googleCalendarConnectionsRelations = relations(googleCalendarConnections, ({ one }) => ({ user: one(users, { fields: [googleCalendarConnections.userId], references: [users.id] }) }));
export const taskCalendarEventsRelations = relations(taskCalendarEvents, ({ one }) => ({ user: one(users, { fields: [taskCalendarEvents.userId], references: [users.id] }), task: one(tasks, { fields: [taskCalendarEvents.taskId], references: [tasks.id] }) }));
export const taskAttachmentsRelations = relations(taskAttachments, ({ one }) => ({ user: one(users, { fields: [taskAttachments.userId], references: [users.id] }), task: one(tasks, { fields: [taskAttachments.taskId], references: [tasks.id] }) }));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Task = typeof tasks.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Subtask = typeof subtasks.$inferSelect;
export type TaskTemplate = typeof taskTemplates.$inferSelect;
export type GoogleCalendarConnection = typeof googleCalendarConnections.$inferSelect;
export type TaskCalendarEvent = typeof taskCalendarEvents.$inferSelect;
export type TaskAttachment = typeof taskAttachments.$inferSelect;
