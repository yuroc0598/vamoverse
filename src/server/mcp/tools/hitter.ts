import type { McpServer } from '@modelcontextprotocol/server'
import { AppError, fail } from '../../errors'
import { runCommand } from '../../commands/run'
import type { Actor } from '../../modules/users/accounts'
import type { McpRole } from '../auth'

export type { McpToolAuth, McpToolDeps } from './coach';
import type { McpToolAuth, McpToolDeps } from './coach'
import {
  AvailabilitySetInput,
  DraftInput,
  EmptyInput,
  OpenSlotsInput,
  ScheduleListInput,
  SendInput,
  TimeAddInput,
  TimeBlockInput,
  authOf,
  callMcpTool,
  parseInput,
  previewMessageDraft,
  sendDraftedMessage,
  toolText,
} from './coach'

/** Hitter tools: provider commands with hitting-flavored descriptions. Draft and
 *  send flows reuse the shared stateless helpers (draft token binds thread + body
 *  + user; sent_via column carries the OAuth client name, never the body). */

const ctxFor = (tool: string, actor: Actor) => ({
  ip: null,
  requestId: `mcp:${tool}`,
  client: 'app' as const,
  actor,
})

export async function hitterSessions(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(ScheduleListInput, rawArgs)
  return callMcpTool(deps, { tool: 'hitter_sessions', command: 'sessions.list', scopes: ['read'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => {
      const sessions = (await runCommand('sessions.list', { ...args }, ctxFor('hitter_sessions', actor))) as {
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

export async function hitterAvailability(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(OpenSlotsInput, rawArgs)
  const span = Math.round((Date.parse(`${args.to}T00:00:00Z`) - Date.parse(`${args.from}T00:00:00Z`)) / 86_400_000) + 1
  if (!(span >= 1 && span <= 42)) throw fail.badRequest('Pick a range of 1 to 42 days.', { reason: 'range_too_wide', field: 'to' })
  return callMcpTool(deps, { tool: 'hitter_availability', command: 'availability.days', scopes: ['read'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => {
      const read = (await runCommand('availability.days', { from: args.from, to: args.to, role: args.role ?? 'hitting' },
        ctxFor('hitter_availability', actor))) as { timezone: string; days: unknown[] }
      return { timezone: read.timezone, days: read.days }
    })
}

export async function hitterHoursSet(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(AvailabilitySetInput, rawArgs)
  return callMcpTool(deps, { tool: 'hitter_hours_set', command: 'hours.set', scopes: ['write'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = ctxFor('hitter_hours_set', actor)
      const before = await runCommand('hours.get', {}, ctx)
      const after = await runCommand('hours.set', {
        hours: args.hours.map((b) => ({ weekday: b.weekday, startTime: b.startTime, endTime: b.endTime, courtId: b.courtId ?? null })),
        ...(args.gapMinutes !== undefined ? { gapMinutes: args.gapMinutes } : {}),
      }, ctx)
      return { before, after }
    })
}

export async function hitterTimeAdd(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(TimeAddInput, rawArgs)
  const role = args.role ?? 'hitting'
  return callMcpTool(deps, { tool: 'hitter_time_add', command: 'availability.add', scopes: ['write'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = ctxFor('hitter_time_add', actor)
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

export async function hitterTimeBlock(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  const args = parseInput(TimeBlockInput, rawArgs)
  const role = args.role ?? 'hitting'
  return callMcpTool(deps, { tool: 'hitter_time_block', command: 'availability.block', scopes: ['write'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => {
      const ctx = ctxFor('hitter_time_block', actor)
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

export async function hitterMessages(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  parseInput(EmptyInput, rawArgs)
  return callMcpTool(deps, { tool: 'hitter_messages', command: 'messages.threads', scopes: ['read'], role: 'hitter' }, auth, rawArgs,
    async ({ actor }) => ({
      threads: await runCommand('messages.threads', {}, ctxFor('hitter_messages', actor)),
    }))
}

export async function hitterMessageDraft(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  return previewMessageDraft(deps, { tool: 'hitter_message_draft', role: 'hitter' }, auth, rawArgs)
}

export async function hitterMessageSend(deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) {
  return sendDraftedMessage(deps, { tool: 'hitter_message_send', role: 'hitter' }, auth, rawArgs)
}

export const hitterToolRoles: Record<string, McpRole[]> = {
  hitter_sessions: ['hitter'],
  hitter_availability: ['hitter'],
  hitter_hours_set: ['hitter'],
  hitter_time_add: ['hitter'],
  hitter_time_block: ['hitter'],
  hitter_messages: ['hitter'],
  hitter_message_draft: ['hitter'],
  hitter_message_send: ['hitter'],
}

export const hitterToolCommands: Record<string, string> = {
  hitter_sessions: 'sessions.list',
  hitter_availability: 'availability.days',
  hitter_hours_set: 'hours.set',
  hitter_time_add: 'availability.add',
  hitter_time_block: 'availability.block',
  hitter_messages: 'messages.threads',
  hitter_message_draft: 'messages.read',
  hitter_message_send: 'messages.send',
}

export const HITTER_HOURS_SET_DESC =
  'REPLACES THE WHOLE WEEK: save your bookable weekly hitting hours (weekday, start/end HH:MM, court per block) plus gap 0/15/30 min. Returns hours before and after.'

type Runner = (deps: McpToolDeps, auth: McpToolAuth | undefined, rawArgs: unknown) => Promise<unknown>

const HITTER_RUNNERS: Record<string, Runner> = {
  hitter_sessions: hitterSessions,
  hitter_availability: hitterAvailability,
  hitter_hours_set: hitterHoursSet,
  hitter_time_add: hitterTimeAdd,
  hitter_time_block: hitterTimeBlock,
  hitter_messages: hitterMessages,
  hitter_message_draft: hitterMessageDraft,
  hitter_message_send: hitterMessageSend,
}

/** Dispatch any hitter tool by name (unknown names → 404 unknown_tool). */
export async function runHitterTool(
  deps: McpToolDeps,
  tool: string,
  rawArgs: unknown,
  auth: McpToolAuth | undefined,
): Promise<unknown> {
  const runner = HITTER_RUNNERS[tool]
  if (!runner) throw new AppError('not_found', 'Unknown tool.', { reason: 'unknown_tool' })
  return runner(deps, auth, rawArgs)
}

export function registerHitterTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool('hitter_sessions', {
    description: 'Your upcoming hitting sessions with seats taken, waitlist and price.',
    inputSchema: ScheduleListInput,
  }, async (args, ctx) => toolText(await hitterSessions(deps, authOf(ctx), args)))
  server.registerTool('hitter_availability', {
    description: 'Your hitting availability, day by day (YYYY-MM-DD, your time zone, up to 42 days).',
    inputSchema: OpenSlotsInput,
  }, async (args, ctx) => toolText(await hitterAvailability(deps, authOf(ctx), args)))
  server.registerTool('hitter_hours_set', {
    description: HITTER_HOURS_SET_DESC,
    inputSchema: AvailabilitySetInput,
  }, async (args, ctx) => toolText(await hitterHoursSet(deps, authOf(ctx), args)))
  server.registerTool('hitter_time_add', {
    description: 'Make one extra hitting time available (once or weekly, UTC instants). Same as the Day/Week "Make available" menu.',
    inputSchema: TimeAddInput,
  }, async (args, ctx) => toolText(await hitterTimeAdd(deps, authOf(ctx), args)))
  server.registerTool('hitter_time_block', {
    description: 'Block off hitting time as Busy (once or weekly, UTC instants) with a private note. Same as the Day/Week "Block this time" menu.',
    inputSchema: TimeBlockInput,
  }, async (args, ctx) => toolText(await hitterTimeBlock(deps, authOf(ctx), args)))
  server.registerTool('hitter_messages', {
    description: 'Your conversations, newest first: one per family plus groups.',
    inputSchema: EmptyInput,
  }, async (args, ctx) => toolText(await hitterMessages(deps, authOf(ctx), args)))
  server.registerTool('hitter_message_draft', {
    description: 'Preview a message before sending: validates you can post here and shows exactly what recipients see. Does not send.',
    inputSchema: DraftInput,
  }, async (args, ctx) => toolText(await hitterMessageDraft(deps, authOf(ctx), args)))
  server.registerTool('hitter_message_send', {
    description: 'Send a message in a conversation you belong to. Requires a draft preview first (draftId).',
    inputSchema: SendInput,
  }, async (args, ctx) => toolText(await hitterMessageSend(deps, authOf(ctx), args)))
}
