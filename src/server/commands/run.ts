import { z } from 'zod'
import { db } from '../db'
import { ERROR_REASONS } from '@/lib/format'
import { fail } from '../errors'
import type { Actor } from '../modules/users/accounts'
import type { CommandDef } from './define'
import { commands, type CommandInput, type CommandName, type CommandOutput } from './registry'
import { releaseExpiredHolds } from '../modules/bookings/sweep'
import { recordCompletion, watchCompletion } from '../modules/calendar/todo-completion'
import { chatBoundaryMatches } from '../auth/chat-boundary'
import { isAdultQrCommand } from '../modules/connections/qr-commands'
import { isCalendarProviderFeedCommand } from '../modules/calendar/provider-feed-commands'
import { recordCommandFailed, recordCommandOk, safelyForget, safelyWhoToForget } from '../activity/record'

export interface RunContext {
  actor: Actor | null
  token?: string | null
  client?: 'app' | 'web'
  userAgent?: string | null
  ip: string | null
  requestId: string
  sessionId?: string | null
  actionId?: string | null
  appVersion?: string | null
  authKind?: 'web' | 'app' | null
  authVia?: 'cookie' | 'bearer' | null
  authSessionKey?: string | null
}

export function getCommand(name: string): CommandDef | null {
  return Object.prototype.hasOwnProperty.call(commands, name) ? (commands as Record<string, CommandDef>)[name] : null
}

const PHONE_NOT_VERIFIED = 'Verify your mobile number to continue.'
const LEVEL_REQUIRED = 'Add your rating or level to continue.'

function gate(def: CommandDef, actor: Actor): void {
  if (!actor.phoneVerified && def.verifiedPhone !== 'exempt') throw fail.forbidden(PHONE_NOT_VERIFIED, { reason: 'phone_not_verified' })
  if (actor.next !== 'done' && def.verifiedPhone !== 'exempt' && def.levelGate !== 'exempt') throw fail.forbidden(ERROR_REASONS.setup_required, { reason: 'setup_required' })
  if (actor.needsRatingOrTier && def.verifiedPhone !== 'exempt' && def.levelGate !== 'exempt') throw fail.forbidden(LEVEL_REQUIRED, { reason: 'level_required' })
}

const SHOWS_HOLDS = new Set(['calendar.list', 'calendar.days', 'calendar.weeks', 'todo.list', 'payments.toPay', 'events.mine', 'events.registration', 'events.registrations', 'events.get', 'events.view',
  'sessions.get', 'sessions.roster', 'sessions.view', 'bookings.get', 'bookings.mine', 'bookings.admit', 'events.admit', 'day.cancelPreview', 'day.cancel', 'offerings.get', 'money.summary', 'coach.todo'])

const DURING_RESET = new Set(['account.setPassword', 'account.me', 'devices.unregister'])

function duringReset(name: string, def: CommandDef, actor: Actor | null): Actor | null {
  if (!actor?.resettingPassword) return actor
  if (DURING_RESET.has(name) || name.startsWith('auth.')) return actor
  if (def.access === 'public') return null
  throw fail.forbidden(ERROR_REASONS.setup_required, { reason: 'setup_required' })
}

function authorize(def: CommandDef, actor: Actor | null): void {
  const { access } = def
  if (access === 'public') {
    if (def.verifiedPhone === 'required' && actor) gate(def, actor)
    return
  }
  if (!actor) throw fail.unauthorized()
  gate(def, actor)
  if (access === 'provider' && !actor.providerId) throw fail.forbidden('Set up your coaching or hitting profile first.')
  if (access === 'admin' && !actor.isAdmin) throw fail.forbidden()
}

function guardChatBoundary(def: CommandDef, input: unknown, context: RunContext): void {
  if (!def.chatBoundary || context.authKind !== 'web') return
  const given = input && typeof input === 'object' ? (input as { chatBoundary?: unknown }).chatBoundary : undefined
  if (def.chatBoundary === 'web-session-if-sent' && given === undefined) return
  if (!context.authSessionKey || !chatBoundaryMatches(context.authSessionKey, given)) {
    throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
  }
}

z.config({ customError: () => ERROR_REASONS.invalid_input })

export async function runCommand(name: string, input: unknown, context: RunContext): Promise<unknown> {
  if (isAdultQrCommand(name) || isCalendarProviderFeedCommand(name)) return (await execute(name, input, context)).result
  const started = performance.now()
  try {
    const forget = await safelyWhoToForget(db, name, context.actor, input)
    const { parsed, result } = await execute(name, input, context)
    recordCommandOk(name, context, performance.now() - started, parsed, result)
    if (forget) await safelyForget(db, forget)
    return result
  } catch (error) {
    recordCommandFailed(name, context, performance.now() - started, error)
    throw error
  }
}

async function execute(name: string, input: unknown, context: RunContext): Promise<{ parsed: unknown; result: unknown }> {
  const def = getCommand(name)
  if (!def) throw fail.notFound('Action')
  const actor = duringReset(name, def, context.actor)
  authorize(def, actor)
  context = { ...context, actor }
  guardChatBoundary(def, input, context)
  const parsed = def.input.safeParse(input ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const params = issue.code === 'custom' ? (issue.params as { reason?: string } | undefined) : undefined
    if (params?.reason) throw fail.badRequest(issue.message, { ...params, reason: params.reason, field: issue.path.join('.') })
    throw fail.badRequest(issue.message, { ...z.flattenError(parsed.error), field: issue.path.join('.') })
  }
  if (SHOWS_HOLDS.has(name)) await releaseExpiredHolds(db)
  const watch = await watchCompletion(name, actor)
  const result = await def.run({ ...context, db } as never, parsed.data)
  if (watch) await recordCompletion(watch, parsed.data, result)
  return { parsed: parsed.data, result }
}

export function runAs(actor: Actor | null, meta: { ip?: string | null; requestId?: string; token?: string | null } = {}) {
  return <N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandOutput<N>> =>
    runCommand(name, input, { actor, ip: meta.ip ?? null, requestId: meta.requestId ?? 'server', token: meta.token ?? null }) as Promise<CommandOutput<N>>
}
