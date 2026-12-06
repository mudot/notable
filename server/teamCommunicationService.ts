import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  teamFeed,
  teamMembers,
  teamPollOptions,
  teamPollVotes,
  teamPolls,
  teamTaskComments,
  teamTasks,
  users,
} from "../drizzle/schema";
import { getDb } from "./db";
import { recordTeamEvent } from "./teamActivityService";

type TeamCommunicationDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type QueryDatabase = Pick<TeamCommunicationDatabase, "select">;

const GROUP_NOT_FOUND = "Grupo não encontrado ou você não participa dele.";

async function database(): Promise<TeamCommunicationDatabase> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "O banco de dados não está disponível." });
  return db;
}

async function requireMembership(db: QueryDatabase, teamId: number, userId: number) {
  const [membership] = await db.select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: GROUP_NOT_FOUND });
}

async function requireTeamTask(db: QueryDatabase, teamId: number, taskId: number) {
  const [task] = await db.select({ id: teamTasks.id })
    .from(teamTasks)
    .where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId)))
    .limit(1);
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Tarefa do grupo não encontrada." });
}

async function loadPollDetails(db: QueryDatabase, pollIds: number[], userId: number) {
  if (!pollIds.length) return new Map<number, PollDetails>();

  const pollRows = await db.select({
    id: teamPolls.id,
    teamId: teamPolls.teamId,
    question: teamPolls.question,
    createdById: teamPolls.createdById,
    createdAt: teamPolls.createdAt,
    createdByName: users.name,
    createdByEmail: users.email,
  }).from(teamPolls)
    .leftJoin(users, eq(teamPolls.createdById, users.id))
    .where(inArray(teamPolls.id, pollIds))
    .orderBy(desc(teamPolls.createdAt), desc(teamPolls.id));

  const optionRows = await db.select({
    id: teamPollOptions.id,
    pollId: teamPollOptions.pollId,
    text: teamPollOptions.text,
    votesCount: teamPollOptions.votesCount,
  }).from(teamPollOptions)
    .where(inArray(teamPollOptions.pollId, pollIds))
    .orderBy(asc(teamPollOptions.id));

  const voteRows = await db.select({ pollId: teamPollVotes.pollId, optionId: teamPollVotes.optionId })
    .from(teamPollVotes)
    .where(and(eq(teamPollVotes.userId, userId), inArray(teamPollVotes.pollId, pollIds)))
    .limit(pollIds.length);

  const optionsByPoll = new Map<number, typeof optionRows>();
  for (const option of optionRows) {
    const options = optionsByPoll.get(option.pollId) ?? [];
    options.push(option);
    optionsByPoll.set(option.pollId, options);
  }
  const voteByPoll = new Map(voteRows.map(vote => [vote.pollId, vote.optionId]));

  return new Map(pollRows.map(poll => [poll.id, {
    ...poll,
    options: optionsByPoll.get(poll.id) ?? [],
    userVoteOptionId: voteByPoll.get(poll.id) ?? null,
  }]));
}

type PollDetails = {
  id: number;
  teamId: number;
  question: string;
  createdById: number;
  createdAt: Date;
  createdByName: string | null;
  createdByEmail: string | null;
  options: { id: number; pollId: number; text: string; votesCount: number }[];
  userVoteOptionId: number | null;
};

export async function listTeamFeed(userId: number, teamId: number) {
  const db = await database();
  await requireMembership(db, teamId, userId);

  const posts = await db.select({
    id: teamFeed.id,
    teamId: teamFeed.teamId,
    authorId: teamFeed.authorId,
    content: teamFeed.content,
    type: teamFeed.type,
    pollId: teamFeed.pollId,
    createdAt: teamFeed.createdAt,
    authorName: users.name,
    authorEmail: users.email,
  }).from(teamFeed)
    .innerJoin(users, eq(teamFeed.authorId, users.id))
    .where(eq(teamFeed.teamId, teamId))
    .orderBy(desc(teamFeed.createdAt), desc(teamFeed.id))
    .limit(100);

  const pollIds = [...new Set(posts.flatMap(post => post.pollId === null ? [] : [post.pollId]))];
  const pollDetails = await loadPollDetails(db, pollIds, userId);
  return posts.map(post => ({ ...post, poll: post.pollId ? pollDetails.get(post.pollId) ?? null : null }));
}

export async function postTeamMessage(userId: number, teamId: number, rawContent: string) {
  const db = await database();
  await requireMembership(db, teamId, userId);
  const content = rawContent.trim();
  if (!content) throw new TRPCError({ code: "BAD_REQUEST", message: "Escreva uma mensagem antes de publicar." });

  return db.transaction(async tx => {
    const [created] = await tx.insert(teamFeed).values({ teamId, authorId: userId, content, type: "message" }).returning({ id: teamFeed.id });
    await recordTeamEvent(tx, { teamId, actorId: userId, action: "message_posted", details: { feedId: created.id, content: content.slice(0, 180) }, notification: { title: "Novo recado no grupo", message: content.slice(0, 240), type: "new_message", link: `/groups/${teamId}` } });
    return { id: created.id };
  });
}

export async function listTeamPolls(userId: number, teamId: number) {
  const db = await database();
  await requireMembership(db, teamId, userId);
  const rows = await db.select({ id: teamPolls.id })
    .from(teamPolls)
    .where(eq(teamPolls.teamId, teamId))
    .orderBy(desc(teamPolls.createdAt), desc(teamPolls.id))
    .limit(100);
  const details = await loadPollDetails(db, rows.map(row => row.id), userId);
  return rows.flatMap(row => {
    const poll = details.get(row.id);
    return poll ? [poll] : [];
  });
}

export async function createTeamPoll(userId: number, input: { teamId: number; question: string; options: string[] }) {
  const db = await database();
  const question = input.question.trim();
  const options = input.options.map(option => option.trim());
  if (!question || options.some(option => !option)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma pergunta e todas as opções da enquete." });
  }
  const normalizedOptions = options.map(option => option.toLocaleLowerCase("pt-BR"));
  if (new Set(normalizedOptions).size !== normalizedOptions.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "As opções da enquete precisam ser diferentes." });
  }

  return db.transaction(async tx => {
    await requireMembership(tx, input.teamId, userId);
    const [poll] = await tx.insert(teamPolls).values({
      teamId: input.teamId,
      question,
      createdById: userId,
    }).returning({ id: teamPolls.id });
    await tx.insert(teamPollOptions).values(options.map(text => ({ pollId: poll.id, text })));
    await tx.insert(teamFeed).values({
      teamId: input.teamId,
      authorId: userId,
      content: question,
      type: "poll",
      pollId: poll.id,
    });
    await recordTeamEvent(tx, { teamId: input.teamId, actorId: userId, action: "poll_created", details: { pollId: poll.id, question }, notification: { title: "Nova enquete no grupo", message: question, type: "new_poll", link: `/groups/${input.teamId}` } });
    return { id: poll.id };
  });
}

export async function voteInTeamPoll(userId: number, input: { teamId: number; pollId: number; optionId: number }) {
  const db = await database();
  return db.transaction(async tx => {
    await requireMembership(tx, input.teamId, userId);
    const [poll] = await tx.select({ id: teamPolls.id })
      .from(teamPolls)
      .where(and(eq(teamPolls.id, input.pollId), eq(teamPolls.teamId, input.teamId)))
      .limit(1);
    if (!poll) throw new TRPCError({ code: "NOT_FOUND", message: "Enquete não encontrada neste grupo." });

    const [option] = await tx.select({ id: teamPollOptions.id })
      .from(teamPollOptions)
      .where(and(eq(teamPollOptions.id, input.optionId), eq(teamPollOptions.pollId, input.pollId)))
      .limit(1);
    if (!option) throw new TRPCError({ code: "BAD_REQUEST", message: "Essa opção não pertence à enquete." });

    const [vote] = await tx.insert(teamPollVotes).values({
      pollId: input.pollId,
      optionId: input.optionId,
      userId,
    }).onConflictDoNothing({ target: [teamPollVotes.pollId, teamPollVotes.userId] })
      .returning({ id: teamPollVotes.id });
    if (!vote) throw new TRPCError({ code: "CONFLICT", message: "Você já votou nesta enquete." });

    await tx.update(teamPollOptions)
      .set({ votesCount: sql`${teamPollOptions.votesCount} + 1` })
      .where(eq(teamPollOptions.id, input.optionId));
    return { success: true };
  });
}

export async function listTeamTaskComments(userId: number, teamId: number, taskId: number) {
  const db = await database();
  await requireMembership(db, teamId, userId);
  await requireTeamTask(db, teamId, taskId);

  const comments = await db.select({
    id: teamTaskComments.id,
    taskId: teamTaskComments.taskId,
    authorId: teamTaskComments.authorId,
    content: teamTaskComments.content,
    createdAt: teamTaskComments.createdAt,
    authorName: users.name,
    authorEmail: users.email,
  }).from(teamTaskComments)
    .innerJoin(users, eq(teamTaskComments.authorId, users.id))
    .where(eq(teamTaskComments.taskId, taskId))
    .orderBy(desc(teamTaskComments.createdAt), desc(teamTaskComments.id))
    .limit(100);
  return comments.reverse();
}

export async function addTeamTaskComment(userId: number, teamId: number, taskId: number, rawContent: string) {
  const db = await database();
  await requireMembership(db, teamId, userId);
  await requireTeamTask(db, teamId, taskId);
  const content = rawContent.trim();
  if (!content) throw new TRPCError({ code: "BAD_REQUEST", message: "Escreva um comentário antes de enviar." });

  const [created] = await db.insert(teamTaskComments).values({
    taskId,
    authorId: userId,
    content,
  }).returning({ id: teamTaskComments.id });
  return { id: created.id };
}
