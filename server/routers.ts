import { and, asc, desc, eq, getTableColumns, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { ensureDefaultCategoriesForUser, getDb } from "./db";
import { pluginListErrorDetails } from "./dbDiagnostics";
import { taskBoards, taskBoardColumns, categories, financeTransactions, notifications, spreadsheets, subtasks, taskShares, tasks, taskTemplates, users } from "../drizzle/schema";
import { deletePlugin, getPlugin, installPlugin, listPendingPlugins, listPlugins, reviewPlugin, submitPlugin, uninstallPlugin } from "./pluginService";
import { chatWithTaskAssistant, taskAssistantInput } from "./aiAssistant";
import { buildGoogleAuthorizationUrl, createOAuthState, createTaskIcs } from "./googleCalendar";
import { disconnectGoogleCalendar, getCalendarConnectionStatus, importGoogleEventAsTask, listCalendarMappings, listExternalGoogleCalendarEvents, removeTaskFromGoogleCalendar, syncTaskToGoogleCalendar } from "./googleCalendarService";
import { createGoogleOAuthStateTicket, GOOGLE_OAUTH_STATE_COOKIE, getGoogleCalendarRedirectUri } from "./googleCalendarOAuth";
import { ENV } from "./_core/env";
import { attachmentService, attachmentsConfigured } from "./taskAttachments";
import { normalizeRecurrenceRule, nextInstanceRule, nextRecurrenceDate, type TaskRecurrenceRule } from "../shared/taskRecurrence";
import { scanService } from "./scanService";
import { ociosityService } from "./ociosityService";
import { createTeam, inviteTeamMember, listTeamMembers, listTeams, removeTeamMember } from "./teamService";
import { createTeamTask, deleteTeamTask, listTeamTasks, sharePersonalTask, updateTeamTask } from "./teamTaskService";
import { addTeamTaskComment, createTeamPoll, listTeamFeed, listTeamPolls, listTeamTaskComments, postTeamMessage, voteInTeamPoll } from "./teamCommunicationService";
import { listNotifications, listTeamActivity, markAllNotificationsRead, markNotificationRead } from "./teamActivityService";
import { createTeamSubtask, deleteTeamSubtask, listTeamSubtasks, updateTeamSubtask } from "./teamSubtaskService";
import { confirmTeamAttachment, createTeamAttachmentUpload, deleteTeamAttachment, listTeamAttachments } from "./teamAttachmentService";
import { installTeamExtension, listTeamExtensions, uninstallTeamExtension } from "./teamExtensionService";
import { getTeamTimerState, pauseTeamTimer, startTeamTimer } from "./teamTimeTrackingService";
import { configureTeamUrgentWebhook, teamUrgentWebhookConfigured } from "./teamWebhookService";
import { beginTeamJiraAuthorization, connectTeamJiraWithApiToken, createJiraIssueFromTeamTask, disconnectTeamJira, getTeamJiraStatus, importTeamJiraIssue, listTeamJiraIssues, listServiceDeskRequests, syncServiceDeskUpdates } from "./teamJiraService";
import { validateTaskContentJson, legacyDescriptionDocument } from "./taskContent";
import { newlyMentionedUserIds } from "./taskMentions";
import { invokeLLM } from "./_core/llm";
import { createJsmBrowserStreamTicket, finishJsmBrowserLogin, getJsmBrowserLoginStatus, startJsmBrowserLogin } from "./teamJiraBrowserService";
import { createDeveloperApiKey, listDeveloperApiKeys, listDeveloperPlugins } from "./developerApi";

const prioritySchema = z.enum(["low", "medium", "high", "urgent"]);
const statusSchema = z.enum(["todo", "in_progress", "done"]);
const recurrenceRuleSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1).max(366),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maxOccurrences: z.number().int().min(2).max(10000).optional(),
  occurrence: z.number().int().positive().optional(),
  anchorDay: z.number().int().min(1).max(31).optional(),
  anchorMonth: z.number().int().min(0).max(11).optional(),
  anchorDueAt: z.string().datetime().optional(),
}).superRefine((rule, ctx) => {
  if (rule.frequency === "weekly" && !rule.daysOfWeek?.length) ctx.addIssue({ code: "custom", message: "Selecione ao menos um dia da semana para a recorrência semanal.", path: ["daysOfWeek"] });
});
const taskFields = z.object({
  title: z.string().trim().min(1, "Informe um título").max(240),
  description: z.string().max(10000).nullable().optional(),
  contentJson: z.unknown().nullable().optional(),
  dueAt: z.coerce.date().nullable().optional(),
  reminderMinutes: z.number().int().min(1).max(10080).nullable().default(15),
  priority: prioritySchema.default("medium"),
  status: statusSchema.default("todo"),
  categoryId: z.number().int().positive().nullable().optional(),
  financeTransactionId: z.number().int().positive().nullable().optional(),
  recurrenceRule: recurrenceRuleSchema.nullable().optional(),
});

function withInitialRecurrence<T extends { dueAt?: Date | null; recurrenceRule?: TaskRecurrenceRule | null }>(task: T) {
  if (!task.recurrenceRule) return { ...task, recurrenceRule: null };
  if (!task.dueAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Defina data e hora para configurar a recorrência." });
  return { ...task, recurrenceRule: normalizeRecurrenceRule(task.recurrenceRule, task.dueAt) };
}
const categoryFields = z.object({ name: z.string().trim().min(1).max(80), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/) });
const financeAmountSchema = z.number().positive().max(9_999_999_999.99).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "O valor pode ter no máximo duas casas decimais.");
const financeDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
	const parsed = new Date(`${value}T00:00:00.000Z`);
	return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Informe uma data válida.");
const financeTransactionFields = z.object({
	type: z.enum(["income", "expense"]),
	amount: financeAmountSchema,
	description: z.string().trim().min(1).max(240),
	category: z.string().trim().min(1).max(80),
	date: financeDateSchema,
});
const templateFields = z.object({
  name: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(240),
  description: z.string().max(10000).nullable().optional(),
  priority: prioritySchema.default("medium"),
  categoryId: z.number().int().positive().nullable().optional(),
  checklist: z.array(z.string().trim().min(1).max(240)).max(40).default([]),
});

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function assertOwnedCategory(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, categoryId?: number | null) {
  if (!categoryId) return;
  const [category] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, categoryId), eq(categories.userId, userId))).limit(1);
  if (!category) throw new TRPCError({ code: "BAD_REQUEST", message: "Categoria inválida." });
}

async function assertOwnedFinanceTransaction(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, transactionId?: number | null) {
  if (!transactionId) return;
  const [transaction] = await db.select({ id: financeTransactions.id }).from(financeTransactions).where(and(eq(financeTransactions.id, transactionId), eq(financeTransactions.userId, userId))).limit(1);
  if (!transaction) throw new TRPCError({ code: "BAD_REQUEST", message: "Transação inválida ou pertencente a outro utilizador." });
}

async function assertOwnedTask(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, taskId: number) {
  const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId))).limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
}

type TaskMentionWriter = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "insert" | "select">;

async function notifyTaskMentions(db: TaskMentionWriter, input: { actorId: number; actorName: string | null; taskId: number; userIds: number[] }) {
  const candidates = [...new Set(input.userIds)].filter(userId => userId !== input.actorId);
  if (!candidates.length) return;
  const recipients = await db.select({ id: users.id }).from(users).where(inArray(users.id, candidates));
  if (!recipients.length) return;
  await db.insert(notifications).values(recipients.map(({ id }) => ({
    userId: id,
    title: "Você foi mencionado",
    message: `${input.actorName?.trim() || "Alguém"} mencionou você em uma tarefa.`,
    type: "mention" as const,
    link: `/tasks?taskId=${input.taskId}`,
  })));
}

function visibleTaskFields() {
  const isShared = isNotNull(taskShares.id);
  return {
    ...getTableColumns(tasks),
    userId: sql<number | null>`case when ${isShared} then null else ${tasks.userId} end`,
    categoryId: sql<number | null>`case when ${isShared} then null else ${tasks.categoryId} end`,
    columnId: sql<number | null>`case when ${isShared} then null else ${tasks.columnId} end`,
    financeTransactionId: sql<number | null>`case when ${isShared} then null else ${tasks.financeTransactionId} end`,
    parentTaskId: sql<number | null>`case when ${isShared} then null else ${tasks.parentTaskId} end`,
    recurrenceRule: sql<TaskRecurrenceRule | null>`case when ${isShared} then null else ${tasks.recurrenceRule} end`,
    reminderMinutes: sql<number | null>`case when ${isShared} then null else ${tasks.reminderMinutes} end`,
    sharedByName: sql<string | null>`case when ${isShared} then coalesce(${users.name}, 'Usuário') else null end`,
  };
}

export const appRouter = router({
  system: systemRouter,
  plugin: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      console.log("[plugin.list] Iniciando consulta");
      try {
        return await listPlugins(ctx.user.id);
      } catch (error) {
        console.error("[plugin.list] Falha ao consultar catálogo:", pluginListErrorDetails(error));
        throw error;
      }
    }),
    get: protectedProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).query(({ ctx, input }) => getPlugin(ctx.user.id, input.pluginId)),
    developerKeys: router({
      list: protectedProcedure.query(({ ctx }) => listDeveloperApiKeys(ctx.user.id)),
      create: protectedProcedure.input(z.object({ name: z.string().trim().min(1).max(120) })).mutation(({ ctx, input }) => createDeveloperApiKey(ctx.user.id, input.name)),
    }),
    developerPlugins: router({ list: protectedProcedure.query(({ ctx }) => listDeveloperPlugins(ctx.user.id)) }),
    install: protectedProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).mutation(({ ctx, input }) => installPlugin(ctx.user.id, input.pluginId)),
    uninstall: protectedProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).mutation(({ ctx, input }) => uninstallPlugin(ctx.user.id, input.pluginId)),
    delete: protectedProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).mutation(({ ctx, input }) => deletePlugin(ctx.user.id, ctx.user.role, input.pluginId)),
    submit: protectedProcedure.input(z.object({ name: z.string().trim().min(2).max(120), description: z.string().trim().min(20).max(1000), repoUrl: z.string().url().max(2048).refine(value => value.startsWith("https://"), "A URL do repositório deve usar HTTPS."), entrypointUrl: z.preprocess(value => value === "" ? null : value, z.string().url().max(2048).refine(value => { try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; } }, "A URL do plugin deve usar HTTPS e não pode conter credenciais.").nullable()).optional(), permissions: z.array(z.enum(["read:tasks", "write:tasks", "read:profile"])).max(16).default([]), category: z.string().trim().min(2).max(80), visibility: z.enum(["public", "private"]).default("public") })).mutation(({ ctx, input }) => submitPlugin(ctx.user.id, input)),
    admin: router({
      pending: adminProcedure.query(() => listPendingPlugins()),
      approve: adminProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).mutation(({ input }) => reviewPlugin(input.pluginId, "approved")),
      reject: adminProcedure.input(z.object({ pluginId: z.string().min(1).max(64) })).mutation(({ input }) => reviewPlugin(input.pluginId, "rejected")),
    }),
  }),
  ociosity: router({
    history: protectedProcedure.query(({ ctx }) => ociosityService.listReports(ctx.user.id)),
    download: protectedProcedure.input(z.object({ reportId: z.string().uuid() })).query(({ ctx, input }) => ociosityService.createDownloadUrl(ctx.user.id, input.reportId)),
    renameReport: protectedProcedure.input(z.object({ reportId: z.string().uuid(), newFilename: z.string().trim().min(1).max(255) }))
      .mutation(({ ctx, input }) => ociosityService.renameReport(ctx.user.id, input.reportId, input.newFilename)),
    deleteReport: protectedProcedure.input(z.object({ reportId: z.string().uuid() }))
      .mutation(({ ctx, input }) => ociosityService.deleteReport(ctx.user.id, input.reportId)),
  }),
  finance: router({
		createTransaction: protectedProcedure.input(financeTransactionFields).mutation(async ({ ctx, input }) => {
			const db = await database();
			const [transaction] = await db.insert(financeTransactions).values({ ...input, amount: input.amount.toFixed(2), userId: ctx.user.id }).returning();
			return { ...transaction, amount: Number(transaction.amount) };
		}),
		listTransactions: protectedProcedure.query(async ({ ctx }) => {
			const db = await database();
			const transactions = await db.select().from(financeTransactions).where(eq(financeTransactions.userId, ctx.user.id)).orderBy(desc(financeTransactions.date), desc(financeTransactions.createdAt));
			return transactions.map(transaction => ({ ...transaction, amount: Number(transaction.amount) }));
		}),
			updateTransaction: protectedProcedure.input(financeTransactionFields.partial().extend({ id: z.number().int().positive(), isPaid: z.boolean().optional() }).refine(input => Object.keys(input).some(key => key !== "id"), "Informe pelo menos um campo para atualizar.")).mutation(async ({ ctx, input }) => {
			const db = await database();
			const { id, amount, ...changes } = input;
			const [transaction] = await db.update(financeTransactions).set({ ...changes, ...(amount === undefined ? {} : { amount: amount.toFixed(2) }) }).where(and(eq(financeTransactions.id, id), eq(financeTransactions.userId, ctx.user.id))).returning();
			if (!transaction) throw new TRPCError({ code: "NOT_FOUND", message: "Transação não encontrada." });
			return { ...transaction, amount: Number(transaction.amount) };
		}),
		deleteTransaction: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
			const db = await database();
			const [deleted] = await db.delete(financeTransactions).where(and(eq(financeTransactions.id, input.id), eq(financeTransactions.userId, ctx.user.id))).returning({ id: financeTransactions.id });
			if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Transação não encontrada." });
			return { success: true as const };
		}),
	}),
  spreadsheet: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.select({ id: spreadsheets.id, name: spreadsheets.name, createdAt: spreadsheets.createdAt, updatedAt: spreadsheets.updatedAt })
        .from(spreadsheets).where(eq(spreadsheets.userId, ctx.user.id)).orderBy(desc(spreadsheets.updatedAt));
    }),
    create: protectedProcedure.input(z.object({ name: z.string().trim().min(1).max(120) })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [spreadsheet] = await db.insert(spreadsheets).values({ userId: ctx.user.id, name: input.name, content: {} })
        .returning({ id: spreadsheets.id, name: spreadsheets.name, content: spreadsheets.content, createdAt: spreadsheets.createdAt, updatedAt: spreadsheets.updatedAt });
      return spreadsheet;
    }),
    get: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await database();
      const [spreadsheet] = await db.select({ id: spreadsheets.id, name: spreadsheets.name, content: spreadsheets.content, createdAt: spreadsheets.createdAt, updatedAt: spreadsheets.updatedAt })
        .from(spreadsheets).where(and(eq(spreadsheets.id, input.id), eq(spreadsheets.userId, ctx.user.id))).limit(1);
      if (!spreadsheet) throw new TRPCError({ code: "NOT_FOUND", message: "Planilha não encontrada." });
      return spreadsheet;
    }),
    save: protectedProcedure.input(z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(120).optional(),
      content: z.record(z.string(), z.unknown()).refine(value => {
        try { return JSON.stringify(value).length <= 1_000_000; } catch { return false; }
      }, "O conteúdo da planilha excede o limite de 1 MB."),
    })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [spreadsheet] = await db.update(spreadsheets).set({ content: input.content, ...(input.name === undefined ? {} : { name: input.name }), updatedAt: new Date() })
        .where(and(eq(spreadsheets.id, input.id), eq(spreadsheets.userId, ctx.user.id)))
        .returning({ id: spreadsheets.id, name: spreadsheets.name, content: spreadsheets.content, createdAt: spreadsheets.createdAt, updatedAt: spreadsheets.updatedAt });
      if (!spreadsheet) throw new TRPCError({ code: "NOT_FOUND", message: "Planilha não encontrada." });
      return spreadsheet;
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [deleted] = await db.delete(spreadsheets).where(and(eq(spreadsheets.id, input.id), eq(spreadsheets.userId, ctx.user.id))).returning({ id: spreadsheets.id });
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Planilha não encontrada." });
      return { success: true as const };
    }),
  }),
  assistant: router({
    chat: protectedProcedure.input(taskAssistantInput).mutation(({ ctx, input }) => chatWithTaskAssistant(ctx.user.id, input)),
  }),
  calendar: router({
    connectionStatus: protectedProcedure.query(({ ctx }) => getCalendarConnectionStatus(ctx.user.id)),
    mappings: protectedProcedure.query(({ ctx }) => listCalendarMappings(ctx.user.id)),
    listExternalEvents: protectedProcedure.query(({ ctx }) => listExternalGoogleCalendarEvents(ctx.user.id)),
    importEventAsTask: protectedProcedure.input(z.object({ eventId: z.string().min(1).max(512) })).mutation(({ ctx, input }) => importGoogleEventAsTask(ctx.user.id, input.eventId)),
    authorizationUrl: protectedProcedure.mutation(({ ctx }) => {
      if (!ENV.googleCalendarClientId || !ENV.googleCalendarClientSecret) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O Google Calendar ainda não está configurado. Adicione as credenciais do Google no ambiente do servidor." });
      }
      const state = createOAuthState();
      const redirectUri = getGoogleCalendarRedirectUri(ctx.req);
      return createGoogleOAuthStateTicket(state, ctx.user.openId).then(ticket => {
        ctx.res.cookie(GOOGLE_OAUTH_STATE_COOKIE, ticket, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 10 * 60_000 });
        return { url: buildGoogleAuthorizationUrl({ state, redirectUri, clientId: ENV.googleCalendarClientId }) };
      });
    }),
    disconnect: protectedProcedure.mutation(({ ctx }) => disconnectGoogleCalendar(ctx.user.id)),
    syncTask: protectedProcedure.input(z.object({ taskId: z.number().int().positive() })).mutation(({ ctx, input }) => syncTaskToGoogleCalendar(ctx.user.id, input.taskId)),
    removeTaskEvent: protectedProcedure.input(z.object({ taskId: z.number().int().positive() })).mutation(({ ctx, input }) => removeTaskFromGoogleCalendar(ctx.user.id, input.taskId)),
    exportIcs: protectedProcedure.input(z.object({ taskId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await database();
      const [task] = await db.select().from(tasks).where(and(eq(tasks.id, input.taskId), eq(tasks.userId, ctx.user.id))).limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
      if (!task.dueAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Adicione uma data e hora à tarefa antes de exportar." });
      return { filename: `notable-task-${task.id}.ics`, content: createTaskIcs(task) };
    }),
  }),
  attachment: router({
    configured: protectedProcedure.query(() => ({ configured: attachmentsConfigured() })),
    createUploadUrl: protectedProcedure.input(z.object({
      taskId: z.number().int().positive(),
      originalName: z.string().min(1).max(1024),
      mimeType: z.string().min(1).max(127),
      sizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    })).mutation(({ ctx, input }) => attachmentService.createUploadUrl(ctx.user.id, input)),
    confirm: protectedProcedure.input(z.object({ attachmentId: z.string().uuid() }))
      .mutation(({ ctx, input }) => attachmentService.confirm(ctx.user.id, input.attachmentId)),
    list: protectedProcedure.input(z.object({ taskId: z.number().int().positive() }))
      .query(({ ctx, input }) => attachmentService.list(ctx.user.id, input.taskId)),
    getDownloadUrl: protectedProcedure.input(z.object({ attachmentId: z.string().uuid() }))
      .mutation(({ ctx, input }) => attachmentService.getDownloadUrl(ctx.user.id, input.attachmentId)),
    delete: protectedProcedure.input(z.object({ attachmentId: z.string().uuid() }))
      .mutation(({ ctx, input }) => attachmentService.delete(ctx.user.id, input.attachmentId)),
    cancelUpload: protectedProcedure.input(z.object({ attachmentId: z.string().uuid() }))
      .mutation(({ ctx, input }) => attachmentService.cancelUpload(ctx.user.id, input.attachmentId)),
  }),
  notifications: router({
    list: protectedProcedure.query(({ ctx }) => listNotifications(ctx.user.id)),
    markRead: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => markNotificationRead(ctx.user.id, input.id)),
    markAllRead: protectedProcedure.mutation(({ ctx }) => markAllNotificationsRead(ctx.user.id)),
  }),
  scan: router({
    create: protectedProcedure.input(z.object({ name: z.string().min(1).max(255), mimeType: z.string().max(127), sizeBytes: z.number().int().positive().max(25 * 1024 * 1024) })).mutation(({ ctx, input }) => scanService.create(ctx.user.id, input, ctx.user.openId)),
    list: protectedProcedure.query(({ ctx }) => scanService.list(ctx.user.id)),
    confirm: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => scanService.confirm(ctx.user.id, input.id)),
    cancel: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => scanService.cancel(ctx.user.id, input.id)),
    rename: protectedProcedure.input(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(255) })).mutation(({ ctx, input }) => scanService.rename(ctx.user.id, input.id, input.name)),
    saveOcrText: protectedProcedure.input(z.object({ id: z.string().uuid(), ocrText: z.string().max(100000) })).mutation(({ ctx, input }) => scanService.saveOcrText(ctx.user.id, input.id, input.ocrText)),
    download: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => scanService.download(ctx.user.id, input.id)),
    delete: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => scanService.remove(ctx.user.id, input.id)),
  }),
  team: router({
    create: protectedProcedure.input(z.object({ name: z.string().trim().min(1, "Informe um nome para o grupo.").max(120) }))
      .mutation(({ ctx, input }) => createTeam(ctx.user.id, input.name)),
    list: protectedProcedure.query(({ ctx }) => listTeams(ctx.user.id)),
    invite: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), email: z.string().trim().email().max(320) }))
      .mutation(({ ctx, input }) => inviteTeamMember(ctx.user.id, input.teamId, input.email)),
    members: protectedProcedure.input(z.object({ teamId: z.number().int().positive() }))
      .query(({ ctx, input }) => listTeamMembers(ctx.user.id, input.teamId)),
    removeMember: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), userId: z.number().int().positive().optional() }))
      .mutation(({ ctx, input }) => removeTeamMember(ctx.user.id, input.teamId, input.userId)),
    extensions: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => listTeamExtensions(ctx.user.id, input.teamId)),
      install: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), extensionId: z.enum(["productivity-dashboard", "time-tracking", "pdf-reports", "custom-kanban", "team-calendar", "urgent-webhooks", "jira-integration"]) })).mutation(({ ctx, input }) => installTeamExtension(ctx.user.id, input.teamId, input.extensionId)),
      uninstall: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), extensionId: z.enum(["productivity-dashboard", "time-tracking", "pdf-reports", "custom-kanban", "team-calendar", "urgent-webhooks", "jira-integration"]) })).mutation(({ ctx, input }) => uninstallTeamExtension(ctx.user.id, input.teamId, input.extensionId)),
    }),
    urgentWebhook: router({
      status: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => teamUrgentWebhookConfigured(ctx.user.id, input.teamId).then(configured => ({ configured }))),
      configure: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), url: z.string().max(2048).nullable() })).mutation(({ ctx, input }) => configureTeamUrgentWebhook(ctx.user.id, input.teamId, input.url)),
    }),
    jira: router({
      status: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => getTeamJiraStatus(ctx.user.id, input.teamId)),
      connect: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), clientId: z.string().trim().min(1).max(255), clientSecret: z.string().min(1).max(2048) })).mutation(({ ctx, input }) => beginTeamJiraAuthorization(ctx.user.id, input.teamId, input.clientId, input.clientSecret)),
      connectWithApiToken: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), siteUrl: z.string().trim().url().max(512), email: z.string().trim().max(320).optional().default(""), apiTokenType: z.enum(["classic", "scoped"]).default("classic"), apiToken: z.string().trim().min(1).max(4096) })).mutation(({ ctx, input }) => connectTeamJiraWithApiToken(ctx.user.id, input.teamId, input.siteUrl, input.email, input.apiToken, input.apiTokenType)),
      disconnect: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).mutation(({ ctx, input }) => disconnectTeamJira(ctx.user.id, input.teamId)),
      issues: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), jql: z.string().max(500).optional() })).query(({ ctx, input }) => listTeamJiraIssues(ctx.user.id, input.teamId, input.jql)),
      listRequests: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => listServiceDeskRequests(ctx.user.id,input.teamId)),
      syncRequests: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).mutation(({ ctx, input }) => syncServiceDeskUpdates(ctx.user.id,input.teamId)),
      startBrowserLogin: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), jiraUrl: z.string().trim().url().max(512) })).mutation(({ ctx, input }) => startJsmBrowserLogin(ctx.user.id, input.teamId, input.jiraUrl)),
      browserLoginStatus: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), sessionId: z.string().uuid() })).query(({ ctx, input }) => getJsmBrowserLoginStatus(ctx.user.id, input.teamId, input.sessionId)),
      browserStreamTicket: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), sessionId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        try {
          return await createJsmBrowserStreamTicket(ctx.user.id, input.teamId, input.sessionId);
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          console.error("[Jira browser stream] Falha ao emitir ticket:", { name: error instanceof Error ? error.name : "UnknownError" });
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível iniciar a transmissão segura do navegador." });
        }
      }),
      finishBrowserLogin: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), sessionId: z.string().uuid() })).mutation(({ ctx, input }) => finishJsmBrowserLogin(ctx.user.id, input.teamId, input.sessionId)),
      importIssue: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), issueKey: z.string().min(1).max(64) })).mutation(({ ctx, input }) => importTeamJiraIssue(ctx.user.id, input.teamId, input.issueKey)),
      createIssue: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive(), projectKey: z.string().min(1).max(64) })).mutation(({ ctx, input }) => createJiraIssueFromTeamTask(ctx.user.id, input.teamId, input.taskId, input.projectKey)),
    }),
    timeTracking: router({
      state: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => getTeamTimerState(ctx.user.id, input.teamId)),
      start: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive() })).mutation(({ ctx, input }) => startTeamTimer(ctx.user.id, input.teamId, input.taskId)),
      pause: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).mutation(({ ctx, input }) => pauseTeamTimer(ctx.user.id, input.teamId)),
    }),
    activity: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive() })).query(({ ctx, input }) => listTeamActivity(ctx.user.id, input.teamId)),
    }),
    subtasks: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive() })).query(({ ctx, input }) => listTeamSubtasks(ctx.user.id, input.teamId, input.taskId)),
      create: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive(), title: z.string().trim().min(1).max(240), assigneeId: z.number().int().positive().nullable().optional() })).mutation(({ ctx, input }) => createTeamSubtask(ctx.user.id, input)),
      update: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), id: z.number().int().positive(), isCompleted: z.boolean().optional(), assigneeId: z.number().int().positive().nullable().optional() }).refine(input => input.isCompleted !== undefined || input.assigneeId !== undefined, "Informe o campo para atualizar.")).mutation(({ ctx, input }) => updateTeamSubtask(ctx.user.id, input)),
      delete: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), id: z.number().int().positive() })).mutation(({ ctx, input }) => deleteTeamSubtask(ctx.user.id, input.teamId, input.id)),
    }),
    attachments: router({
      createUploadUrl: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive().nullable().optional(), feedId: z.number().int().positive().nullable().optional(), fileName: z.string().min(1).max(1024), fileType: z.string().min(1).max(127), sizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) })).mutation(({ ctx, input }) => createTeamAttachmentUpload(ctx.user.id, input)),
      confirm: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => confirmTeamAttachment(ctx.user.id, input.id)),
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive().optional(), feedId: z.number().int().positive().optional() }).refine(input => (input.taskId !== undefined) !== (input.feedId !== undefined), "Informe uma tarefa ou publicação.")).query(({ ctx, input }) => listTeamAttachments(ctx.user.id, input)),
      delete: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => deleteTeamAttachment(ctx.user.id, input.id)),
    }),
    feed: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive() }))
        .query(({ ctx, input }) => listTeamFeed(ctx.user.id, input.teamId)),
      post: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), content: z.string().trim().min(1, "Escreva uma mensagem.").max(5000) }))
        .mutation(({ ctx, input }) => postTeamMessage(ctx.user.id, input.teamId, input.content)),
    }),
    polls: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive() }))
        .query(({ ctx, input }) => listTeamPolls(ctx.user.id, input.teamId)),
      create: protectedProcedure.input(z.object({
        teamId: z.number().int().positive(),
        question: z.string().trim().min(1, "Escreva uma pergunta.").max(500),
        options: z.array(z.string().trim().min(1).max(200)).min(2).max(10),
      })).mutation(({ ctx, input }) => createTeamPoll(ctx.user.id, input)),
      vote: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), pollId: z.number().int().positive(), optionId: z.number().int().positive() }))
        .mutation(({ ctx, input }) => voteInTeamPoll(ctx.user.id, input)),
    }),
    tasks: router({
      list: protectedProcedure.input(z.object({ teamId: z.number().int().positive() }))
        .query(({ ctx, input }) => listTeamTasks(ctx.user.id, input.teamId)),
      create: protectedProcedure.input(z.object({
        teamId: z.number().int().positive(),
        title: z.string().trim().min(1, "Informe um título.").max(240),
        description: z.string().max(10000).nullable().optional(),
        status: statusSchema.default("todo"),
        priority: prioritySchema.default("medium"),
        assigneeId: z.number().int().positive().nullable().optional(),
        dueDate: z.coerce.date().nullable().optional(),
      })).mutation(({ ctx, input }) => createTeamTask(ctx.user.id, input)),
      update: protectedProcedure.input(z.object({
        teamId: z.number().int().positive(), id: z.number().int().positive(),
        status: statusSchema.optional(), priority: prioritySchema.optional(),
        assigneeId: z.number().int().positive().nullable().optional(), dueDate: z.coerce.date().nullable().optional(),
      }).refine(({ status, priority, assigneeId, dueDate }) => status !== undefined || priority !== undefined || assigneeId !== undefined || dueDate !== undefined, "Informe ao menos um campo para atualizar."))
        .mutation(({ ctx, input }) => updateTeamTask(ctx.user.id, input)),
      sharePersonal: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive() }))
        .mutation(({ ctx, input }) => sharePersonalTask(ctx.user.id, input.teamId, input.taskId)),
      delete: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), id: z.number().int().positive() }))
        .mutation(({ ctx, input }) => deleteTeamTask(ctx.user.id, input.teamId, input.id)),
      comments: router({
        list: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive() }))
          .query(({ ctx, input }) => listTeamTaskComments(ctx.user.id, input.teamId, input.taskId)),
        add: protectedProcedure.input(z.object({ teamId: z.number().int().positive(), taskId: z.number().int().positive(), content: z.string().trim().min(1, "Escreva um comentário.").max(3000) }))
          .mutation(({ ctx, input }) => addTeamTaskComment(ctx.user.id, input.teamId, input.taskId, input.content)),
      }),
    }),
  }),
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(() => ({ success: true } as const)),
  }),
  user: router({
    search: protectedProcedure.input(z.object({ query: z.string().trim().min(2).max(120) })).query(async ({ ctx, input }) => {
      const db = await database();
      const escapedQuery = input.query.replace(/[\\%_]/g, "\\$&");
      const pattern = `%${escapedQuery}%`;
      return db.select({ id: users.id, name: users.name, email: users.email }).from(users)
        .where(and(sql`${users.id} <> ${ctx.user.id}`, isNotNull(users.email), or(ilike(users.name, pattern), ilike(users.email, pattern))))
        .orderBy(asc(users.name), asc(users.email)).limit(8);
    }),
  }),
  taskBoard: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.transaction(async tx => {
        let [board] = await tx.select().from(taskBoards).where(eq(taskBoards.ownerId, ctx.user.id)).limit(1);
        if (!board) {
          [board] = await tx.insert(taskBoards).values({ ownerId: ctx.user.id, name: "Meu quadro" }).onConflictDoNothing({ target: taskBoards.ownerId }).returning();
          if (!board) [board] = await tx.select().from(taskBoards).where(eq(taskBoards.ownerId, ctx.user.id)).limit(1);
        }
        let columns = await tx.select().from(taskBoardColumns).where(eq(taskBoardColumns.boardId, board.id)).orderBy(asc(taskBoardColumns.position));
        if (!columns.length) {
          await tx.insert(taskBoardColumns).values([
            { boardId: board.id, name: "A fazer", position: 0, status: "todo", color: "#8B7CE8" },
            { boardId: board.id, name: "Em andamento", position: 1, status: "in_progress", color: "#E9A54B" },
            { boardId: board.id, name: "Concluídas", position: 2, status: "done", color: "#58A8A0" },
          ]).onConflictDoNothing();
          columns = await tx.select().from(taskBoardColumns).where(eq(taskBoardColumns.boardId, board.id)).orderBy(asc(taskBoardColumns.position));
        }
        for (const column of columns) if (column.status) await tx.update(tasks).set({ columnId: column.id }).where(and(eq(tasks.userId, ctx.user.id), eq(tasks.status, column.status), isNull(tasks.columnId)));
        return { ...board, columns };
      });
    }),
    create: protectedProcedure.input(z.object({ name: z.string().trim().min(1).max(120) })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [existing] = await db.select().from(taskBoards).where(eq(taskBoards.ownerId, ctx.user.id)).limit(1);
      if (existing) {
        const [renamed] = await db.update(taskBoards).set({ name: input.name }).where(and(eq(taskBoards.id, existing.id), eq(taskBoards.ownerId, ctx.user.id))).returning();
        return renamed;
      }
      const [board] = await db.insert(taskBoards).values({ ownerId: ctx.user.id, name: input.name }).returning();
      return board;
    }),
    createColumn: protectedProcedure.input(z.object({ name: z.string().trim().min(1).max(80), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#8B7CE8") })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [board] = await db.select().from(taskBoards).where(eq(taskBoards.ownerId, ctx.user.id)).limit(1);
      if (!board) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Carregue o quadro antes de criar colunas." });
      const existing = await db.select({ id: taskBoardColumns.id }).from(taskBoardColumns).where(eq(taskBoardColumns.boardId, board.id));
      const [column] = await db.insert(taskBoardColumns).values({ boardId: board.id, name: input.name, position: existing.length, color: input.color, status: null }).returning();
      return column;
    }),
    moveTask: protectedProcedure.input(z.object({ taskId: z.number().int().positive(), columnId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      return db.transaction(async tx => {
        const [column] = await tx.select({ id: taskBoardColumns.id, status: taskBoardColumns.status }).from(taskBoardColumns).innerJoin(taskBoards, eq(taskBoardColumns.boardId, taskBoards.id)).where(and(eq(taskBoardColumns.id, input.columnId), eq(taskBoards.ownerId, ctx.user.id))).limit(1);
        if (!column) throw new TRPCError({ code: "NOT_FOUND", message: "Coluna não encontrada." });
        const [task] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, input.taskId), eq(tasks.userId, ctx.user.id))).limit(1);
        if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
        await tx.update(tasks).set({ columnId: column.id, ...(column.status ? { status: column.status } : {}) }).where(and(eq(tasks.id, task.id), eq(tasks.userId, ctx.user.id)));
        return { success: true };
      });
    }),
    reorderColumns: protectedProcedure.input(z.object({ columnIds: z.array(z.number().int().positive()).min(1).max(40) })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [board] = await db.select({ id: taskBoards.id }).from(taskBoards).where(eq(taskBoards.ownerId, ctx.user.id)).limit(1);
      if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "Quadro não encontrado." });
      const owned = await db.select({ id: taskBoardColumns.id }).from(taskBoardColumns).where(eq(taskBoardColumns.boardId, board.id));
      if (owned.length !== input.columnIds.length || new Set(input.columnIds).size !== owned.length || input.columnIds.some(id => !owned.some(col => col.id === id))) throw new TRPCError({ code: "BAD_REQUEST", message: "A ordem enviada não corresponde às colunas do quadro." });
      await db.transaction(async tx => {
        const offset = owned.length + 100;
        for (const [position, id] of input.columnIds.entries()) await tx.update(taskBoardColumns).set({ position: position + offset }).where(and(eq(taskBoardColumns.id, id), eq(taskBoardColumns.boardId, board.id)));
        for (const [position, id] of input.columnIds.entries()) await tx.update(taskBoardColumns).set({ position }).where(and(eq(taskBoardColumns.id, id), eq(taskBoardColumns.boardId, board.id)));
      });
      return { success: true };
    }),
  }),
  task: router({
    improveContent: protectedProcedure.input(z.object({ text: z.string().trim().min(1).max(12000) })).mutation(async ({ input }) => {
      const response = await invokeLLM({ messages: [
        { role: "system", content: "Melhore clareza, gramática e organização do texto em português. Preserve o sentido e não acrescente fatos. Responda somente com o texto revisado, sem introdução." },
        { role: "user", content: input.text },
      ], maxTokens: 2048 });
      const content = response.choices?.[0]?.message?.content;
      const result = typeof content === "string" ? content.trim() : Array.isArray(content) ? content.map(part => typeof part === "string" ? part : "text" in part ? part.text : "").join("").trim() : "";
      if (!result || result.length > 12000) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível melhorar o texto." });
      return { text: result };
    }),
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.select(visibleTaskFields()).from(tasks)
        .leftJoin(taskShares, and(eq(taskShares.taskId, tasks.id), eq(taskShares.sharedWithUserId, ctx.user.id)))
        .leftJoin(users, eq(users.id, tasks.userId))
        .where(or(eq(tasks.userId, ctx.user.id), isNotNull(taskShares.id)))
        .orderBy(asc(tasks.dueAt), desc(tasks.createdAt));
    }),
    getById: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await database();
      const [task] = await db.select(visibleTaskFields()).from(tasks)
        .leftJoin(taskShares, and(eq(taskShares.taskId, tasks.id), eq(taskShares.sharedWithUserId, ctx.user.id)))
        .leftJoin(users, eq(users.id, tasks.userId))
        .where(and(eq(tasks.id, input.id), or(eq(tasks.userId, ctx.user.id), isNotNull(taskShares.id))))
        .limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
      return task;
    }),
    shares: protectedProcedure.input(z.object({ taskId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedTask(db, ctx.user.id, input.taskId);
      return db.select({ id: taskShares.id, sharedWithUserId: taskShares.sharedWithUserId, name: users.name, email: users.email, createdAt: taskShares.createdAt })
        .from(taskShares).innerJoin(users, eq(users.id, taskShares.sharedWithUserId))
        .where(eq(taskShares.taskId, input.taskId)).orderBy(asc(taskShares.createdAt));
    }),
    share: protectedProcedure.input(z.object({ taskId: z.number().int().positive(), email: z.string().trim().email().max(320).transform(value => value.toLowerCase()) })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedTask(db, ctx.user.id, input.taskId);
      const [recipient] = await db.select({ id: users.id }).from(users)
        .where(sql`lower(${users.email}) = ${input.email}`).limit(1);
      if (!recipient) throw new TRPCError({ code: "NOT_FOUND", message: "Não encontramos uma conta com esse e-mail." });
      if (recipient.id === ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Você já é o proprietário desta tarefa." });
      const [created] = await db.insert(taskShares).values({ taskId: input.taskId, sharedWithUserId: recipient.id, createdById: ctx.user.id })
        .onConflictDoNothing().returning({ id: taskShares.id });
      return { success: true, alreadyShared: !created };
    }),
    unshare: protectedProcedure.input(z.object({ taskId: z.number().int().positive(), shareId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedTask(db, ctx.user.id, input.taskId);
      const removed = await db.delete(taskShares).where(and(eq(taskShares.id, input.shareId), eq(taskShares.taskId, input.taskId))).returning({ id: taskShares.id });
      return { success: true, removed: removed.length > 0 };
    }),
    create: protectedProcedure.input(taskFields).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedCategory(db, ctx.user.id, input.categoryId);
      await assertOwnedFinanceTransaction(db, ctx.user.id, input.financeTransactionId);
      const prepared = withInitialRecurrence(input);
      const contentJson = validateTaskContentJson(prepared.contentJson) ?? (prepared.description ? legacyDescriptionDocument(prepared.description) : null);
      return db.transaction(async tx => {
        const [result] = await tx.insert(tasks).values({ ...prepared, userId: ctx.user.id, description: prepared.description ?? null, contentJson, dueAt: prepared.dueAt ?? null, categoryId: prepared.categoryId ?? null }).returning({ id: tasks.id, title: tasks.title });
        await notifyTaskMentions(tx, { actorId: ctx.user.id, actorName: ctx.user.name, taskId: result.id, userIds: newlyMentionedUserIds(contentJson, null) });
        return { id: result.id };
      });
    }),
    createMany: protectedProcedure.input(z.array(taskFields).min(2).max(30)).mutation(async ({ ctx, input }) => {
      const db = await database();
      for (const task of input) { await assertOwnedCategory(db, ctx.user.id, task.categoryId); await assertOwnedFinanceTransaction(db, ctx.user.id, task.financeTransactionId); }
      const prepared = input.map(task => {
        const withRecurrence = withInitialRecurrence(task);
        return { ...withRecurrence, description: withRecurrence.description ?? null, contentJson: validateTaskContentJson(withRecurrence.contentJson) ?? (withRecurrence.description ? legacyDescriptionDocument(withRecurrence.description) : null), dueAt: withRecurrence.dueAt ?? null, categoryId: withRecurrence.categoryId ?? null };
      });
      return db.transaction(async tx => {
        const inserted = await tx.insert(tasks).values(prepared.map(task => ({ ...task, userId: ctx.user.id }))).returning({ id: tasks.id, title: tasks.title, contentJson: tasks.contentJson });
        for (const task of inserted) await notifyTaskMentions(tx, { actorId: ctx.user.id, actorName: ctx.user.name, taskId: task.id, userIds: newlyMentionedUserIds(task.contentJson, null) });
        return { count: input.length };
      });
    }),
    update: protectedProcedure.input(taskFields.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedCategory(db, ctx.user.id, input.categoryId);
      await assertOwnedFinanceTransaction(db, ctx.user.id, input.financeTransactionId);
      return db.transaction(async tx => {
        const [existing] = await tx.select().from(tasks).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id))).for("update").limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
        const contentJson = validateTaskContentJson(input.contentJson) ?? (input.description ? legacyDescriptionDocument(input.description) : null);
        const recurrenceRule = input.recurrenceRule
          ? existing.recurrenceRule
            ? { ...existing.recurrenceRule, ...input.recurrenceRule, occurrence: existing.recurrenceRule.occurrence ?? 1, anchorDay: existing.recurrenceRule.anchorDay ?? input.dueAt?.getUTCDate(), anchorMonth: existing.recurrenceRule.anchorMonth ?? input.dueAt?.getUTCMonth(), anchorDueAt: existing.recurrenceRule.anchorDueAt ?? input.dueAt?.toISOString() }
            : withInitialRecurrence(input).recurrenceRule
          : null;
        if (recurrenceRule && !input.dueAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Defina data e hora para configurar a recorrência." });
        await tx.update(tasks).set({ title: input.title, description: input.description ?? null, contentJson, dueAt: input.dueAt ?? null, reminderMinutes: input.reminderMinutes, priority: input.priority, status: input.status, categoryId: input.categoryId ?? null, financeTransactionId: input.financeTransactionId ?? null, recurrenceRule }).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id)));
        await notifyTaskMentions(tx, { actorId: ctx.user.id, actorName: ctx.user.name, taskId: existing.id, userIds: newlyMentionedUserIds(contentJson, existing.contentJson) });
        if (existing.status !== "done" && input.status === "done" && recurrenceRule && input.dueAt) {
          const nextDueAt = nextRecurrenceDate(recurrenceRule, input.dueAt);
          if (nextDueAt) {
            const [created] = await tx.insert(tasks).values({ userId: existing.userId, categoryId: input.categoryId ?? null, title: input.title, description: input.description ?? null, contentJson: validateTaskContentJson(input.contentJson) ?? (input.description ? legacyDescriptionDocument(input.description) : null), dueAt: nextDueAt, reminderMinutes: input.reminderMinutes, priority: input.priority, status: "todo", recurrenceRule: nextInstanceRule(recurrenceRule), parentTaskId: existing.id }).returning({ id: tasks.id });
            const priorSubtasks = await tx.select({ title: subtasks.title }).from(subtasks).where(and(eq(subtasks.taskId, existing.id), eq(subtasks.userId, ctx.user.id)));
            if (priorSubtasks.length) await tx.insert(subtasks).values(priorSubtasks.map(item => ({ taskId: created.id, userId: ctx.user.id, title: item.title, done: false })));
          }
        }
        return { success: true };
      });
    }),
    setStatus: protectedProcedure.input(z.object({ id: z.number().int().positive(), status: statusSchema })).mutation(async ({ ctx, input }) => {
      const db = await database();
      return db.transaction(async tx => {
        const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id))).for("update").limit(1);
        if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
        if (task.status === input.status) return { success: true, nextCreated: false };
        await tx.update(tasks).set({ status: input.status }).where(and(eq(tasks.id, task.id), eq(tasks.userId, ctx.user.id)));
        if (input.status !== "done" || !task.recurrenceRule || !task.dueAt) return { success: true, nextCreated: false };
        const nextDueAt = nextRecurrenceDate(task.recurrenceRule, task.dueAt);
        if (!nextDueAt) return { success: true, nextCreated: false };
        const [created] = await tx.insert(tasks).values({
          userId: task.userId, categoryId: task.categoryId, title: task.title, description: task.description,
          dueAt: nextDueAt, reminderMinutes: task.reminderMinutes, priority: task.priority, status: "todo",
          recurrenceRule: nextInstanceRule(task.recurrenceRule), parentTaskId: task.id,
        }).returning({ id: tasks.id });
        const priorSubtasks = await tx.select({ title: subtasks.title }).from(subtasks)
          .where(and(eq(subtasks.taskId, task.id), eq(subtasks.userId, ctx.user.id)));
        if (priorSubtasks.length) await tx.insert(subtasks).values(priorSubtasks.map(item => ({ taskId: created.id, userId: ctx.user.id, title: item.title, done: false })));
        return { success: true, nextCreated: true };
      });
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await attachmentService.deleteForTask(ctx.user.id, input.id);
      await db.delete(tasks).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
  subtask: router({
    list: protectedProcedure.input(z.object({ taskId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedTask(db, ctx.user.id, input.taskId);
      return db.select().from(subtasks).where(and(eq(subtasks.taskId, input.taskId), eq(subtasks.userId, ctx.user.id))).orderBy(asc(subtasks.createdAt));
    }),
    createMany: protectedProcedure.input(z.object({ taskId: z.number().int().positive(), titles: z.array(z.string().trim().min(1).max(240)).min(1).max(40) })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedTask(db, ctx.user.id, input.taskId);
      await db.insert(subtasks).values(input.titles.map(title => ({ taskId: input.taskId, userId: ctx.user.id, title, done: false })));
      return { count: input.titles.length };
    }),
    update: protectedProcedure.input(z.object({ id: z.number().int().positive(), done: z.boolean() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.update(subtasks).set({ done: input.done }).where(and(eq(subtasks.id, input.id), eq(subtasks.userId, ctx.user.id)));
      return { success: true };
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.delete(subtasks).where(and(eq(subtasks.id, input.id), eq(subtasks.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
  template: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      const rows = await db.select().from(taskTemplates).where(eq(taskTemplates.userId, ctx.user.id)).orderBy(asc(taskTemplates.name));
      return rows.map(({ checklist, ...row }) => {
        let checklistItems: string[] = [];
        try { checklistItems = checklist ? JSON.parse(checklist) as string[] : []; } catch { checklistItems = []; }
        return { ...row, checklistItems };
      });
    }),
    create: protectedProcedure.input(templateFields).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedCategory(db, ctx.user.id, input.categoryId);
      const [result] = await db.insert(taskTemplates).values({ ...input, userId: ctx.user.id, description: input.description ?? null, categoryId: input.categoryId ?? null, checklist: JSON.stringify(input.checklist) }).returning({ id: taskTemplates.id });
      return { id: result.id };
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.delete(taskTemplates).where(and(eq(taskTemplates.id, input.id), eq(taskTemplates.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
  category: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      await ensureDefaultCategoriesForUser(ctx.user.id);
      return db.select().from(categories).where(eq(categories.userId, ctx.user.id)).orderBy(asc(categories.name));
    }),
    create: protectedProcedure.input(categoryFields).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [result] = await db.insert(categories).values({ ...input, userId: ctx.user.id }).returning({ id: categories.id });
      return { id: result.id };
    }),
    update: protectedProcedure.input(categoryFields.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [existing] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, input.id), eq(categories.userId, ctx.user.id))).limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Categoria não encontrada." });
      await db.update(categories).set({ name: input.name, color: input.color }).where(and(eq(categories.id, input.id), eq(categories.userId, ctx.user.id)));
      return { success: true };
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.delete(categories).where(and(eq(categories.id, input.id), eq(categories.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
});

export type AppRouter = typeof appRouter;
