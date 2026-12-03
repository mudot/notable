import { and, asc, desc, eq, gte, isNull, lt, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { categories, tasks } from "../drizzle/schema";

const prioritySchema = z.enum(["low", "medium", "high", "urgent"]);
const statusSchema = z.enum(["todo", "in_progress", "done"]);
const taskFields = z.object({
  title: z.string().trim().min(1, "Informe um título").max(240),
  description: z.string().max(10000).nullable().optional(),
  dueAt: z.coerce.date().nullable().optional(),
  priority: prioritySchema.default("medium"),
  status: statusSchema.default("todo"),
  categoryId: z.number().int().positive().nullable().optional(),
});
const categoryFields = z.object({ name: z.string().trim().min(1).max(80), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/) });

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

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  task: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.select().from(tasks).where(eq(tasks.userId, ctx.user.id)).orderBy(asc(tasks.dueAt), desc(tasks.createdAt));
    }),
    create: protectedProcedure.input(taskFields).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedCategory(db, ctx.user.id, input.categoryId);
      const [result] = await db.insert(tasks).values({ ...input, userId: ctx.user.id, description: input.description ?? null, dueAt: input.dueAt ?? null, categoryId: input.categoryId ?? null });
      return { id: Number(result.insertId) };
    }),
    createMany: protectedProcedure.input(z.array(taskFields).min(2).max(30)).mutation(async ({ ctx, input }) => {
      const db = await database();
      for (const task of input) await assertOwnedCategory(db, ctx.user.id, task.categoryId);
      await db.insert(tasks).values(input.map(task => ({ ...task, userId: ctx.user.id, description: task.description ?? null, dueAt: task.dueAt ?? null, categoryId: task.categoryId ?? null })));
      return { count: input.length };
    }),
    update: protectedProcedure.input(taskFields.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertOwnedCategory(db, ctx.user.id, input.categoryId);
      const [existing] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id))).limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa não encontrada." });
      await db.update(tasks).set({ title: input.title, description: input.description ?? null, dueAt: input.dueAt ?? null, priority: input.priority, status: input.status, categoryId: input.categoryId ?? null }).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id)));
      return { success: true };
    }),
    setStatus: protectedProcedure.input(z.object({ id: z.number().int().positive(), status: statusSchema })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.update(tasks).set({ status: input.status }).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id)));
      return { success: true };
    }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await database();
      await db.delete(tasks).where(and(eq(tasks.id, input.id), eq(tasks.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
  category: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      const existing = await db.select().from(categories).where(eq(categories.userId, ctx.user.id)).orderBy(asc(categories.name));
      if (existing.length) return existing;
      await db.insert(categories).values([
        { userId: ctx.user.id, name: "Pessoal", color: "#8B7CE8" },
        { userId: ctx.user.id, name: "Trabalho", color: "#58A8A0" },
        { userId: ctx.user.id, name: "Estudos", color: "#E9A54B" },
      ]);
      return db.select().from(categories).where(eq(categories.userId, ctx.user.id)).orderBy(asc(categories.name));
    }),
    create: protectedProcedure.input(categoryFields).mutation(async ({ ctx, input }) => {
      const db = await database();
      const [result] = await db.insert(categories).values({ ...input, userId: ctx.user.id });
      return { id: Number(result.insertId) };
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
