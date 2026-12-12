import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { db as defaultDb, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { runCommand } from '../../commands/run'
import { loadActor, type Actor } from '../../modules/users/accounts'
import { requireMember } from '../../modules/messaging/messages'
import { isoDate } from '../../schemas'
import {
  authorizeMcpTool,
  logToolCall,
  verifyToken,
  type McpRole,
  type ToolDeps,
  type VerifiedToken,
} from '../auth'
import { signDraft, verifyDraft } from '../drafts'
import { oauthTokenSource } from '../oauth/tokens'

export type { ToolDeps, VerifiedToken }

/** Client marker stored in messages.sent_via (never appended to the body). */
export const sentViaFor = (verified: VerifiedToken): string =>
  `mcp:${verified.clientName || verified.clientId || 'unknown'}`

interface GateOpts {
  tool: string
  command?: string
  input?: unknown
  scope: 'read' | 'write'
  roles: McpRole[]
}

/** Scope gate (shared wrapper, audits its own denial) then role gate, then actor load. */
export async function gateMcpTool(dbh: Db, verified: VerifiedToken, opts: GateOpts): Promise<Actor> {
  await authorizeMcpTool(dbh, verified, {
    tool: opts.tool,
    command: opts.command,
    input: opts.input,
    scopes: [opts.scope],
  })
  if (!opts.roles.some((r) => verified.roles.includes(r))) {
    await logToolCall(
      dbh,
      verified,
      { tool: opts.tool, command: opts.command, input: opts.input },
      'denied',
      'wrong_role',
    )
    throw fail.forbidden('This assistant is not set up for that role.', { reason: 'wrong_role' })
  }
  const actor = await loadActor(dbh, verified.userId)
  if (!actor || actor.userId !== verified.userId) {
    await logToolCall(
      dbh,
      verified,
      { tool: opts.tool, command: opts.command, input: opts.input },
      'denied',
      'unknown_actor',
    )
    throw fail.unauthorized('Please sign in.', { reason: 'unknown_actor' })
  }
  return actor
}

const reasonOf = (e: unknown): string =>
  e instanceof AppError
    ? String((e.details as { reason?: unknown } | undefined)?.reason ?? e.code)
    : 'internal_error'

/** Runs the tool body through runCommand-style auditing: ok on success, denied on AppError, error otherwise. */
export async function execMcpCall<T>(
  dbh: Db,
  verified: VerifiedToken,
  call: { tool: string; command?: string; input?: unknown },
  fn: () => Promise<T>,
): Promise<T> {
  try {
    const result = await fn()
    await logToolCall(dbh, verified, call, 'ok')
    return result
  } catch (e) {
    await logToolCall(dbh, verified, call, e instanceof AppError ? 'denied' : 'error', reasonOf(e))
    throw e
  }
}

const mcpCtx = (tool: string, actor: Actor) => ({
  actor,
  ip: 'mcp' as const,
  requestId: `mcp:${tool}`,
  client: 'app' as const,
})

// ---------------------------------------------------------------------------
// Draft flow (stateless): draft signs thread + body + user + expiry (30 min);
// send verifies the exact body before calling messages.send.
// ---------------------------------------------------------------------------

const threadIdSchema = z.string().min(1).max(128)
const bodySchema = z.string().trim().min(1).max(4000)
const mentionsSchema = z.array(z.string()).max(20).optional()

export interface DraftInput {
  threadId: string
  body: string
}

export async function createMessageDraft(
  dbh: Db,
  verified: VerifiedToken,
  secret: string,
  tool: string,
  roles: McpRole[],
  input: DraftInput,
): Promise<{ draftToken: string; threadId: string; preview: string }> {
  const actor = await gateMcpTool(dbh, verified, { tool, scope: 'read', roles, input })
  return execMcpCall(dbh, verified, { tool, input }, async () => {
    await requireMember(dbh, actor, input.threadId)
    return {
      draftToken: signDraft(secret, { threadId: input.threadId, userId: verified.userId, body: input.body }),
      threadId: input.threadId,
      preview: input.body,
    }
  })
}

export interface SendInput extends DraftInput {
  draftToken: string
  mentions?: string[]
  mentionSpans?: unknown
}

export async function sendDraftedMessage(
  dbh: Db,
  verified: VerifiedToken,
  secret: string,
  tool: string,
  roles: McpRole[],
  input: SendInput,
): Promise<{ messageId: string; createdAt: Date }> {
  const actor = await gateMcpTool(dbh, verified, {
    tool,
    command: 'messages.send',
    scope: 'write',
    roles,
    input: { ...input, draftToken: '[redacted]' },
  })
  if (!input.draftToken) {
    await logToolCall(dbh, verified, { tool, command: 'messages.send' }, 'denied', 'draft_required')
    throw fail.conflict('Preview the message first, then send with that preview.', { reason: 'draft_required' })
  }
  const verdict = verifyDraft(secret, input.draftToken, {
    threadId: input.threadId,
    userId: verified.userId,
    body: input.body,
  })
  if (!verdict.ok) {
    const reason = verdict.reason === 'expired' ? 'draft_expired' : 'draft_required'
    await logToolCall(dbh, verified, { tool, command: 'messages.send' }, 'denied', reason)
    throw fail.conflict(
      verdict.reason === 'expired'
        ? 'That preview expired. Preview the message again, then send.'
        : 'That preview does not match this message. Preview again, then send.',
      { reason },
    )
  }
  return execMcpCall(dbh, verified, { tool, command: 'messages.send' }, async () => {
    const msg = (await runCommand(
      'messages.send',
      { threadId: input.threadId, body: input.body, mentions: input.mentions, mentionSpans: input.mentionSpans },
      mcpCtx(tool, actor),
    )) as { id: string; createdAt: Date }
    await dbh.query(`UPDATE messages SET sent_via = $1 WHERE id = $2`, [sentViaFor(verified), msg.id])
    return { messageId: msg.id, createdAt: msg.createdAt }
  })
}

// ---------------------------------------------------------------------------
// PLAYER tools (role `player`; write tools need the write scope)
// ---------------------------------------------------------------------------

const PLAYER: McpRole[] = ['player']
const payMethod = z.enum(['card', 'venmo', 'zelle', 'cash'])
const requestIdSchema = z.string().min(8).max(64).optional()

const lessonsInput = z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }).strict()
const openSlotsInput = z
  .object({
    slug: z.string().min(1).max(120),
    role: z.enum(['private', 'hitting']).optional(),
    from: isoDate.optional(),
    days: z.number().int().min(1).max(42).default(42),
  })
  .strict()
const bookSlotInput = z
  .object({
    slotToken: z.string().min(20).max(1200),
    method: payMethod.nullish(),
    useCredit: z.boolean().default(false),
    requestId: requestIdSchema,
  })
  .strict()
const bookSessionInput = z
  .object({
    sessionId: z.string().min(1).max(128),
    method: payMethod.nullish(),
    useCredit: z.boolean().default(false),
    requestId: requestIdSchema,
  })
  .strict()
const emptyInput = z.object({}).strict()
const messageStartInput = z.object({ providerId: z.string().min(1).max(128) }).strict()
const messageDraftInput = z
  .object({ threadId: threadIdSchema, body: bodySchema, mentions: mentionsSchema, mentionSpans: z.unknown().optional() })
  .strict()
const messageSendInput = z
  .object({
    threadId: threadIdSchema,
    body: bodySchema,
    draftToken: z.string().min(1).max(2000),
    mentions: mentionsSchema,
    mentionSpans: z.unknown().optional(),
  })
  .strict()
const cancelBookingInput = z.object({ bookingId: z.string().min(1).max(128) }).strict()

export const PLAYER_TOOL_COMMANDS: Record<string, string> = {
  player_lessons: 'bookings.mine',
  player_open_slots: 'availability.open',
  player_book_slot: 'bookings.bookTime',
  player_book_session: 'bookings.create',
  player_coach_threads: 'messages.threads',
  player_message_start: 'messages.start',
  player_message_draft: '',
  player_message_send: 'messages.send',
  player_balance: 'payments.toPay',
  player_cancel_booking: 'bookings.cancel',
}

interface Ctx {
  db: Db
  draftSecret: string
}

export const playerHandlers = {
  async player_lessons(verified: VerifiedToken, input: z.output<typeof lessonsInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_lessons',
      command: 'bookings.mine',
      scope: 'read',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_lessons', command: 'bookings.mine', input }, () =>
      runCommand('bookings.mine', input, mcpCtx('player_lessons', actor)),
    )
  },

  async player_open_slots(verified: VerifiedToken, input: z.output<typeof openSlotsInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_open_slots',
      command: 'availability.open',
      scope: 'read',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_open_slots', command: 'availability.open', input }, () =>
      runCommand('availability.open', input, mcpCtx('player_open_slots', actor)),
    )
  },

  async player_book_slot(verified: VerifiedToken, input: z.output<typeof bookSlotInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_book_slot',
      command: 'bookings.bookTime',
      scope: 'write',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_book_slot', command: 'bookings.bookTime', input }, () =>
      runCommand('bookings.bookTime', input, mcpCtx('player_book_slot', actor)),
    )
  },

  async player_book_session(verified: VerifiedToken, input: z.output<typeof bookSessionInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_book_session',
      command: 'bookings.create',
      scope: 'write',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_book_session', command: 'bookings.create', input }, () =>
      runCommand('bookings.create', input, mcpCtx('player_book_session', actor)),
    )
  },

  async player_coach_threads(verified: VerifiedToken, input: z.output<typeof emptyInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_coach_threads',
      command: 'messages.threads',
      scope: 'read',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_coach_threads', command: 'messages.threads', input }, () =>
      runCommand('messages.threads', input, mcpCtx('player_coach_threads', actor)),
    )
  },

  async player_message_start(verified: VerifiedToken, input: z.output<typeof messageStartInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_message_start',
      command: 'messages.start',
      scope: 'write',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_message_start', command: 'messages.start', input }, () =>
      runCommand('messages.start', input, mcpCtx('player_message_start', actor)),
    )
  },

  async player_message_draft(verified: VerifiedToken, input: z.output<typeof messageDraftInput>, ctx: Ctx) {
    return createMessageDraft(ctx.db, verified, ctx.draftSecret, 'player_message_draft', PLAYER, input)
  },

  async player_message_send(verified: VerifiedToken, input: z.output<typeof messageSendInput>, ctx: Ctx) {
    return sendDraftedMessage(ctx.db, verified, ctx.draftSecret, 'player_message_send', PLAYER, input)
  },

  async player_balance(verified: VerifiedToken, input: z.output<typeof emptyInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_balance',
      command: 'payments.toPay',
      scope: 'read',
      roles: PLAYER,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'player_balance', command: 'payments.toPay', input }, () =>
      runCommand('payments.toPay', input, mcpCtx('player_balance', actor)),
    )
  },

  /** Own bookings only: the booker or the booking's player must be the caller. */
  async player_cancel_booking(verified: VerifiedToken, input: z.output<typeof cancelBookingInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'player_cancel_booking',
      command: 'bookings.cancel',
      scope: 'write',
      roles: PLAYER,
      input,
    })
    const [row] = await ctx.db.query<{ bookedBy: string; playerId: string }>(
      `SELECT booked_by_user_id AS "bookedBy", player_id AS "playerId" FROM bookings WHERE id = $1`,
      [input.bookingId],
    )
    if (row && row.bookedBy !== actor.userId && row.playerId !== actor.playerId) {
      await logToolCall(
        ctx.db,
        verified,
        { tool: 'player_cancel_booking', command: 'bookings.cancel', input },
        'denied',
        'not_your_booking',
      )
      throw fail.forbidden('You can only cancel your own bookings.', { reason: 'not_your_booking' })
    }
    return execMcpCall(ctx.db, verified, { tool: 'player_cancel_booking', command: 'bookings.cancel', input }, () =>
      runCommand('bookings.cancel', { bookingId: input.bookingId }, mcpCtx('player_cancel_booking', actor)),
    )
  },
}

export const playerToolDefs = [
  { name: 'player_lessons', description: 'Your upcoming or past bookings with session, payment state, and cancel cost.', inputSchema: lessonsInput },
  { name: 'player_open_slots', description: "A coach or hitter's open bookable times (hourly starts, up to 42 days). Each slot has a slotToken for booking.", inputSchema: openSlotsInput },
  { name: 'player_book_slot', description: 'Book one open time with its slotToken. Creates the lesson and your booking together. 409 if just taken.', inputSchema: bookSlotInput },
  { name: 'player_book_session', description: 'Book a listed group session by id, for yourself. A card payment may return a checkout link (returned, never followed).', inputSchema: bookSessionInput },
  { name: 'player_coach_threads', description: 'Your conversations with coaches, newest first.', inputSchema: emptyInput },
  { name: 'player_message_start', description: 'Open (or find) a 1:1 with a coach you train with. Needs a booking connection; sends nothing.', inputSchema: messageStartInput },
  { name: 'player_message_draft', description: 'Preview a message before sending: validates you can post here. Does not send. Returns a draft token the send requires.', inputSchema: messageDraftInput },
  { name: 'player_message_send', description: 'Send a message to your coach. Requires the draft token from a preview of the exact same body.', inputSchema: messageSendInput },
  { name: 'player_balance', description: 'What you have to pay (lessons once started). Read-only totals and how-to-pay lines; never pays.', inputSchema: emptyInput },
  { name: 'player_cancel_booking', description: 'Cancel one of your own bookings. Refunds and credits follow the coach policy; returns the cost outcome.', inputSchema: cancelBookingInput },
] as const

type HandlerName = keyof typeof playerHandlers

const toolError = (reason: string, message: string) => ({
  content: [{ type: 'text' as const, text: JSON.stringify({ error: reason, message }) }],
  isError: true as const,
})

async function verifiedFromExtra(dbh: Db, extra: unknown): Promise<VerifiedToken | null> {
  const info = (extra as { authInfo?: { token?: string } } | null)?.authInfo
  if (!info?.token) return null
  return verifyToken(dbh, info.token, oauthTokenSource(dbh))
}

/** Route wiring: one line per tool set. Auth/transport stays with the route; every call is audited. */
export function registerPlayerTools(server: McpServer, deps: ToolDeps): void {
  const dbh = deps.db ?? defaultDb
  const ctx: Ctx = { db: dbh, draftSecret: deps.draftSecret }
  for (const def of playerToolDefs) {
    server.registerTool(def.name, { description: def.description, inputSchema: def.inputSchema }, async (args: unknown, extra: unknown) => {
      const verified = await verifiedFromExtra(dbh, extra)
      if (!verified) return toolError('unauthorized', 'Sign in to use Vamoverse tools.')
      try {
        const parsed = def.inputSchema.parse(args)
        const result = await (playerHandlers[def.name as HandlerName] as (v: VerifiedToken, i: never, c: Ctx) => Promise<unknown>)(
          verified,
          parsed as never,
          ctx,
        )
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
      } catch (e) {
        if (e instanceof z.ZodError) return toolError('invalid_input', e.issues[0]?.message ?? 'Invalid input.')
        if (e instanceof AppError) return toolError(reasonOf(e), e.message)
        throw e
      }
    })
  }
}
