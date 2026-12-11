import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { db as defaultDb, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { runCommand } from '../../commands/run'
import type { Actor } from '../../modules/users/accounts'
import { ageOn, effectiveBirthDate, requireManagedPlayer } from '../../modules/users/players'
import { verifyToken, type McpRole, type ToolDeps, type VerifiedToken } from '../auth'
import { oauthTokenSource } from '../oauth/tokens'
import {
  createMessageDraft,
  execMcpCall,
  gateMcpTool,
  sendDraftedMessage,
  type DraftInput,
  type SendInput,
} from './player'

const PARENT: McpRole[] = ['parent']
const payMethod = z.enum(['card', 'venmo', 'zelle', 'cash'])
const requestIdSchema = z.string().min(8).max(64).optional()
const playerIdSchema = z.string().min(1).max(128)

const reasonOf = (e: unknown): string =>
  e instanceof AppError
    ? String((e.details as { reason?: unknown } | undefined)?.reason ?? e.code)
    : 'internal_error'

/** Child scoping: the playerId must belong to the caller or a junior they manage. */
async function managedChild(dbh: Db, actor: Actor, playerId: string) {
  try {
    return await requireManagedPlayer(dbh, actor, playerId)
  } catch (e) {
    if (e instanceof AppError && e.code === 'forbidden') {
      throw fail.forbidden('You can only act for children you manage.', { reason: 'not_your_child' })
    }
    throw e
  }
}

const mcpCtx = (tool: string, actor: Actor) => ({
  actor,
  ip: 'mcp' as const,
  requestId: `mcp:${tool}`,
  client: 'app' as const,
})

const lessonsInput = z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }).strict()
const emptyInput = z.object({}).strict()
const bookForChildInput = z
  .object({
    playerId: playerIdSchema,
    slotToken: z.string().min(20).max(1200).optional(),
    sessionId: z.string().min(1).max(128).optional(),
    method: payMethod.nullish(),
    useCredit: z.boolean().default(false),
    requestId: requestIdSchema,
  })
  .strict()
  .refine((v) => Boolean(v.slotToken) !== Boolean(v.sessionId), {
    message: 'Book with exactly one of slotToken (open time) or sessionId (listed session).',
  })
const cancelForChildInput = z.object({ bookingId: z.string().min(1).max(128) }).strict()
const messageStartInput = z.object({ providerId: z.string().min(1).max(128) }).strict()
const messageDraftInput = z
  .object({
    threadId: z.string().min(1).max(128),
    body: z.string().trim().min(1).max(4000),
    mentions: z.array(z.string()).max(20).optional(),
    mentionSpans: z.unknown().optional(),
  })
  .strict()
const messageSendInput = z
  .object({
    threadId: z.string().min(1).max(128),
    body: z.string().trim().min(1).max(4000),
    draftToken: z.string().min(1).max(2000),
    mentions: z.array(z.string()).max(20).optional(),
    mentionSpans: z.unknown().optional(),
  })
  .strict()

export const PARENT_TOOL_COMMANDS: Record<string, string> = {
  parent_children: 'family.list',
  parent_child_lessons: 'bookings.mine',
  parent_book_for_child: 'bookings.bookTime|bookings.create',
  parent_cancel_for_child: 'bookings.cancel',
  parent_coach_threads: 'messages.threads',
  parent_message_start: 'messages.start',
  parent_message_draft: '',
  parent_message_send: 'messages.send',
  parent_balance: 'payments.toPay',
}

const ageBand = (age: number): string =>
  age < 8 ? 'under-8'
  : age <= 9 ? '8-9'
  : age <= 11 ? '10-11'
  : age <= 13 ? '12-13'
  : age <= 15 ? '14-15'
  : age <= 17 ? '16-17'
  : 'adult'

interface FamilyRow {
  id: string
  guardianUserId: string | null
  displayName: string
  birthDate: string | null
  birthYear: number | null
  tier: string | null
  upcomingCount: number
  settling: boolean
}

interface Ctx {
  db: Db
  draftSecret: string
}

export const parentHandlers = {
  /** Own profile plus managed juniors: ids beyond playerId are stripped. */
  async parent_children(verified: VerifiedToken, input: z.output<typeof emptyInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_children',
      command: 'family.list',
      scope: 'read',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_children', command: 'family.list', input }, async () => {
      const rows = (await runCommand('family.list', input, mcpCtx('parent_children', actor))) as FamilyRow[]
      const today = new Date().toISOString().slice(0, 10)
      return {
        children: rows.map((r) => ({
          playerId: r.id,
          displayName: r.displayName,
          junior: r.guardianUserId !== null,
          ageBand: effectiveBirthDate(r) ? ageBand(ageOn(effectiveBirthDate(r)!, today)) : r.guardianUserId !== null ? 'unknown' : 'adult',
          tier: r.tier,
          upcomingCount: r.upcomingCount,
          settling: r.settling,
        })),
      }
    })
  },

  async parent_child_lessons(verified: VerifiedToken, input: z.output<typeof lessonsInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_child_lessons',
      command: 'bookings.mine',
      scope: 'read',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_child_lessons', command: 'bookings.mine', input }, () =>
      runCommand('bookings.mine', input, mcpCtx('parent_child_lessons', actor)),
    )
  },

  async parent_book_for_child(verified: VerifiedToken, input: z.output<typeof bookForChildInput>, ctx: Ctx) {
    const command = input.slotToken ? 'bookings.bookTime' : 'bookings.create'
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_book_for_child',
      command,
      scope: 'write',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_book_for_child', command, input }, async () => {
      await managedChild(ctx.db, actor, input.playerId)
      if (input.slotToken) {
        return runCommand(
          'bookings.bookTime',
          { slotToken: input.slotToken, playerId: input.playerId, method: input.method, useCredit: input.useCredit, requestId: input.requestId },
          mcpCtx('parent_book_for_child', actor),
        )
      }
      return runCommand(
        'bookings.create',
        { sessionId: input.sessionId, playerIds: [input.playerId], method: input.method, useCredit: input.useCredit, requestId: input.requestId },
        mcpCtx('parent_book_for_child', actor),
      )
    })
  },

  async parent_cancel_for_child(verified: VerifiedToken, input: z.output<typeof cancelForChildInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_cancel_for_child',
      command: 'bookings.cancel',
      scope: 'write',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_cancel_for_child', command: 'bookings.cancel', input }, async () => {
      const [row] = await ctx.db.query<{ playerId: string }>(`SELECT player_id AS "playerId" FROM bookings WHERE id = $1`, [
        input.bookingId,
      ])
      if (row) await managedChild(ctx.db, actor, row.playerId)
      return runCommand('bookings.cancel', { bookingId: input.bookingId }, mcpCtx('parent_cancel_for_child', actor))
    })
  },

  async parent_coach_threads(verified: VerifiedToken, input: z.output<typeof emptyInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_coach_threads',
      command: 'messages.threads',
      scope: 'read',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_coach_threads', command: 'messages.threads', input }, () =>
      runCommand('messages.threads', input, mcpCtx('parent_coach_threads', actor)),
    )
  },

  async parent_message_start(verified: VerifiedToken, input: z.output<typeof messageStartInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_message_start',
      command: 'messages.start',
      scope: 'write',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_message_start', command: 'messages.start', input }, () =>
      runCommand('messages.start', input, mcpCtx('parent_message_start', actor)),
    )
  },

  async parent_message_draft(
    verified: VerifiedToken,
    input: DraftInput & { mentions?: string[]; mentionSpans?: unknown },
    ctx: Ctx,
  ) {
    return createMessageDraft(ctx.db, verified, ctx.draftSecret, 'parent_message_draft', PARENT, input)
  },

  async parent_message_send(verified: VerifiedToken, input: SendInput, ctx: Ctx) {
    return sendDraftedMessage(ctx.db, verified, ctx.draftSecret, 'parent_message_send', PARENT, input)
  },

  async parent_balance(verified: VerifiedToken, input: z.output<typeof emptyInput>, ctx: Ctx) {
    const actor = await gateMcpTool(ctx.db, verified, {
      tool: 'parent_balance',
      command: 'payments.toPay',
      scope: 'read',
      roles: PARENT,
      input,
    })
    return execMcpCall(ctx.db, verified, { tool: 'parent_balance', command: 'payments.toPay', input }, () =>
      runCommand('payments.toPay', input, mcpCtx('parent_balance', actor)),
    )
  },
}

export const parentToolDefs = [
  { name: 'parent_children', description: 'Your player profile and the juniors you manage (name, age band, level).', inputSchema: emptyInput },
  { name: 'parent_child_lessons', description: 'Upcoming or past lessons for you and your children.', inputSchema: lessonsInput },
  { name: 'parent_book_for_child', description: 'Book an open time (slotToken) or a listed session (sessionId) for one of your juniors. Exactly one of the two.', inputSchema: bookForChildInput },
  { name: 'parent_cancel_for_child', description: "Cancel your child's booking. Refunds and credits follow the coach policy.", inputSchema: cancelForChildInput },
  { name: 'parent_coach_threads', description: "Conversations with your children's coaches, newest first.", inputSchema: emptyInput },
  { name: 'parent_message_start', description: 'Open (or find) a 1:1 with a coach your family trains with. Sends nothing.', inputSchema: messageStartInput },
  { name: 'parent_message_draft', description: 'Preview a message before sending: validates you can post here. Does not send. Returns a draft token the send requires.', inputSchema: messageDraftInput },
  { name: 'parent_message_send', description: 'Message the coach. Requires the draft token from a preview of the exact same body.', inputSchema: messageSendInput },
  { name: 'parent_balance', description: 'What your family has to pay. Read-only totals and how-to-pay lines; never pays.', inputSchema: emptyInput },
] as const

type HandlerName = keyof typeof parentHandlers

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
export function registerParentTools(server: McpServer, deps: ToolDeps): void {
  const dbh = deps.db ?? defaultDb
  const ctx: Ctx = { db: dbh, draftSecret: deps.draftSecret }
  for (const def of parentToolDefs) {
    server.registerTool(def.name, { description: def.description, inputSchema: def.inputSchema }, async (args: unknown, extra: unknown) => {
      const verified = await verifiedFromExtra(dbh, extra)
      if (!verified) return toolError('unauthorized', 'Sign in to use Vamoverse tools.')
      try {
        const parsed = def.inputSchema.parse(args)
        const result = await (parentHandlers[def.name as HandlerName] as (v: VerifiedToken, i: never, c: Ctx) => Promise<unknown>)(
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
