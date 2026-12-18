import { cleanProps, isId, type Props } from '@/lib/activity'
import type { CommandName } from '../commands/registry'

type Input = Record<string, unknown>

export interface EventSpec {
  event: string | ((input: Input) => string)
  keep?: readonly string[]
  count?: string
  text?: string
  results?: boolean
  resultId?: string
  extra?: (input: Input) => Props
}

const list = (input: Input, key: string) => (Array.isArray(input[key]) ? (input[key] as unknown[]).length : 0)

const START_KINDS = ['playerId', 'offeringId', 'providerId', 'eventId', 'registrationId', 'groupId', 'userId'] as const

export const COMMAND_EVENTS: Partial<Record<CommandName, EventSpec>> = {
  'onboarding.complete': { event: 'signup.completed', keep: ['adult', 'playsTennis', 'booksForKids', 'offersCoaching', 'offersHitting'], count: 'kids' },
  'account.setPassword': { event: 'password.set' },
  'account.setLevel': { event: 'level.set', keep: ['playsTennis'] },
  'family.addJunior': { event: 'junior.added', keep: ['guardianConsent'], resultId: 'playerId' },
  'family.removeJunior': { event: 'junior.removed' },
  'photos.set': { event: 'photo.set', extra: (i) => ({ forJunior: typeof i.playerId === 'string' }) },
  'photos.remove': { event: 'photo.removed', extra: (i) => ({ forJunior: typeof i.playerId === 'string' }) },
  'account.delete': { event: 'account.deleted' },

  'find.search': { event: 'search.find', keep: ['what', 'days', 'times', 'matchLevel', 'maxPriceCents'], text: 'q', results: true },
  'players.search': { event: 'search.players', text: 'query', results: true },
  'messages.search': { event: 'search.chat', text: 'q', results: true },
  'find.page': { event: 'provider.viewed' },

  'bookings.create': {
    event: (i) => (list(i, 'playerIds') ? 'booking.created' : list(i, 'requestPlayerIds') ? 'booking.requested' : list(i, 'waitlistPlayerIds') ? 'booking.waitlisted' : 'booking.created'),
    keep: ['method', 'useCredit'],
    extra: (i) => ({ repeat: Boolean(i.repeat) }),
  },
  'bookings.approve': { event: 'booking.approved' },
  'bookings.decline': { event: 'booking.declined' },
  'bookings.cancel': { event: 'booking.cancelled', keep: ['allInSeries', 'waiveFee'] },
  'bookings.move': { event: 'booking.moved' },
  'bookings.moveAnswer': { event: 'booking.move_answered', keep: ['answer'] },
  'bookings.acceptInvite': { event: 'invite.accepted', keep: ['allInSeries', 'method'] },
  'bookings.declineInvite': { event: 'invite.declined', keep: ['allInSeries'] },
  'bookings.admit': { event: 'booking.admitted' },
  'bookings.addPlayer': { event: 'booking.added_by_coach', keep: ['allFuture'] },
  'bookings.attendance': { event: 'attendance.marked', keep: ['outcome', 'waiveFee'] },
  'attendance.everyoneCame': { event: 'attendance.everyone' },
  'checkout.letGo': { event: 'checkout.let_go' },
  'events.register': { event: 'registration.created', keep: ['method', 'photoConsent'], count: 'entries' },
  'events.cancelRegistration': { event: 'registration.cancelled' },
  'events.withdraw': { event: 'registration.withdrawn' },
  'events.removeRegistration': { event: 'registration.removed', keep: ['refund'] },
  'events.moveRegistration': { event: 'registration.moved', keep: ['refund'] },
  'events.admit': { event: 'registration.admitted' },

  'bookings.checkout': { event: 'checkout.opened' },
  'bookings.payBalance': { event: 'checkout.opened' },
  'events.checkout': { event: 'checkout.opened' },
  'events.payBalance': { event: 'checkout.opened' },
  'orders.payByCard': { event: 'checkout.opened' },
  'packages.buy': { event: 'checkout.opened' },
  'bookings.markSent': { event: 'payment.sent', keep: ['method'] },
  'events.markSent': { event: 'payment.sent', keep: ['method'] },
  'orders.markSent': { event: 'payment.sent', keep: ['method'] },
  'bookings.markPaid': { event: 'payment.marked_paid', keep: ['method'] },
  'events.markPaid': { event: 'payment.marked_paid', keep: ['method'] },
  'orders.markPaid': { event: 'payment.marked_paid', keep: ['method'] },
  'bookings.unmarkPaid': { event: 'payment.unmarked' },
  'bookings.markNotPaid': { event: 'payment.unmarked' },
  'events.unmarkPaid': { event: 'payment.unmarked' },
  'events.markNotPaid': { event: 'payment.unmarked' },
  'money.claimAnswer': { event: 'payment.claim_answered', keep: ['got'] },
  'bookings.changeMethod': { event: 'payment.method_changed', keep: ['method'] },
  'bookings.changePaid': { event: 'payment.method_fixed', keep: ['method'] },
  'events.changePaid': { event: 'payment.method_fixed', keep: ['method'] },
  'bookings.waiveFee': { event: 'payment.waived' },
  'events.waive': { event: 'payment.waived' },
  'bookings.refundSent': { event: 'refund.sent' },
  'events.refundSent': { event: 'refund.sent' },
  'money.remind': { event: 'payment.reminded' },

  'invites.page': { event: 'invite.page_viewed' },
  'invites.send': { event: 'invite.sent', count: 'playerIds' },
  'clients.import': { event: 'invite.contacts_saved', count: 'contacts' },
  'clients.join': { event: 'client.joined' },
  'clients.leave': { event: 'client.left' },
  'clients.remove': { event: 'client.removed' },
  'events.inviteHost': { event: 'host.invited' },
  'events.respondHost': { event: 'host.answered', keep: ['accept'] },
  'events.allowHost': { event: 'host.allowed' },
  'events.denyHost': { event: 'host.denied' },
  'connections.request': { event: 'connection.requested', extra: (i) => ({ withNote: typeof i.note === 'string' && i.note.length > 0 }) },
  'connections.accept': { event: 'connection.accepted' },
  'connections.decline': { event: 'connection.declined' },
  'connections.block': { event: 'connection.blocked' },
  'connections.report': { event: 'connection.reported' },

  'messages.start': { event: 'chat.opened', extra: (i) => ({ with: START_KINDS.find((k) => typeof i[k] === 'string')?.replace(/Id$/, '') ?? 'unknown' }) },
  'messages.send': { event: 'message.sent' },
  'messages.read': { event: 'chat.read' },
  'messages.block': { event: 'chat.blocked' },
  'messages.unblock': { event: 'chat.unblocked' },
  'messages.report': { event: 'chat.reported' },
  'messages.mute': { event: 'chat.muted', keep: ['muted'] },
  'messages.notify': { event: 'chat.notify_set', keep: ['tier', 'mute'] },
  'messages.hide': { event: 'chat.hidden' },
  'messages.hideThreadDate': { event: 'chat.date_hidden' },
  'messages.restoreThreadDate': { event: 'chat.date_restored' },
  'messages.leave': { event: 'chat.left' },
  'messages.markUnread': { event: 'chat.marked', keep: ['unread'] },
  'messages.pinThread': { event: 'chat.pinned' },
  'messages.unpinThread': { event: 'chat.unpinned' },
  'messages.moveThreadPin': { event: 'chat.pin_moved' },
  'messages.setMode': { event: 'chat.mode_set', keep: ['mode'] },
  'messages.setShowName': { event: 'chat.show_name', keep: ['show'] },
  'groups.create': { event: 'group.created', count: 'playerIds' },
  'groups.add': { event: 'group.added', count: 'playerIds' },
  'groups.remove': { event: 'group.removed', count: 'playerIds' },
  'groups.rename': { event: 'group.renamed' },
  'groups.delete': { event: 'group.deleted' },

  'progress.setLevel': { event: 'progress.level_set', keep: ['skill', 'tier'] },
  'bookings.tagSkills': { event: 'lesson.skills_tagged', keep: ['skills'] },
  'sessions.setFocus': { event: 'focus.set', keep: ['skills'] },
  'offerings.setFocus': { event: 'focus.set', keep: ['skills'] },
  'events.setDayPlan': { event: 'focus.set', keep: ['skills'] },
}

const ID_KEY = /^(?:[a-z][A-Za-z0-9]*Id|[a-z][A-Za-z0-9]*Ids)$/

function ids(source: unknown, into: Record<string, unknown>, nested = false): void {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return
  for (const [key, value] of Object.entries(source)) {
    if (ID_KEY.test(key)) {
      if (key in into) continue
      if (isId(value)) into[key] = value
      else if (Array.isArray(value) && value.length && value.every(isId)) into[key] = value
    } else if (nested && /^[a-z][A-Za-z0-9]{1,30}$/.test(key) && value && typeof value === 'object') {
      if (!Array.isArray(value) && isId((value as { id?: unknown }).id) && !(`${key}Id` in into)) into[`${key}Id`] = (value as { id: string }).id
      else if (Array.isArray(value) && key.endsWith('s') && value.length && value.every((v) => isId((v as { id?: unknown } | null)?.id))) {
        const plural = `${key.slice(0, -1)}Ids`
        if (!(plural in into)) into[plural] = value.map((v) => (v as { id: string }).id)
      }
    }
  }
}

function resultCount(result: unknown): number {
  if (Array.isArray(result)) return result.length
  if (!result || typeof result !== 'object') return 0
  return Object.values(result).reduce<number>((sum, v) => sum + (Array.isArray(v) ? v.length : 0), 0)
}

export function commandEvent(name: string, input: unknown, result: unknown): { name: string; props: Props } | null {
  const spec = (COMMAND_EVENTS as Record<string, EventSpec | undefined>)[name]
  if (!spec) return null
  const i = (input && typeof input === 'object' ? input : {}) as Input
  const raw: Record<string, unknown> = {}
  ids(i, raw)
  ids(result, raw, !spec.results)
  if (spec.resultId && result && typeof result === 'object' && isId((result as { id?: unknown }).id)) raw[spec.resultId] = (result as { id: string }).id
  for (const key of spec.keep ?? []) if (i[key] !== undefined) raw[key] = i[key]
  if (spec.count && Array.isArray(i[spec.count])) raw.count = list(i, spec.count)
  if (spec.text) {
    const text = typeof i[spec.text] === 'string' ? (i[spec.text] as string).trim() : ''
    raw.queryLength = text.length
    if (spec.text === 'query') raw.atQuery = text.startsWith('@')
  }
  if (spec.results) raw.results = resultCount(result)
  Object.assign(raw, spec.extra?.(i))
  return { name: typeof spec.event === 'function' ? spec.event(i) : spec.event, props: cleanProps(raw, { trustedKeys: true }) }
}
