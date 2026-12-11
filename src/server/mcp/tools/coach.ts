import { z } from 'zod'
import type { AuthInfo, CallToolResult, McpServer, ServerContext } from '@modelcontextprotocol/server'
import type { Db } from '../../db'
import { AppError, fail } from '../../errors'
import { loadActor, type Actor } from '../../modules/users/accounts'
import { runCommand } from '../../commands/run'
import {
  assertAdultMcpActor,
  authorizeMcpTool,
  logToolCall,
  verifyToken,
  type McpRole,
  type McpScope,
  type VerifiedToken,
} from '../auth'
import { signDraft, verifyDraft } from '../drafts'
import { oauthTokenSource } from '../oauth/tokens'
import { isoDate, wallTime } from '../../schemas'

/** Deps every MCP tool file takes from the route: an explicit db handle and the
 *  draft-signing secret (resolved from `secret('MCP_DRAFT_SECRET')` at compose). */
export interface McpToolDeps {
  db: Db
  draftSecret: string
}

/** Minimal auth surface a tool handler reads off the request's AuthInfo. */
export interface McpToolAuth {
  token?: string | null
  userId?: string | null
}

export interface McpCallCtx {
  db: Db
  actor: Actor
  verified: VerifiedToken
  draftSecret: string
}

export type McpRoleNeed = 'coach' | 'hitter'

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const instant = z.string().regex(INSTANT, 'Use an ISO time ending in Z')
const AVAIL_ROLES = ['private', 'hitting'] as const

const reasonOf = (error: unknown): string => {
  const details = (error as { details?: { reason?: unknown } } | null)?.details
  if (details && typeof details.reason === 'string') return details.reason
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'error'
}

/** Strict-parse helper: unknown MCP args become exactly the tool's input, and any
 *  stripped/extra field (invite targeting on lesson_create, pricing on reschedule,
 *  ...) is a 400 invalid_input rather than a silent drop. Shared with hitter.ts. */
export function parseInput<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw fail.badRequest('Invalid input.', {
      reason: 'invalid_input',
      field: issue ? issue.path.join('.') : '',
    })
  }
  return parsed.data
}

/** Shared daily/hourly write quotas, counted over audited ok calls. Send tools share
 *  one family-wide 30/day cap across coach/hitter/player/parent message_send tools;
 *  every write tool additionally gets 60/hour per user per tool. */
export async function checkMcpRateLimit(db: Db, userId: string, tool: string, send: boolean): Promise<void> {
  if (send) {
    const [row] = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM assistant_audit_log
       WHERE user_id = $1 AND tool IN ('coach_message_send', 'hitter_message_send', 'player_message_send', 'parent_message_send')
         AND status = 'ok' AND created_at > now() - interval '1 day'`,
      [userId],
    )
    if (row.n >= 30) throw fail.rateLimited({ reason: 'rate_limited' }, 'Message limit reached for today. Try again tomorrow.')
  }
  const [hour] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM assistant_audit_log
     WHERE user_id = $1 AND tool = $2 AND status = 'ok' AND created_at > now() - interval '1 hour'`,
    [userId, tool],
  )
  if (hour.n >= 60) throw fail.rateLimited({ reason: 'rate_limited' }, 'Too many requests. Try again shortly.')
}

async function deny(db: Db, verified: VerifiedToken, call: { tool: string; command?: string; input?: unknown }, reason: string, error: Error): Promise<never> {
  await logToolCall(db, verified, call, 'denied', reason)
  throw error
}

/** Shared per-tool gate for coach/hitter handlers: scope (BE1's wrapper) → provider
 *  role → adult → rate limit, then runCommand with an Actor built ONLY from the
 *  token's sub. Every denial and every outcome is audited. */
export async function callMcpTool(
  deps: McpToolDeps,
  opts: { tool: string; command: string; scopes: McpScope[]; role: McpRoleNeed; send?: boolean },
  auth: McpToolAuth | undefined,
  input: unknown,
  fn: (ctx: McpCallCtx) => Promise<unknown>,
): Promise<unknown> {
  const { db, draftSecret } = deps
  const { tool, command, scopes, role } = opts
  const call = { tool, command, input }
  if (!auth?.token) throw fail.unauthorized('Missing bearer token.', { reason: 'unauthorized' })
  const verified = await verifyToken(db, auth.token, oauthTokenSource(db))
  if (!verified) throw fail.unauthorized('Invalid or expired token.', { reason: 'unauthorized' })
  await authorizeMcpTool(db, verified, { tool, command, input, scopes })
  const actor = await loadActor(db, verified.userId)
  if (!actor || actor.userId !== verified.sub) {
    await logToolCall(db, verified, call, 'denied', 'unknown_actor')
    throw fail.unauthorized('Unknown account.', { reason: 'unknown_actor' })
  }
  if (!actor.providerId || !verified.roles.includes(role)) {
    await logToolCall(db, verified, call, 'denied', 'wrong_role')
    throw fail.forbidden('This assistant tool is not for your role.', { reason: 'wrong_role' })
  }
  const [provider] = await db.query<{ coaching: boolean; hitting: boolean }>(
    `SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1`,
    [actor.providerId],
  )
  if (!provider || (role === 'coach' ? !provider.coaching : !provider.hitting)) {
    await logToolCall(db, verified, call, 'denied', 'wrong_role')
    throw fail.forbidden('This assistant tool is not for your role.', { reason: 'wrong_role' })
  }
  try {
    await assertAdultMcpActor(db, actor)
  } catch (error) {
    await deny(db, verified, call, reasonOf(error), error as Error)
  }
  if (scopes.includes('write')) {
    try {
      await checkMcpRateLimit(db, verified.userId, tool, opts.send === true)
    } catch (error) {
      await deny(db, verified, call, reasonOf(error), error as Error)
    }
  }
  try {
    const result = await fn({ db, actor, verified, draftSecret })
    await logToolCall(db, verified, call, 'ok')
    return result
  } catch (error) {
    await logToolCall(db, verified, call, 'error', reasonOf(error))
    throw error
  }
}

const mcpContext = (tool: string) => ({
  ip: null,
  requestId: `mcp:${tool}`,
  client: 'app' as const,
})

export function authOf(ctx: ServerContext): McpToolAuth {
  const viaHttp = ctx.http?.authInfo as (AuthInfo & { userId?: string }) | undefined
  const direct = (ctx as unknown as { authInfo?: AuthInfo & { userId?: string } }).authInfo
  const auth = viaHttp ?? direct
  return { token: auth?.token, userId: auth?.userId }
}

export function toolText(out: unknown): CallToolResult {
  return { content: [{ type: 'text' as const, text: JSON.stringify(out) }] }
}

/* ------------------------------------------------------------------ */
/* message draft preview + send (shared by coach and hitter runners)   */
/* ------------------------------------------------------------------ */

export const DraftInput = z.strictObject({
  threadId: z.string().min(1).max(128),
  body: z.string().min(1).max(4000),
  mentions: z.array(z.string()).optional(),
  mentionSpans: z.unknown().optional(),
})

/** Preview a message before sending: validates membership through messages.read
 *  (which also surfaces the sendBlocker as cantSend warnings) and returns a
 *  stateless signed draft token (30 min) binding thread + exact body + user. */
export async function previewMessageDraft(
  deps: McpToolDeps,
  opts: { tool: string; role: McpRoleNeed },
  auth: McpToolAuth | undefined,
  rawArgs: unknown,
): Promise<{ draftId: string; preview: { threadId: string; title: string; body: string; mentions: string[] }; warnings: string[] }> {
  const args = parseInput(DraftInput, rawArgs)
  const body = args.body.trim()
  if (!body) throw fail.badRequest('Invalid input.', { reason: 'invalid_input', field: 'body' })
  return callMcpTool(deps, { ...opts, command: 'messages.read', scopes: ['read'] }, auth, rawArgs, async ({ actor, verified, draftSecret }) => {
    const read = (await runCommand('messages.read', { threadId: args.threadId }, { ...mcpContext(opts.tool), actor })) as {
      thread: { title: string; cantSend: string | null }
    }
    return {
      draftId: signDraft(draftSecret, { threadId: args.threadId, userId: verified.userId, body }),
      preview: { threadId: args.threadId, title: read.thread.title, body, mentions: args.mentions ?? [] },
      warnings: read.thread.cantSend ? [read.thread.cantSend] : [],
    }
  }) as Promise<{ draftId: string; preview: { threadId: string; title: string; body: string; mentions: string[] }; warnings: string[] }>
}

export const SendInput = z.strictObject({
  threadId: z.string().min(1).max(128),
  body: z.string().min(1).max(4000),
  mentions: z.array(z.string()).optional(),
  mentionSpans: z.unknown().optional(),
  draftId: z.string().min(1).max(2000),
})

/** Send a drafted message: the draft token must verify against this exact thread,
 *  user and body (expired → 409 draft_expired, tampered/mismatched → 409
 *  draft_required/draft_mismatch). The OAuth client name is recorded ONLY in the
 *  messages.sent_via column — the body is never modified. */
export async function sendDraftedMessage(
  deps: McpToolDeps,
  opts: { tool: string; role: McpRoleNeed },
  auth: McpToolAuth | undefined,
  rawArgs: unknown,
): Promise<{ messageId: string; createdAt: Date }> {
  const args = parseInput(SendInput, rawArgs)
  const body = args.body.trim()
  if (!body) throw fail.badRequest('Invalid input.', { reason: 'invalid_input', field: 'body' })
  return callMcpTool(deps, { ...opts, command: 'messages.send', scopes: ['write'], send: true }, auth, rawArgs, async ({ db, actor, verified, draftSecret }) => {
    const verdict = verifyDraft(draftSecret, args.draftId, { threadId: args.threadId, userId: verified.userId, body })
    if (!verdict.ok) {
      if (verdict.reason === 'expired') throw fail.conflict('That preview expired. Preview the message again first.', { reason: 'draft_expired' })
      if (verdict.reason === 'mismatch') {
        throw fail.conflict('That preview is for a different message. Preview this exact message first.', { reason: 'draft_mismatch' })
      }
      throw fail.conflict('Preview the message before sending.', { reason: 'draft_required' })
    }
    const sent = (await runCommand('messages.send', {
      threadId: args.threadId,
      body,
      ...(args.mentions !== undefined ? { mentions: args.mentions } : {}),
      ...(args.mentionSpans !== undefined ? { mentionSpans: args.mentionSpans } : {}),
    }, { ...mcpContext(opts.tool), actor })) as { id: string; createdAt: Date }
    const sentVia = `mcp:${verified.clientName || verified.clientId || 'unknown'}`
    await db.query(`UPDATE messages SET sent_via = $1 WHERE id = $2`, [sentVia, sent.id])
    return { messageId: sent.id, createdAt: sent.createdAt }
  }) as Promise<{ messageId: string; createdAt: Date }>
}

/* ------------------------------------------------------------------ */
/* coach tools                                                         */
/* ------------------------------------------------------------------ */

export const ScheduleListInput = z.strictObject({
  days: z.number().int().min(1).max(62).default(14),
  offsetDays: z.number().int().min(-62).max(365).default(0),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
})

export async function coachScheduleList(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(ScheduleListInput, rawArgs)
  return callMcpTool(deps, { tool: 'coach_schedule_list', command: 'sessions.list', scopes: ['read'], role: 'coach' }, auth, rawArgs,
    async ({ db: _db, actor }) => {
      const sessions = (await runCommand('sessions.list', { ...args }, { ...mcpContext('coach_schedule_list'), actor })) as {
        id: string; startsAt: Date; endsAt: Date; title: string; seatsTaken: number; capacity: number; waitlistCount: number; priceCents: number; status: string
      }[]
      return {
        sessions: sessions.map((s) => ({
          sessionId: s.id, startsAt: s.startsAt, endsAt: s.endsAt, title: s.title,
          seatsTaken: s.seatsTaken, capacity: s.capacity, waitlistCount: s.waitlistCount,
          priceCents: s.priceCents, status: s.status,
        })),
      }
    })
}

const StudentsListInput = z.strictObject({
  search: z.string().max(80).optional(),
  includeArchived: z.boolean().default(false),
  booked: z.boolean().default(false),
})

export async function coachStudentsList(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(StudentsListInput, rawArgs)
  return callMcpTool(deps, { tool: 'coach_students_list', command: 'clients.list', scopes: ['read'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => ({
      clients: await runCommand('clients.list', { ...args }, { ...mcpContext('coach_students_list'), actor }),
    }))
}

export const OpenSlotsInput = z.strictObject({
  from: isoDate,
  to: isoDate,
  role: z.enum(AVAIL_ROLES).optional(),
})

export async function coachOpenSlots(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(OpenSlotsInput, rawArgs)
  const span = Math.round((Date.parse(`${args.to}T00:00:00Z`) - Date.parse(`${args.from}T00:00:00Z`)) / 86_400_000) + 1
  if (!(span >= 1 && span <= 42)) throw fail.badRequest('Pick a range of 1 to 42 days.', { reason: 'range_too_wide', field: 'to' })
  return callMcpTool(deps, { tool: 'coach_open_slots', command: 'availability.days', scopes: ['read'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const read = (await runCommand('availability.days', { from: args.from, to: args.to, role: args.role ?? 'private' },
        { ...mcpContext('coach_open_slots'), actor })) as { timezone: string; days: unknown[] }
      return { timezone: read.timezone, days: read.days }
    })
}

export const EmptyInput = z.strictObject({})

export async function coachMessagesList(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  parseInput(EmptyInput, rawArgs)
  return callMcpTool(deps, { tool: 'coach_messages_list', command: 'messages.threads', scopes: ['read'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => ({
      threads: await runCommand('messages.threads', {}, { ...mcpContext('coach_messages_list'), actor }),
    }))
}

export async function coachMessageDraft(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  return previewMessageDraft(deps, { tool: 'coach_message_draft', role: 'coach' }, auth, rawArgs)
}

export async function coachMessageSend(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  return sendDraftedMessage(deps, { tool: 'coach_message_send', role: 'coach' }, auth, rawArgs)
}

const HoursBlockInput = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  startTime: wallTime,
  endTime: wallTime,
  courtId: z.string().min(1).max(100).nullish(),
})

export const AvailabilitySetInput = z.strictObject({
  hours: z.array(HoursBlockInput).max(70),
  gapMinutes: z.union([z.literal(0), z.literal(15), z.literal(30)]).optional(),
})

export async function coachAvailabilitySet(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(AvailabilitySetInput, rawArgs)
  return callMcpTool(deps, { tool: 'coach_availability_set', command: 'hours.set', scopes: ['write'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = { ...mcpContext('coach_availability_set'), actor }
      const before = await runCommand('hours.get', {}, ctx)
      const after = await runCommand('hours.set', {
        hours: args.hours.map((b) => ({ weekday: b.weekday, startTime: b.startTime, endTime: b.endTime, courtId: b.courtId ?? null })),
        ...(args.gapMinutes !== undefined ? { gapMinutes: args.gapMinutes } : {}),
      }, ctx)
      return { before, after }
    })
}

const LessonCreateInput = z.strictObject({
  kind: z.enum(['private', 'group', 'hitting']),
  title: z.string().trim().min(1).max(120).optional(),
  priceCents: z.number().int().min(0).optional(),
  capacity: z.number().int().min(1).max(40).optional(),
  startDate: isoDate,
  startTime: wallTime,
  durationMinutes: z.number().int().min(15).max(480),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  courtId: z.string().min(1).max(100).optional(),
})

export async function coachLessonCreate(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(LessonCreateInput, rawArgs)
  if (args.kind === 'group' && args.capacity === undefined) {
    throw fail.badRequest('Choose a capacity for a group lesson.', { reason: 'invalid_input', field: 'capacity' })
  }
  return callMcpTool(deps, { tool: 'coach_lesson_create', command: 'offerings.create', scopes: ['write'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const created = (await runCommand('offerings.create', {
        kind: args.kind,
        title: args.title ?? (args.kind === 'hitting' ? 'Hitting session' : 'Lesson'),
        priceCents: args.priceCents ?? 0,
        capacity: args.capacity ?? 1,
        methods: [],
        visibility: 'public',
        audience: 'adults',
        startDate: args.startDate,
        startTime: args.startTime,
        durationMinutes: args.durationMinutes,
        ...(args.weekdays !== undefined ? { repeatWeekdays: args.weekdays } : {}),
        ...(args.courtId !== undefined ? { courtId: args.courtId } : {}),
      }, { ...mcpContext('coach_lesson_create'), actor })) as {
        offering: { id: string }; sessionsCreated: number; eventOverlaps: unknown
      }
      return { offeringId: created.offering.id, sessionsCreated: created.sessionsCreated, overlaps: created.eventOverlaps }
    })
}

const LessonRescheduleInput = z.strictObject({
  sessionId: z.string().min(1).max(128),
  date: isoDate.optional(),
  startTime: wallTime.optional(),
  durationMinutes: z.number().int().min(15).max(480).optional(),
}).refine((v) => v.date !== undefined || v.startTime !== undefined || v.durationMinutes !== undefined, 'Change at least one of date, startTime or durationMinutes.')

export async function coachLessonReschedule(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(LessonRescheduleInput, rawArgs)
  return callMcpTool(deps, { tool: 'coach_lesson_reschedule', command: 'sessions.move', scopes: ['write'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const moved = (await runCommand('sessions.move', {
        sessionId: args.sessionId,
        ...(args.date !== undefined ? { date: args.date } : {}),
        ...(args.startTime !== undefined ? { startTime: args.startTime } : {}),
        ...(args.durationMinutes !== undefined ? { durationMinutes: args.durationMinutes } : {}),
      }, { ...mcpContext('coach_lesson_reschedule'), actor })) as {
        session: { id: string }; moved: boolean; notified: number
      }
      return { sessionId: moved.session.id, moved: moved.moved, notifiedCount: moved.notified }
    })
}

export const TimeAddInput = z.strictObject({
  date: isoDate,
  startsAt: instant,
  endsAt: instant,
  recurrence: z.enum(['once', 'weekly']),
  courtId: z.string().min(1).max(100).optional(),
  role: z.enum(AVAIL_ROLES).optional(),
})

export async function coachTimeAdd(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(TimeAddInput, rawArgs)
  const role = args.role ?? 'private'
  return callMcpTool(deps, { tool: 'coach_time_add', command: 'availability.add', scopes: ['write'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = { ...mcpContext('coach_time_add'), actor }
      const read = (await runCommand('availability.days', { from: args.date, to: args.date, role }, ctx)) as { revision: number }
      return runCommand('availability.add', {
        date: args.date,
        startsAt: args.startsAt,
        endsAt: args.endsAt,
        recurrence: args.recurrence,
        court: args.courtId ? { mode: 'explicit', courtId: args.courtId } : { mode: 'default' },
        revision: read.revision,
        role,
        range: { from: args.date, to: args.date },
      }, ctx)
    })
}

export const TimeBlockInput = z.strictObject({
  date: isoDate,
  startsAt: instant,
  endsAt: instant,
  recurrence: z.enum(['once', 'weekly']),
  until: isoDate.nullish(),
  note: z.string().trim().max(200).optional(),
  role: z.enum(AVAIL_ROLES).optional(),
})

export async function coachTimeBlock(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(TimeBlockInput, rawArgs)
  const role = args.role ?? 'private'
  return callMcpTool(deps, { tool: 'coach_time_block', command: 'availability.block', scopes: ['write'], role: 'coach' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = { ...mcpContext('coach_time_block'), actor }
      const read = (await runCommand('availability.days', { from: args.date, to: args.date, role }, ctx)) as { revision: number }
      return runCommand('availability.block', {
        date: args.date,
        startsAt: args.startsAt,
        endsAt: args.endsAt,
        recurrence: args.recurrence,
        ...(args.until ? { until: args.until } : {}),
        ...(args.note ? { note: args.note } : {}),
        revision: read.revision,
        role,
        range: { from: args.date, to: args.date },
      }, ctx)
    })
}

/* registry maps (tool → allowed roles / underlying command) for BE1's
 * tools/list role filter and the never-allowlist test. */

export const coachToolRoles: Record<string, McpRole[]> = {
  coach_schedule_list: ['coach'],
  coach_students_list: ['coach'],
  coach_open_slots: ['coach'],
  coach_messages_list: ['coach'],
  coach_message_draft: ['coach'],
  coach_message_send: ['coach'],
  coach_availability_set: ['coach'],
  coach_lesson_create: ['coach'],
  coach_lesson_reschedule: ['coach'],
  coach_time_add: ['coach'],
  coach_time_block: ['coach'],
}

export const coachToolCommands: Record<string, string> = {
  coach_schedule_list: 'sessions.list',
  coach_students_list: 'clients.list',
  coach_open_slots: 'availability.days',
  coach_messages_list: 'messages.threads',
  coach_message_draft: 'messages.read',
  coach_message_send: 'messages.send',
  coach_availability_set: 'hours.set',
  coach_lesson_create: 'offerings.create',
  coach_lesson_reschedule: 'sessions.move',
  coach_time_add: 'availability.add',
  coach_time_block: 'availability.block',
}

export const COACH_AVAILABILITY_SET_DESC =
  'REPLACES THE WHOLE WEEK: save your bookable weekly hours (weekday, start/end HH:MM, court per block) plus gap 0/15/30 min. Returns hours before and after.'

type Runner = (deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) => Promise<unknown>

const COACH_RUNNERS: Record<string, Runner> = {
  coach_schedule_list: coachScheduleList,
  coach_students_list: coachStudentsList,
  coach_open_slots: coachOpenSlots,
  coach_messages_list: coachMessagesList,
  coach_message_draft: coachMessageDraft,
  coach_message_send: coachMessageSend,
  coach_availability_set: coachAvailabilitySet,
  coach_lesson_create: coachLessonCreate,
  coach_lesson_reschedule: coachLessonReschedule,
  coach_time_add: coachTimeAdd,
  coach_time_block: coachTimeBlock,
}

/** Dispatch any coach tool by name (unknown names → 404 unknown_tool). */
export async function runCoachTool(
  deps: McpToolDeps,
  tool: string,
  rawArgs: unknown,
  auth: McpToolAuth | undefined,
): Promise<unknown> {
  const runner = COACH_RUNNERS[tool]
  if (!runner) throw new AppError('not_found', 'Unknown tool.', { reason: 'unknown_tool' })
  return runner(deps, auth, rawArgs)
}

export function registerCoachTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool('coach_schedule_list', {
    description: 'Your upcoming lessons and hitting sessions (default next 14 days) with seats taken, waitlist and price.',
    inputSchema: ScheduleListInput,
  }, async (args, ctx) => toolText(await coachScheduleList(deps, authOf(ctx), args)))
  server.registerTool('coach_students_list', {
    description: 'Your client list: contact, @username, upcoming bookings, last session and anything owed. Search or filter to booked.',
    inputSchema: StudentsListInput,
  }, async (args, ctx) => toolText(await coachStudentsList(deps, authOf(ctx), args)))
  server.registerTool('coach_open_slots', {
    description: 'Your availability day by day (YYYY-MM-DD, your time zone, up to 42 days): weekly hours plus one-off adds and blocks.',
    inputSchema: OpenSlotsInput,
  }, async (args, ctx) => toolText(await coachOpenSlots(deps, authOf(ctx), args)))
  server.registerTool('coach_messages_list', {
    description: 'Your conversations, newest first: one per family plus groups. Includes mute state, subtitles and announcement flags.',
    inputSchema: EmptyInput,
  }, async (args, ctx) => toolText(await coachMessagesList(deps, authOf(ctx), args)))
  server.registerTool('coach_message_draft', {
    description: 'Preview a message before sending: validates you can post here and shows exactly what recipients see. Does not send.',
    inputSchema: DraftInput,
  }, async (args, ctx) => toolText(await coachMessageDraft(deps, authOf(ctx), args)))
  server.registerTool('coach_message_send', {
    description: 'Send a message in a conversation you belong to. Requires a draft preview first (draftId).',
    inputSchema: SendInput,
  }, async (args, ctx) => toolText(await coachMessageSend(deps, authOf(ctx), args)))
  server.registerTool('coach_availability_set', {
    description: COACH_AVAILABILITY_SET_DESC,
    inputSchema: AvailabilitySetInput,
  }, async (args, ctx) => toolText(await coachAvailabilitySet(deps, authOf(ctx), args)))
  server.registerTool('coach_lesson_create', {
    description: 'Create a group or private lesson or paid hitting, one-time or weekly (weekdays). Returns the offering, sessions created and overlaps.',
    inputSchema: LessonCreateInput,
  }, async (args, ctx) => toolText(await coachLessonCreate(deps, authOf(ctx), args)))
  server.registerTool('coach_lesson_reschedule', {
    description: 'Move one lesson to a new date, time or length. Booked players are told and can cancel free until it starts.',
    inputSchema: LessonRescheduleInput,
  }, async (args, ctx) => toolText(await coachLessonReschedule(deps, authOf(ctx), args)))
  server.registerTool('coach_time_add', {
    description: 'Make one extra time available (once or weekly, UTC instants). Same as the Day/Week "Make available" menu.',
    inputSchema: TimeAddInput,
  }, async (args, ctx) => toolText(await coachTimeAdd(deps, authOf(ctx), args)))
  server.registerTool('coach_time_block', {
    description: 'Block off time as Busy (once or weekly, UTC instants) with a private note. Same as the Day/Week "Block this time" menu.',
    inputSchema: TimeBlockInput,
  }, async (args, ctx) => toolText(await coachTimeBlock(deps, authOf(ctx), args)))
}
